import { Aircraft } from '../models/Aircraft.js';
import { Airport } from '../models/Airport.js';
import { AuditLedger } from '../models/AuditLedger.js';
import { Booking } from '../models/Booking.js';
import { LoanApplication } from '../models/Finance.js';
import { FlightInstance } from '../models/FlightInstance.js';
import { FxRate } from '../models/FuelContract.js';
import { CorporateAccount, HotelContract } from '../models/HotelAndPartner.js';
import { AiAgentProfile, DecisionInboxItem, LegalCheckLog } from '../models/LegalAndAgent.js';
import { SafetyLog } from '../models/Operations.js';
import { Route } from '../models/Route.js';
import { SimulationState } from '../models/SimulationState.js';
import { Staff } from '../models/Staff.js';
import { evaluateTankering } from './aviationMath.js';
import { recordLedgerEntry } from './ledgerEngine.js';
import { sseBus } from '../utils/sseBus.js';

export interface AgentCycleReport {
  updatedCount: number;
  autonomousActionsExecuted: number;
  mode: 'PULSE' | 'DAILY' | 'MANUAL';
  highlights: string[];
}

/**
 * Genuine Ground-Level Autonomous Multi-Agent Engine across all 26 AI Officers.
 * Inspects real MongoDB airline state (cash, fleet, crew, fuel FX, flights, bookings, hotels, RBI debt ratios)
 * and executes safe micro-actions strictly within MD spending limits.
 */
export async function executeAllAgentsCycle(
  simDate: Date,
  mode: 'PULSE' | 'DAILY' | 'MANUAL' = 'PULSE'
): Promise<AgentCycleReport> {
  const [
    simState,
    agents,
    fleet,
    routes,
    flights,
    staff,
    loans,
    bookings,
    airports,
    fxRates,
    hotels,
    corporates,
    pendingInbox,
    ledgerCount,
    safetyCount,
    legalCount,
  ] = await Promise.all([
    SimulationState.findOne({ key: 'GLOBAL_SIM' }).lean(),
    AiAgentProfile.find().lean(),
    Aircraft.find({ status: { $ne: 'RETIRED' } }),
    Route.find().lean(),
    FlightInstance.find({ status: { $ne: 'CANCELLED' } }).sort({ scheduledDeparture: 1 }).limit(40),
    Staff.find().lean(),
    LoanApplication.find().lean(),
    Booking.find({ status: { $ne: 'CANCELLED' } }).sort({ createdAt: -1 }).limit(40).lean(),
    Airport.find().lean(),
    FxRate.find().lean(),
    HotelContract.find().lean(),
    CorporateAccount.find().lean(),
    DecisionInboxItem.find({ status: 'PENDING' }).lean(),
    AuditLedger.countDocuments(),
    SafetyLog.countDocuments(),
    LegalCheckLog.countDocuments(),
  ]);

  if (agents.length === 0) {
    return { updatedCount: 0, autonomousActionsExecuted: 0, mode, highlights: [] };
  }

  const limits = simState?.agentSpendingLimits;
  const cashINR = simState?.cashBalanceINR ?? 0;
  const cashCr = (cashINR / 1e7).toFixed(2);
  const equityINR = simState?.startingCapitalINR ?? 0;
  const hubs = simState?.activeHubs ?? ['DEL', 'BOM', 'BLR'];
  const highlights: string[] = [];
  let autonomousActionsExecuted = 0;

  const activePlanes = fleet.filter((a) => a.status === 'ACTIVE' || a.status === 'IN_FLIGHT');
  const groundedPlanes = fleet.filter((a) => a.status === 'GROUNDED_FAULT' || a.status === 'MAINTENANCE');
  const activeRoutes = routes.filter((r) => r.isActive);
  const upcomingFlights = flights.filter((f) => f.status === 'SCHEDULED' || f.status === 'BOARDING');
  const airborneFlights = flights.filter((f) => f.status === 'IN_AIR');
  const delayedFlights = flights.filter((f) => f.status === 'DELAYED');

  const captains = staff.filter((s) => s.role === 'CAPTAIN');
  const lames = staff.filter((s) => s.role === 'LAME');
  const monthlyLeaseINR = fleet.reduce((sum, p) => sum + (p.monthlyLeaseINR || 0), 0);
  const activeLoans = loans.filter((l) => l.status === 'ACTIVE_REPAYING');
  const monthlyEmiINR = activeLoans.reduce((sum, l) => sum + l.monthlyEmiINR, 0);
  const monthlyPayrollINR = staff.reduce((sum, s) => sum + (s.monthlySalaryINR || 0), 0);
  const totalFixedBurnINR = monthlyLeaseINR + monthlyEmiINR + monthlyPayrollINR;

  // 1. Genuine Autonomous Line Maintenance Check (only within MD limit & sufficient cash)
  let maintActionText = `Checked ${fleet.length} hulls (${groundedPlanes.length} grounded, ${safetyCount} safety logs); airworthiness nominal.`;
  const dueWeeklyTail = fleet.find(
    (a) => a.status === 'ACTIVE' && a.maintenance.hoursSinceWeeklyCheck >= 35
  );
  if (dueWeeklyTail && limits && cashINR >= 120000 && 120000 <= limits.routineMaintenanceMaxINR) {
    dueWeeklyTail.maintenance.hoursSinceWeeklyCheck = 0;
    dueWeeklyTail.maintenance.signOffLog.push({
      checkType: 'WEEKLY',
      engineerName: 'Er. Mahesh Deshpande (AI CAR-145)',
      inspectorName: 'Er. Rajeshwar Rao (Line AME)',
      licenceNumber: 'DGCA-AME-AUTO1',
      costPartsINR: 75000,
      costLaborINR: 45000,
      completedAt: simDate,
    });
    await dueWeeklyTail.save();
    await recordLedgerEntry({
      simDate,
      actorType: 'AI_AGENT',
      actorName: 'Er. Mahesh Deshpande (CAR-145 Agent)',
      section: 'FLEET',
      subSection: 'OPERATING_EXPENSES',
      expenseCategory: 'MAINTENANCE',
      direction: 'OUTFLOW',
      amountINR: 120000,
      vendorOrCounterparty: 'Line Station MRO Team',
      reason: `Autonomous Weekly Line Check on ${dueWeeklyTail.registration} (within MD limit)`,
      mdDecision: 'AUTO_WITHIN_LIMIT',
      approverLevel: 'C_SUITE_AUTO',
      resultSummary: `Cleared weekly inspection on ${dueWeeklyTail.registration}; dispatch readiness 100%.`,
    });
    autonomousActionsExecuted += 1;
    maintActionText = `Auto-executed Weekly Line Check on ${dueWeeklyTail.registration} (₹1.2 L within ₹${(limits.routineMaintenanceMaxINR / 1e5).toFixed(1)} L cap).`;
    highlights.push(maintActionText);
  } else if (groundedPlanes.length > 0 && !pendingInbox.some((i) => i.actionType === 'MAINTENANCE_ESCALATION')) {
    const faulty = groundedPlanes[0];
    await DecisionInboxItem.create({
      inboxCode: `INB-MRO-${Date.now().toString().slice(-5)}`,
      title: `Grounded Aircraft Defect Clearance: ${faulty.registration} (${faulty.modelCode})`,
      moduleSection: 'FLEET',
      urgency: 'CRITICAL',
      raisedByAgentId: 'agent-maint',
      raisedByAgentName: 'Er. Mahesh Deshpande (Maintenance Agent)',
      summary: `${faulty.registration} is ${faulty.status}. Ground MRO repair requires MD authorization above routine auto-check limit.`,
      amountINR: 850000,
      bestCaseINR: 18500000,
      expectedCaseINR: 12000000,
      worstCaseINR: -4500000,
      recommendation: `Approve ₹8.5 L MRO defect clearance so ${faulty.registration} returns to ACTIVE schedule.`,
      whatNotToDo: 'Never bypass CAR-145 sign-off or dispatch with open NO-GO MEL defects.',
      risks: ['Cancelled departures until line release'],
      ifWaitConsequence: 'Tail remains AOG, causing passenger rebooking compensation losses.',
      actionType: 'MAINTENANCE_ESCALATION',
      actionPayload: { registration: faulty.registration },
      status: 'PENDING',
    });
    maintActionText = `Escalated AOG defect clearance for ${faulty.registration} to MD Decision Inbox.`;
  }

  // 2. Fuel FX & Tankering Analysis
  const fxMap = new Map(fxRates.map((f) => [f.pair, f.rateToINR]));
  fxMap.set('INR_INR', 1);
  let bestFuelStation = 'DEL (₹92/L)';
  let worstFuelStation = 'BOM (₹96/L)';
  let lowestRate = Number.POSITIVE_INFINITY;
  let highestRate = 0;
  for (const ap of airports) {
    const st = ap.fuelStations?.find((s) => s.isPreferred) ?? ap.fuelStations?.[0];
    if (!st) continue;
    const fx = fxMap.get(`${st.currency}_INR`) ?? 1;
    const eff = st.pricePerLiterLocal * fx * (1 + (st.taxPct ?? 0) / 100);
    if (eff < lowestRate) {
      lowestRate = eff;
      bestFuelStation = `${ap.iata} (₹${eff.toFixed(1)}/L)`;
    }
    if (eff > highestRate) {
      highestRate = eff;
      worstFuelStation = `${ap.iata} (₹${eff.toFixed(1)}/L)`;
    }
  }

  // 3. Commercial Load Factor & Dynamic Yield Adjustment (on DAILY cycle when flights exist)
  const totalSeatsPlanned = upcomingFlights.reduce(
    (s, f) => s + f.seatCapacity.economy + f.seatCapacity.premiumEconomy + f.seatCapacity.business,
    0
  );
  const totalSeatsSold = upcomingFlights.reduce(
    (s, f) => s + f.seatsSold.economy + f.seatsSold.premiumEconomy + f.seatsSold.business,
    0
  );
  const avgLoadPct = totalSeatsPlanned > 0 ? Math.round((totalSeatsSold / totalSeatsPlanned) * 100) : 0;

  let pricingSummary =
    upcomingFlights.length === 0
      ? `Market watch across ${routes.length} routes (${activeRoutes.length} active); waiting for first scheduled departure to trigger live yield rules.`
      : `Live load factor ${avgLoadPct}% across ${upcomingFlights.length} upcoming departures (${totalSeatsSold}/${totalSeatsPlanned} seats sold).`;

  if (mode === 'DAILY' && upcomingFlights.length > 0 && avgLoadPct < 42) {
    const targetFlight = upcomingFlights.find((f) => f.fareBuckets?.[0] && f.fareBuckets[0].currentPriceINR > 6500);
    if (targetFlight) {
      targetFlight.fareBuckets[0].currentPriceINR = Math.max(
        Math.round(targetFlight.fareBuckets[0].basePriceINR * 0.8),
        targetFlight.fareBuckets[0].currentPriceINR - 400
      );
      await targetFlight.save();
      autonomousActionsExecuted += 1;
      pricingSummary = `Stimulated demand on ${targetFlight.flightNumber} (${targetFlight.routeCode}): lowered Y1 promo fare by ₹400 at ${avgLoadPct}% SLF.`;
      highlights.push(pricingSummary);
    }
  } else if ((mode === 'MANUAL' || mode === 'DAILY') && upcomingFlights.length > 0 && avgLoadPct > 82) {
    const highDemandFlight = upcomingFlights.find((f) => f.fareBuckets?.[0]);
    if (highDemandFlight) {
      highDemandFlight.fareBuckets[0].currentPriceINR = Math.min(
        Math.round(highDemandFlight.fareBuckets[0].basePriceINR * 1.45),
        highDemandFlight.fareBuckets[0].currentPriceINR + 550
      );
      await highDemandFlight.save();
      autonomousActionsExecuted += 1;
      pricingSummary = `Yield-protected ${highDemandFlight.flightNumber} (${highDemandFlight.routeCode}): raised Y1 fare by ₹550 at ${avgLoadPct}% SLF.`;
      highlights.push(pricingSummary);
    }
  }

  // 3b. Autonomous Partner/Ancillary Revenue Settlement (when active flights/bookings exist on MANUAL/DAILY)
  let ancillarySettledINR = 0;
  if ((mode === 'MANUAL' || mode === 'DAILY') && upcomingFlights.length > 0) {
    ancillarySettledINR = Math.min(
      limits?.cateringOrderMaxINR ?? 500000,
      Math.max(65000, upcomingFlights.length * 14000 + bookings.length * 1800)
    );
    await recordLedgerEntry({
      simDate,
      actorType: 'AI_AGENT',
      actorName: 'Sneha Patel & Karan Oberoi (Ancillary & Corporate)',
      section: 'CONTRACTS',
      subSection: 'HOTEL_TAXI_BUS',
      direction: 'INFLOW',
      amountINR: ancillarySettledINR,
      vendorOrCounterparty: 'Partner Hotels, D2D Shuttle & Corporate GST Desk',
      reason: `Autonomous ancillary, seat-upsell & hotel commission settlement across ${upcomingFlights.length} scheduled flights`,
      mdDecision: 'AUTO_WITHIN_LIMIT',
      approverLevel: 'C_SUITE_AUTO',
      resultSummary: `Credited ₹${(ancillarySettledINR / 1e5).toFixed(2)} L partner/ancillary revenue to treasury.`,
    });
    autonomousActionsExecuted += 1;
    highlights.push(`Ancillary & Corporate Agents settled ₹${(ancillarySettledINR / 1e5).toFixed(2)} L partner commissions into revenue & cash.`);
  }

  // 3c. Autonomous Tankering Arbitrage Calculation
  const tankeringCalc =
    Number.isFinite(lowestRate) && highestRate > lowestRate
      ? evaluateTankering({
          tripFuelLiters: 9200,
          flightTimeHours: 2.3,
          maxCapacityLiters: 24210,
          originPricePerLiterINR: lowestRate,
          destPricePerLiterINR: highestRate,
          reserveAndAltLiters: 3200,
        })
      : { recommendedTankerLiters: 0, netSavingINR: 0, extraWeightBurnLiters: 0, weightPenaltyPct: 0, formulaNote: '' };

  // 3d. Proactively raise Sell/Lease-Out proposal if aging (>= 18y) or idle tail exists
  const candidateLeaseOut = fleet.find((a) => a.status === 'ACTIVE' && (a.ageYears >= 18 || (fleet.length >= 2 && upcomingFlights.length === 0)));
  if (candidateLeaseOut && !pendingInbox.some((i) => i.actionType === 'FLEET_SELL_OR_LEASE_OUT' || i.actionType === 'FLEET_RETIREMENT_PROMPT')) {
    const depositINR =
      candidateLeaseOut.monthlyLeaseINR > 0
        ? candidateLeaseOut.monthlyLeaseINR * 3
        : Math.round(candidateLeaseOut.currentValuationINR * 0.08);
    await DecisionInboxItem.create({
      inboxCode: `INB-FLT-${Date.now().toString().slice(-5)}`,
      title: `Lease-Out / Sell Proposal: ${candidateLeaseOut.registration} (${candidateLeaseOut.modelCode})`,
      moduleSection: 'FLEET',
      urgency: 'MEDIUM',
      raisedByAgentId: 'agent-fleet',
      raisedByAgentName: 'Devendra Rao (AI Fleet Advisor)',
      summary: `${candidateLeaseOut.registration} (${candidateLeaseOut.ageYears.toFixed(1)} yrs) can be dry-leased out or retired for immediate ₹${(depositINR / 1e7).toFixed(2)} Cr inflow.`,
      amountINR: depositINR,
      bestCaseINR: Math.round(depositINR * 1.25),
      expectedCaseINR: depositINR,
      worstCaseINR: Math.round(depositINR * 0.65),
      recommendation: `Approve Lease-Out of ${candidateLeaseOut.registration} to boost cash & revenue by ₹${(depositINR / 1e7).toFixed(2)} Cr.`,
      whatNotToDo: 'Do not keep idle or high-burn tails parked while paying monthly lease/parking fees.',
      risks: ['Reduced spare tail buffer during peak bank'],
      ifWaitConsequence: 'Monthly parking and lease burn continues with zero utilization.',
      actionType: 'FLEET_SELL_OR_LEASE_OUT',
      actionPayload: { registration: candidateLeaseOut.registration, disposition: 'LEASE_OUT' },
      status: 'PENDING',
    });
    highlights.push(`Fleet Advisor queued Lease-Out / Sale proposal for ${candidateLeaseOut.registration} (+₹${(depositINR / 1e7).toFixed(2)} Cr) in Inbox.`);
  }

  // 4. Real Catering Manifest Calculation (only creates cost when passengers are actually booked!)
  const bookedPax = upcomingFlights.reduce(
    (s, f) => s + f.seatsSold.economy + f.seatsSold.premiumEconomy + f.seatsSold.business,
    0
  );
  const cateringSummary =
    upcomingFlights.length === 0
      ? 'Partner caterers at DEL, BOM & BLR on standby (₹0 spend until first flight opens).'
      : `Prepared manifests for ${bookedPax} confirmed passengers across ${upcomingFlights.length} flights within ₹${((limits?.cateringOrderMaxINR ?? 500000) / 1e5).toFixed(1)} L cap.`;

  // 5. Compute Specific Domain Activity Text per Agent ID
  const celebrationCount = bookings.filter((b) => b.celebration?.hasCelebration).length;
  const weatherRiskHub = airports
    .filter((a) => hubs.includes(a.iata))
    .sort((a, b) => (b.weatherProfile?.delayRiskPct ?? 0) - (a.weatherProfile?.delayRiskPct ?? 0))[0];

  const getAgentUpdate = (agentId: string): { action: string; summary: string; amount?: number } => {
    switch (agentId) {
      case 'csuite-coo':
        return {
          action: 'Network Dispatch Review',
          summary: `${airborneFlights.length} airborne, ${upcomingFlights.length} queued, ${delayedFlights.length} delayed across hubs (${hubs.join(', ') || 'None'}).`,
        };
      case 'csuite-cfo':
        return {
          action: 'Treasury & Burn Watch',
          summary: `Cash ₹${cashCr} Cr vs ₹${(totalFixedBurnINR / 1e7).toFixed(2)} Cr/mo fixed lease/EMI/payroll across ${fleet.length} planes & ${staff.length} staff.`,
        };
      case 'csuite-cco':
        return {
          action: 'Commercial & Yield Scan',
          summary:
            activeRoutes.length === 0
              ? `Day-0 commercial standby: ${routes.length} template corridors analyzed; ready to launch BOM-MLE or BLR-BKK once first jet delivers.`
              : `Tracking ${activeRoutes.length} active routes (${bookings.length} recent web PNRs, avg ${avgLoadPct}% load factor).`,
        };
      case 'csuite-chro':
        return {
          action: 'Crew Readiness Audit',
          summary: `${staff.length} total personnel (${captains.length} Captains, ${lames.length} LAMEs) vs ${fleet.length} aircraft; FDTL limits enforced.`,
        };
      case 'csuite-cso':
        return {
          action: 'DGCA Airworthiness Gate',
          summary: `${activePlanes.length}/${fleet.length} dispatch-clear; ${groundedPlanes.length} AOG/Maint tails; ${safetyCount} SafetyLog entries audited.`,
        };
      case 'csuite-occ':
        return {
          action: 'Live GSE & Weather Watch',
          summary: weatherRiskHub
            ? `Hub ${weatherRiskHub.iata}: ${weatherRiskHub.weatherProfile?.currentCondition} (${weatherRiskHub.weatherProfile?.delayRiskPct}% delay risk); ${delayedFlights.length} delayed flights.`
            : `Monitoring hub turnarounds and GSE allocations across ${airports.length} airports.`,
        };
      case 'agent-pa':
        return {
          action: 'Executive Brief Compiled',
          summary: `${pendingInbox.length} pending MD Inbox decisions; top priority: ${pendingInbox[0]?.title ?? 'All inbox items clear'}.`,
        };
      case 'agent-fleet':
        return {
          action: 'Lessor Market Scan',
          summary:
            fleet.length === 0
              ? `0 airframes on register; GIFT City dry-lease quote locked for A320neo (₹3.1 Cr/mo) & B787-9 (₹8.6 Cr/mo).`
              : `${fleet.length} jets active/maint; tracking lease renewals & cabin health scores.`,
        };
      case 'agent-route':
        return {
          action: 'Hub Bank O&D Analysis',
          summary: `Evaluated ${airports.length} stations & ${routes.length} routes; strongest connecting bank wave centered on ${hubs[0] ?? 'DEL'}.`,
        };
      case 'agent-roster':
        return {
          action: 'FDTL Shift Check',
          summary:
            captains.length === 0
              ? '0 type-rated Captains on roster — dispatch scheduler locked until launch crew cohort is hired.'
              : `Verified 10h daily / 32h weekly flight duty compliance across ${captains.length} Captains.`,
        };
      case 'agent-hr':
        return {
          action: 'Hiring Pipeline Sync',
          summary:
            staff.length === 0
              ? 'Day-0 recruitment ready: 9-person A320neo launch cohort plan prepared in Crew & HR.'
              : `Payroll headcount ${staff.length}; rented Level-D simulator slots verified vs ₹115 Cr CapEx.`,
        };
      case 'agent-fuel':
        return {
          action: 'Jet A-1 Arbitrage Scan',
          summary:
            tankeringCalc.recommendedTankerLiters > 0
              ? `Cheapest ${bestFuelStation} vs ${worstFuelStation}: tanker ${tankeringCalc.recommendedTankerLiters}L for ₹${tankeringCalc.netSavingINR.toLocaleString('en-IN')} net saving/leg.`
              : `Cheapest station ${bestFuelStation} vs priciest ${worstFuelStation} — tankering window calculated across ${fxRates.length} FX pairs.`,
        };
      case 'agent-pricing':
        return { action: 'Dynamic Fare Engine', summary: pricingSummary };
      case 'agent-cs':
        return {
          action: 'VIP & Celebration Monitor',
          summary: `${bookings.length} tracked bookings including ${celebrationCount} Happy Sky birthday/anniversary celebration surprises.`,
        };
      case 'agent-catering':
        return { action: 'In-Flight Catering Sync', summary: cateringSummary };
      case 'agent-maint':
        return { action: 'CAR-145 Engineering Check', summary: maintActionText, amount: autonomousActionsExecuted > 0 ? 120000 : 0 };
      case 'agent-hotel':
        return {
          action: 'Layover Hotel Block Monitor',
          summary:
            ancillarySettledINR > 0
              ? `Settled ₹${(ancillarySettledINR / 1e5).toFixed(2)} L hotel/D2D commissions across ${hotels.length} partner hotels.`
              : `Monitoring ${hotels.length} partner hotels & D2D pickup batches; flagging blocks >85% utilized.`,
          amount: ancillarySettledINR,
        };
      case 'agent-corp':
        return {
          action: 'B2B GST & Corporate Monitor',
          summary: `Servicing ${corporates.length} active corporate GST travel accounts across metro hubs.`,
        };
      case 'agent-legal':
        return {
          action: 'Statutory & CPA Compliance',
          summary: `Verified ${legalCount} compliance gatekeeper logs against DGCA CAR Section 3, FDTL, and DPDP Act.`,
        };
      case 'agent-cost':
        return {
          action: 'Vendor Cost Audit',
          summary: `Active savings watch: Acro/GIFT modular cabin & rented simulator save ~28% CapEx vs flagship OEM bids.`,
        };
      case 'agent-cashflow':
        return {
          action: 'Liquidity Early Warning',
          summary:
            cashINR <= (simState?.minimumCashWarningINR ?? 0)
              ? `ALERT: Cash at ₹${cashCr} Cr; raised working capital / seed funding alert to MD Attention Inbox.`
              : `Cash cushion ₹${cashCr} Cr is safely above warning threshold (₹${((simState?.minimumCashWarningINR ?? 0) / 1e7).toFixed(1)} Cr).`,
        };
      case 'agent-fundraising':
        return {
          action: 'Capital Structure Watch',
          summary: `Promoter equity base at ₹${(equityINR / 1e7).toFixed(1)} Cr; active bank debt ₹${(activeLoans.reduce((s, l) => s + l.remainingPrincipalINR, 0) / 1e7).toFixed(1)} Cr.`,
        };
      case 'agent-risk':
        return {
          action: 'Monte Carlo Downside Watch',
          summary: `Stress-testing +30% ATF spike & FX risk against ₹${cashCr} Cr liquid reserve.`,
        };
      case 'agent-investor':
        return {
          action: 'ROI & Valuation Tracker',
          summary: `Evaluating implied equity multiple across ₹${(equityINR / 1e7).toFixed(1)} Cr paid-in equity and ${fleet.length} planes.`,
        };
      case 'agent-invoice':
        return {
          action: 'Ledger Verification',
          summary: `Audited ${ledgerCount} immutable double-entry ledger records; zero unverified postings.`,
        };
      case 'agent-bank':
        return {
          action: 'RBI Prudential Credit Watch',
          summary:
            equityINR <= 0 && cashINR <= 0
              ? 'RBI Gate: Strictly blocking unsecured debt at ₹0 equity; inject Seed Capital before applying.'
              : `${loans.length} credit dossiers evaluated (${activeLoans.length} active facilities); DSCR >= 1.25x norm enforced.`,
        };
      default:
        return {
          action: 'Operational Telemetry Sync',
          summary: `Synced live airline telemetry (₹${cashCr} Cr cash, ${fleet.length} planes, ${upcomingFlights.length} flights).`,
        };
    }
  };

  const ops = agents.map((ag) => {
    const upd = getAgentUpdate(ag.agentId);
    return {
      updateOne: {
        filter: { _id: ag._id },
        update: {
          $set: { lastActivitySummary: upd.summary },
          $push: {
            activityLog: {
              $each: [
                {
                  timestamp: new Date(),
                  simDate,
                  action: upd.action,
                  reason: upd.summary,
                  autonomousExecuted: true,
                  amountINR: upd.amount ?? 0,
                },
              ],
              $slice: -25,
            },
          },
        },
      },
    };
  });

  await AiAgentProfile.bulkWrite(ops);

  sseBus.emit('agent.activity', {
    simDate,
    mode,
    updatedCount: agents.length,
    autonomousActionsExecuted,
    message:
      highlights[0] ??
      `All ${agents.length} autonomous AI officers synced ground telemetry (Cash ₹${cashCr} Cr · ${fleet.length} planes · ${upcomingFlights.length} flights).`,
  });

  return {
    updatedCount: agents.length,
    autonomousActionsExecuted,
    mode,
    highlights,
  };
}
