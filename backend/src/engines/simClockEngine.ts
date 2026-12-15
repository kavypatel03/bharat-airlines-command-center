import { SimulationState, type SimSpeedMode } from '../models/SimulationState.js';
import { FlightInstance, type TurnaroundStepName } from '../models/FlightInstance.js';
import { Airport } from '../models/Airport.js';
import { Aircraft } from '../models/Aircraft.js';
import { LoanApplication } from '../models/Finance.js';
import { HotelContract } from '../models/HotelAndPartner.js';
import { computeWearMetrics } from './aviationMath.js';
import { recordLedgerEntry } from './ledgerEngine.js';
import { runAutonomousAgentCycle } from './aiOrchestratorEngine.js';
import { createUnifiedBooking } from './bookingAndPricingEngine.js';
import { sseBus } from '../utils/sseBus.js';

const TURNAROUND_SEQUENCE: Array<{ name: TurnaroundStepName; durationMin: number; equipment?: string }> = [
  { name: 'CHOCKS_ON', durationMin: 3 },
  { name: 'DEPLANING', durationMin: 10, equipment: 'passengerStairs' },
  { name: 'CLEANING', durationMin: 12 },
  { name: 'CATERING_LOAD', durationMin: 10, equipment: 'cateringTrucks' },
  { name: 'FUELING', durationMin: 12, equipment: 'fuelBowsers' },
  { name: 'BAGGAGE_TRANSFER', durationMin: 12, equipment: 'baggageTrucks' },
  { name: 'CREW_CHANGE', durationMin: 6 },
  { name: 'BOARDING', durationMin: 16, equipment: 'passengerStairs' },
  { name: 'DOOR_CLOSE', durationMin: 2 },
  { name: 'PUSHBACK', durationMin: 4, equipment: 'pushbackTugs' },
];

const SIM_MINUTES_PER_TICK: Record<SimSpeedMode, number> = {
  PAUSED: 0,
  REALTIME: 1 / 12, // 1:1 real-time: 5s wall tick = 5s simulated time
  HOUR_PER_TICK: 60,
  DAY_PER_TICK: 1440,
  WEEK_PER_TICK: 10080,
  MONTH_PER_TICK: 43200,
};

let intervalHandle: NodeJS.Timeout | null = null;
let tickBusy = false;

export async function advanceSimulationStep(overrideMinutes?: number) {
  if (tickBusy) return null;
  tickBusy = true;
  try {
    const simState = await SimulationState.findOne({ key: 'GLOBAL_SIM' });
    if (!simState) return null;

    const nowWall = new Date();
    let advanceMs = 0;
    if (overrideMinutes !== undefined) {
      advanceMs = overrideMinutes * 60000;
    } else if (simState.speedMode === 'REALTIME') {
      const lastWallMs = simState.lastWallTickAt ? new Date(simState.lastWallTickAt).getTime() : nowWall.getTime() - 5000;
      const elapsedWallMs = Math.max(1000, Math.min(3600000, nowWall.getTime() - lastWallMs));
      advanceMs = elapsedWallMs; // Exact 1:1 real-time progression
    } else {
      advanceMs = SIM_MINUTES_PER_TICK[simState.speedMode] * 60000;
    }
    if (advanceMs <= 0) return simState;

    const prevTime = new Date(simState.simTime);
    const nextTime = new Date(prevTime.getTime() + advanceMs);
    simState.simTime = nextTime;
    simState.tickCount += 1;
    simState.lastWallTickAt = nowWall;

    const [airports, flights] = await Promise.all([
      Airport.find().lean(),
      FlightInstance.find({ status: { $nin: ['LANDED', 'CANCELLED'] } }),
    ]);

    const airportMap = new Map(airports.map((a) => [a.iata, a]));

    // Advance live flights, positions, turnarounds, and landing wear accumulation
    for (const flight of flights) {
      const origin = airportMap.get(flight.originIata);
      const dest = airportMap.get(flight.destinationIata);

      // Turnaround progression when scheduled within 75 mins
      const minsToDep = (flight.estimatedDeparture.getTime() - nextTime.getTime()) / 60000;
      if (flight.status === 'SCHEDULED' && minsToDep <= 75 && minsToDep > 15) {
        if (flight.turnaround.steps.length === 0) {
          flight.turnaround.steps = TURNAROUND_SEQUENCE.map((s, idx) => ({
            name: s.name,
            durationMin: s.durationMin,
            equipmentRequired: s.equipment,
            status: idx === 0 ? 'IN_PROGRESS' : 'PENDING',
          }));
        }
        const elapsed = Math.min(75, Math.max(0, 75 - minsToDep));
        flight.turnaround.totalMinutesElapsed = Math.round(elapsed);
        const stepIdx = Math.min(flight.turnaround.steps.length - 1, Math.floor((elapsed / 75) * flight.turnaround.steps.length));
        flight.turnaround.currentStepIndex = stepIdx;
        flight.turnaround.steps.forEach((st, idx) => {
          st.status = idx < stepIdx ? 'DONE' : idx === stepIdx ? 'IN_PROGRESS' : 'PENDING';
        });
        if (stepIdx >= 7) {
          flight.status = 'BOARDING';
        }
      }

      // Departure & In-Air Interpolation
      if (nextTime >= flight.estimatedDeparture && nextTime < flight.estimatedArrival) {
        flight.status = 'IN_AIR';
        const totalDuration = Math.max(1, flight.estimatedArrival.getTime() - flight.estimatedDeparture.getTime());
        const pct = Math.min(99, Math.max(1, ((nextTime.getTime() - flight.estimatedDeparture.getTime()) / totalDuration) * 100));
        flight.progressPct = Number(pct.toFixed(1));
        if (origin && dest) {
          flight.currentLat = Number((origin.lat + (dest.lat - origin.lat) * (pct / 100)).toFixed(4));
          flight.currentLon = Number((origin.lon + (dest.lon - origin.lon) * (pct / 100)).toFixed(4));
          flight.altitudeFt = pct < 12 || pct > 88 ? 18500 : 37000;
        }
      } else if (nextTime >= flight.estimatedArrival) {
        flight.status = 'LANDED';
        flight.progressPct = 100;
        flight.altitudeFt = 0;

        // Add flight hours + 1 cycle & wear degradation to aircraft!
        const flightHours = (flight.estimatedArrival.getTime() - flight.estimatedDeparture.getTime()) / 3600000;
        const aircraft = await Aircraft.findById(flight.aircraftId);
        if (aircraft) {
          aircraft.totalFlightHours = Number((aircraft.totalFlightHours + flightHours).toFixed(1));
          aircraft.totalCycles += 1;
          aircraft.currentLocationIata = flight.destinationIata;
          aircraft.status = 'ACTIVE';
          aircraft.maintenance.hoursSinceWeeklyCheck += flightHours;
          aircraft.maintenance.hoursSinceACheck += flightHours;
          const wear = computeWearMetrics({
            baseFuelBurnLitersPerHr: aircraft.baseFuelBurnLitersPerHr,
            baseMaintCostPerHrINR: aircraft.baseMaintCostPerHrINR,
            purchasePriceINR: aircraft.purchasePriceINR,
            ageYears: aircraft.ageYears,
            totalFlightHours: aircraft.totalFlightHours,
            totalCycles: aircraft.totalCycles,
            category: aircraft.category,
          });
          aircraft.currentFuelBurnLitersPerHr = wear.currentFuelBurnLitersPerHr;
          aircraft.currentMaintCostPerHrINR = wear.currentMaintCostPerHrINR;
          aircraft.currentValuationINR = wear.currentValuationINR;
          await aircraft.save();
        }
      }

      await flight.save();
    }

    // Check daily transition (or run background multi-agent pulse every ~30s = 6 ticks)
    const newDateStr = nextTime.toISOString().slice(0, 10);
    if (newDateStr !== simState.lastDailyTickDate) {
      simState.lastDailyTickDate = newDateStr;
      await runAutonomousAgentCycle(nextTime, 'DAILY');

      // Generate 1-2 ML-simulated customer bookings on upcoming flights so demand moves realistically
      const openFlights = await FlightInstance.find({ status: 'SCHEDULED' }).limit(4);
      if (openFlights.length > 0) {
        const pick = openFlights[Math.floor(Math.random() * openFlights.length)];
        const segs = ['STUDENT', 'FAMILY', 'CORPORATE', 'SENIOR', 'TOURIST', 'MIGRANT_WORKER'] as const;
        const seg = segs[Math.floor(Math.random() * segs.length)];
        const row = 12 + Math.floor(Math.random() * 14);
        const seat = `${row}${['A', 'B', 'C', 'D', 'E', 'F'][Math.floor(Math.random() * 6)]}`;
        try {
          await createUnifiedBooking({
            flightInstanceId: String(pick._id),
            cabin: seg === 'CORPORATE' ? 'BUSINESS' : 'ECONOMY',
            passengers: [
              {
                fullName: `Sim Traveller (${seg})`,
                dateOfBirth: '1994-05-14',
                passportNumberDemo: `SIM${Math.floor(100000 + Math.random() * 899999)}`,
                passportDob: '1994-05-14',
                seatNumber: seat,
                mealPreference: 'VEG_INDIAN',
              },
            ],
            partnerOffersConsent: true,
            birthdaySurpriseConsent: true,
            source: 'SIMULATED_ML',
            customerSegment: seg,
            autoPayDemo: true,
          });
        } catch {
          // Skip if seat collision or compliance guard
        }
      }
    } else if (simState.tickCount % 6 === 0) {
      await runAutonomousAgentCycle(nextTime, 'PULSE');
    }

    // Check monthly transition -> settle Aircraft Leases & Bank Loan EMIs
    const newMonthStr = nextTime.toISOString().slice(0, 7);
    if (newMonthStr !== simState.lastMonthlyTickMonth) {
      simState.lastMonthlyTickMonth = newMonthStr;
      const [leasedPlanes, activeLoans, hotels] = await Promise.all([
        Aircraft.find({ acquisitionMode: 'LEASED', status: { $ne: 'RETIRED' } }),
        LoanApplication.find({ status: 'ACTIVE_REPAYING' }),
        HotelContract.find({ isCrewOnlyBlock: false }),
      ]);

      const totalLeaseINR = leasedPlanes.reduce((s, p) => s + (p.monthlyLeaseINR || 0), 0);
      if (totalLeaseINR > 0) {
        await recordLedgerEntry({
          simDate: nextTime,
          actorType: 'SYSTEM',
          actorName: 'Monthly Treasury Engine',
          section: 'FINANCE',
          subSection: 'LEASES',
          expenseCategory: 'AIRCRAFT_PURCHASE_LEASE',
          direction: 'OUTFLOW',
          amountINR: totalLeaseINR,
          vendorOrCounterparty: 'Aircraft Lessors (AerCap / Avolon)',
          reason: `Monthly lease rentals for ${leasedPlanes.length} aircraft (${newMonthStr})`,
          mdDecision: 'AUTO_WITHIN_LIMIT',
          resultSummary: `Settled ₹${(totalLeaseINR / 1e7).toFixed(2)} Cr aircraft lease obligations.`,
        });
      }

      for (const loan of activeLoans) {
        if (loan.monthlyEmiINR > 0 && loan.remainingPrincipalINR > 0) {
          loan.repaymentsPaidCount += 1;
          loan.remainingPrincipalINR = Math.max(0, loan.remainingPrincipalINR - Math.round(loan.monthlyEmiINR * 0.72));
          if (loan.remainingPrincipalINR === 0) loan.status = 'PAID_OFF';
          await loan.save();
          await recordLedgerEntry({
            simDate: nextTime,
            actorType: 'SYSTEM',
            actorName: 'Loan EMI Auto-Debit',
            section: 'FINANCE',
            subSection: 'LOANS',
            direction: 'OUTFLOW',
            amountINR: loan.monthlyEmiINR,
            vendorOrCounterparty: loan.bankName,
            reason: `Monthly EMI #${loan.repaymentsPaidCount} for ${loan.loanCode}`,
            mdDecision: 'AUTO_WITHIN_LIMIT',
            resultSummary: `EMI settled; remaining principal ₹${(loan.remainingPrincipalINR / 1e7).toFixed(2)} Cr.`,
          });
        }
      }

      // Slowly adjust hotel guarantee limits across seasons (never on 1 busy week!)
      for (const h of hotels) {
        const utilization = h.guaranteedRoomLimit > 0 ? h.roomsBooked / h.guaranteedRoomLimit : 0.5;
        if (utilization > 0.85) {
          h.mlSuggestedLimit = h.guaranteedRoomLimit + 2;
          h.mlAdjustmentReason = 'Consistent multi-month >85% utilization: gradual +2 room guarantee increase.';
        } else if (utilization < 0.25 && h.guaranteedRoomLimit > 8) {
          h.mlSuggestedLimit = h.guaranteedRoomLimit - 2;
          h.mlAdjustmentReason = 'Low seasonal utilization (<25%): gradual -2 room guarantee trim.';
        }
        await h.save();
      }
    }

    await simState.save();

    sseBus.emit('sim.tick', {
      simTime: simState.simTime,
      speedMode: simState.speedMode,
      tickCount: simState.tickCount,
      cashBalanceINR: simState.cashBalanceINR,
    });

    return simState;
  } finally {
    tickBusy = false;
  }
}

export function startSimulationLoop() {
  if (intervalHandle) return;
  intervalHandle = setInterval(() => {
    void advanceSimulationStep();
  }, 5000);
}

export function stopSimulationLoop() {
  if (intervalHandle) {
    clearInterval(intervalHandle);
    intervalHandle = null;
  }
}

/**
 * Serverless 24/7 Catch-Up Clock:
 * Calculates real-world wall-clock time elapsed since the last DB tick and advances
 * flights, turnarounds, wear, ML bookings, and monthly obligations accurately.
 */
export async function catchUpSimulationIfNeeded() {
  const simState = await SimulationState.findOne({ key: 'GLOBAL_SIM' }).lean();
  if (!simState || simState.speedMode === 'PAUSED') return null;

  const lastWall = simState.lastWallTickAt ? new Date(simState.lastWallTickAt).getTime() : Date.now();
  const elapsedMinutes = (Date.now() - lastWall) / 60000;
  if (elapsedMinutes < 0.25) return null;

  const speedMultiplier =
    simState.speedMode === 'REALTIME'
      ? 1
      : simState.speedMode === 'HOUR_PER_TICK'
        ? 12
        : simState.speedMode === 'DAY_PER_TICK'
          ? 288
          : simState.speedMode === 'WEEK_PER_TICK'
            ? 2016
            : 8640;

  // Cap catch-up per invocation at 7200 sim minutes (5 days) to stay well under serverless timeout
  const simMinutesToAdvance = Math.min(7200, elapsedMinutes * speedMultiplier);
  return advanceSimulationStep(simMinutesToAdvance);
}
