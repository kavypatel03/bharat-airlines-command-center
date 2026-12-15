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
import { recommendDynamicPrice, scoreRouteHub } from './mlInferenceEngine.js';
import { sseBus } from '../utils/sseBus.js';
import { runAutonomousCompanyCycle } from './autonomousCompanyEngine.js';
import { runMonthlyPayroll } from './financePayrollEngine.js';

export interface AgentCycleReport {
  updatedCount: number;
  autonomousActionsExecuted: number;
  mode: 'PULSE' | 'DAILY' | 'MANUAL';
  highlights: string[];
}

/**
 * Runs bounded startup automation, then reviews telemetry and records advice.
 * The simulator may automate capital, leasing, hiring, and route deployment;
 * live operational safety gates remain mandatory.
 */
export async function executeAllAgentsCycle(
  simDate: Date,
  mode: 'PULSE' | 'DAILY' | 'MANUAL' = 'PULSE'
): Promise<AgentCycleReport> {
  const autonomy = await runAutonomousCompanyCycle(simDate);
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

  const urgencyRank: Record<string, number> = { CRITICAL: 0, HIGH: 1, MEDIUM: 2, LOW: 3 };
  pendingInbox.sort(
    (a, b) => (urgencyRank[a.urgency] ?? 4) - (urgencyRank[b.urgency] ?? 4)
  );

  const cashINR = simState?.cashBalanceINR ?? 0;
  const cashCr = (cashINR / 1e7).toFixed(2);
  const equityINR = simState?.startingCapitalINR ?? 0;
  const hubs = simState?.activeHubs ?? ['DEL', 'BOM', 'BLR'];
  const highlights: string[] = [...autonomy.highlights];
  let autonomousActionsExecuted = autonomy.actionsExecuted;
  const payrollMonth = simDate.toISOString().slice(0, 7);
  const payrollResult =
    simState && simState.lastPayrollMonth !== payrollMonth
      ? await runMonthlyPayroll(simDate, payrollMonth)
      : null;
  if (payrollResult?.status === 'PAID') {
    autonomousActionsExecuted += 1;
    highlights.push(
      `Finance payroll paid for ${payrollMonth}: ₹${payrollResult.totalPayrollINR.toLocaleString('en-IN')}.`
    );
  } else if (payrollResult?.status === 'DEFERRED') {
    highlights.push(
      `Payroll for ${payrollMonth} is deferred; ₹${payrollResult.cashShortfallINR.toLocaleString('en-IN')} more cash is required.`
    );
  }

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
  const employeePayrollINR = staff.reduce((sum, s) => sum + (s.monthlySalaryINR || 0), 0);
  const mdMonthlySalaryINR = simState?.mdMonthlySalaryINR ?? 0;
  const monthlyPayrollINR = employeePayrollINR + mdMonthlySalaryINR;
  const totalFixedBurnINR = monthlyLeaseINR + monthlyEmiINR + monthlyPayrollINR;
  const financeMonthStart = new Date(Date.UTC(simDate.getUTCFullYear(), simDate.getUTCMonth(), 1));
  const financeEntries = await AuditLedger.find({
    simDate: { $gte: financeMonthStart, $lte: simDate },
    direction: { $in: ['INFLOW', 'OUTFLOW'] },
    entryNumber: { $gt: simState?.ledgerStartEntryNumber ?? 0 },
  })
    .select('direction subSection expenseCategory amountINR')
    .lean();
  const financeRevenueINR = financeEntries
    .filter(
      (entry) =>
        entry.direction === 'INFLOW' &&
        !['LOANS', 'INVESTOR_SHARES', 'FOUNDER_CONTRIBUTIONS'].includes(entry.subSection)
    )
    .reduce((sum, entry) => sum + entry.amountINR, 0);
  const financeExpensesINR = financeEntries
    .filter((entry) => entry.direction === 'OUTFLOW' && entry.subSection !== 'MD_PERSONAL_DRAWS')
    .reduce((sum, entry) => sum + entry.amountINR, 0);
  const expenseByCategory = new Map<string, number>();
  for (const entry of financeEntries) {
    if (entry.direction !== 'OUTFLOW' || entry.subSection === 'MD_PERSONAL_DRAWS') continue;
    const category = entry.expenseCategory || entry.subSection;
    expenseByCategory.set(category, (expenseByCategory.get(category) ?? 0) + entry.amountINR);
  }
  const topExpense = [...expenseByCategory.entries()].sort((a, b) => b[1] - a[1])[0];
  const financeProfitLossINR = financeRevenueINR - financeExpensesINR;

  // 1. Airworthiness review: agents can flag work, never certify their own work.
  const dueWeeklyTail = fleet.find(
    (a) => a.status === 'ACTIVE' && a.maintenance.hoursSinceWeeklyCheck >= a.maintenance.weeklyCheckIntervalHours * 0.9
  );
  let maintActionText = dueWeeklyTail
    ? `Weekly check approaching on ${dueWeeklyTail.registration} (${dueWeeklyTail.maintenance.hoursSinceWeeklyCheck.toFixed(1)}/${dueWeeklyTail.maintenance.weeklyCheckIntervalHours} flight hours); schedule a qualified inspection before the limit.`
    : `Reviewed ${fleet.length} aircraft (${groundedPlanes.length} grounded; ${safetyCount} safety records). No AI airworthiness sign-offs were performed.`;
  if (groundedPlanes.length > 0 && !pendingInbox.some((i) => i.actionType === 'MAINTENANCE_ESCALATION')) {
    const faulty = groundedPlanes[0];
    await DecisionInboxItem.create({
      inboxCode: `INB-MRO-${Date.now().toString().slice(-5)}`,
      title: `Grounded Aircraft Defect Clearance: ${faulty.registration} (${faulty.modelCode})`,
      moduleSection: 'FLEET',
      urgency: 'CRITICAL',
      raisedByAgentId: 'agent-maint',
      raisedByAgentName: 'Er. Mahesh Deshpande (Maintenance Agent)',
      summary: `${faulty.registration} is ${faulty.status}. MD authorization can fund a repair work order, but a qualified engineer must still complete and sign off the repair before dispatch.`,
      amountINR: 850000,
      bestCaseINR: 18500000,
      expectedCaseINR: 12000000,
      worstCaseINR: -4500000,
      recommendation: `Authorize an estimated ₹8.5 L MRO work order for ${faulty.registration}; aircraft release remains subject to signed engineering clearance.`,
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

  // 3. Commercial load factor review. Fare changes are recommendations, not autonomous writes.
  const totalSeatsPlanned = upcomingFlights.reduce(
    (s, f) => s + f.seatCapacity.economy + f.seatCapacity.premiumEconomy + f.seatCapacity.business,
    0
  );
  const totalSeatsSold = upcomingFlights.reduce(
    (s, f) => s + f.seatsSold.economy + f.seatsSold.premiumEconomy + f.seatsSold.business,
    0
  );
  const avgLoadPct = totalSeatsPlanned > 0 ? Math.round((totalSeatsSold / totalSeatsPlanned) * 100) : 0;
  const routeForecasts =
    mode === 'PULSE'
      ? []
      : await Promise.all(
          activeRoutes.slice(0, 8).map(async (route) => {
            const airport = airports.find((candidate) => candidate.iata === route.originIata);
            const competitorFare = route.competitors.reduce(
              (lowest, competitor) => Math.min(lowest, competitor.fareMinINR),
              Number.POSITIVE_INFINITY
            );
            const marketFare = Number.isFinite(competitorFare)
              ? competitorFare
              : route.demandProfile.avgMarketFareINR;
            const baseFare = route.baseFaresINR.economy;
            const score = await scoreRouteHub({
              direct_km: route.distanceKm,
              detour_pct: 0,
              local_demand: route.demandProfile.localDailyDemandPax,
              conn_demand: route.demandProfile.connectingDailyDemandPax,
              free_slots: Math.max(0, (airport?.maxSlotsPerHour ?? 0) - (airport?.usedSlotsPerHour ?? 0)),
              fare_advantage_pct: marketFare > 0 ? ((marketFare - baseFare) / marketFare) * 100 : 0,
            });
            return { route, score };
          })
        );
  const topRouteForecast = routeForecasts.sort(
    (a, b) => b.score.predicted_load_factor_pct - a.score.predicted_load_factor_pct
  )[0];

  let pricingSummary =
    upcomingFlights.length === 0
      ? `Market watch across ${routes.length} routes (${activeRoutes.length} active); waiting for first scheduled departure to trigger live yield rules.`
      : `Live load factor ${avgLoadPct}% across ${upcomingFlights.length} upcoming departures (${totalSeatsSold}/${totalSeatsPlanned} seats sold).`;

  if ((mode === 'MANUAL' || mode === 'DAILY') && upcomingFlights.length > 0 && (avgLoadPct < 42 || avgLoadPct > 82)) {
    const targetFlight = upcomingFlights.find((flight) =>
      flight.fareBuckets?.some((bucket) => bucket.cabin === 'ECONOMY' && bucket.soldSeats < bucket.allocatedSeats)
    );
    const targetBucket = targetFlight?.fareBuckets.find(
      (bucket) => bucket.cabin === 'ECONOMY' && bucket.soldSeats < bucket.allocatedSeats
    );
    if (targetFlight && targetBucket) {
      const route = routes.find((candidate) => String(candidate._id) === String(targetFlight.routeId));
      const competitionFare = route?.competitors.reduce(
        (lowest, competitor) => Math.min(lowest, competitor.fareMinINR),
        Number.POSITIVE_INFINITY
      );
      const marketFare = competitionFare && Number.isFinite(competitionFare)
        ? competitionFare
        : route?.demandProfile.avgMarketFareINR ?? targetBucket.basePriceINR;
      const cabinLoadFactorPct =
        targetFlight.seatCapacity.economy > 0
          ? (targetFlight.seatsSold.economy / targetFlight.seatCapacity.economy) * 100
          : 0;
      const daysToDeparture = Math.max(
        0,
        (targetFlight.scheduledDeparture.getTime() - simDate.getTime()) / 86400000
      );
      const priceAdvice = await recommendDynamicPrice({
        days_to_dep: Math.min(365, daysToDeparture),
        curr_lf: cabinLoadFactorPct,
        holiday_flag: route?.demandProfile.seasonalityPeakMonths.includes(targetFlight.scheduledDeparture.getMonth() + 1)
          ? 1
          : 0,
        comp_ratio: Math.min(5, Math.max(0.1, targetBucket.currentPriceINR / Math.max(1, marketFare))),
      });
      const proposedPriceINR = Math.round(
        targetBucket.basePriceINR * Math.min(1.45, Math.max(0.8, priceAdvice.optimal_price_multiplier))
      );
      const existingReview = pendingInbox.some(
        (item) =>
          item.actionType === 'FARE_REVIEW' &&
          String(item.actionPayload.flightId ?? '') === String(targetFlight._id) &&
          String(item.actionPayload.bucketCode ?? '') === targetBucket.code
      );
      if (proposedPriceINR !== targetBucket.currentPriceINR && !existingReview) {
        const change = proposedPriceINR < targetBucket.currentPriceINR ? 'reduce' : 'increase';
        const lowPriceINR = Math.round(
          targetBucket.basePriceINR * Math.min(1.45, Math.max(0.8, priceAdvice.lower_multiplier))
        );
        const highPriceINR = Math.round(
          targetBucket.basePriceINR * Math.min(1.45, Math.max(0.8, priceAdvice.upper_multiplier))
        );
        pricingSummary = `${avgLoadPct}% network load factor; pricing model suggests ${change} ${targetFlight.flightNumber} ${targetBucket.code} from ₹${targetBucket.currentPriceINR} to ₹${proposedPriceINR} (model range ₹${lowPriceINR}–₹${highPriceINR}; ${priceAdvice.source.replace(/_/g, ' ')}). Awaiting MD approval; no fare was changed.`;
        await DecisionInboxItem.create({
          inboxCode: `INB-FARE-${Date.now().toString().slice(-6)}`,
          title: `Review ${targetFlight.flightNumber} ${targetBucket.code} fare`,
          moduleSection: 'PRICING',
          urgency: avgLoadPct < 25 || avgLoadPct > 92 ? 'HIGH' : 'MEDIUM',
          raisedByAgentId: 'agent-pricing',
          raisedByAgentName: 'Ananya Verma (AI Revenue & Dynamic Pricing Agent)',
          summary: pricingSummary,
          amountINR: 0,
          bestCaseINR: 0,
          expectedCaseINR: 0,
          worstCaseINR: 0,
          recommendation: `Review the modelled ₹${proposedPriceINR} fare and ₹${lowPriceINR}–₹${highPriceINR} range against market conditions; the fare will change only after your approval.`,
          whatNotToDo: 'Do not treat simulated load factor as observed market demand or change prices without review.',
          risks: ['Load factor is based on the current simulated schedule and may not represent future demand.'],
          ifWaitConsequence: 'The current published fare remains unchanged.',
          actionType: 'FARE_REVIEW',
          actionPayload: {
            flightId: String(targetFlight._id),
            flightNumber: targetFlight.flightNumber,
            bucketCode: targetBucket.code,
            currentPriceINR: targetBucket.currentPriceINR,
            proposedPriceINR,
          },
          status: 'PENDING',
        });
        highlights.push(pricingSummary);
      } else if (existingReview) {
        pricingSummary = `A fare review for ${targetFlight.flightNumber} ${targetBucket.code} is already waiting for MD approval; current fare is unchanged.`;
      }
    }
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
      ? 'No catering orders placed; spend remains zero until a flight and passenger manifest require service.'
      : `Counted ${bookedPax} confirmed passengers across ${upcomingFlights.length} flights. This review did not place catering orders or book costs.`;

  // 5. Compute Specific Domain Activity Text per Agent ID
  const celebrationCount = bookings.filter((b) => b.celebration?.hasCelebration).length;
  const weatherRiskHub = airports
    .filter((a) => hubs.includes(a.iata))
    .sort((a, b) => (b.weatherProfile?.delayRiskPct ?? 0) - (a.weatherProfile?.delayRiskPct ?? 0))[0];

  const getAgentUpdate = (agentId: string): { action: string; summary: string } => {
    switch (agentId) {
      case 'csuite-coo':
        return {
          action: 'Network Dispatch Review',
          summary: `${airborneFlights.length} airborne, ${upcomingFlights.length} queued, ${delayedFlights.length} delayed across hubs (${hubs.join(', ') || 'None'}).`,
        };
      case 'csuite-cfo':
        return {
          action: 'Treasury & Burn Watch',
          summary: `${payrollResult?.status === 'DEFERRED' ? 'PAYROLL FUNDING ALERT. ' : ''}${payrollMonth} P&L: income ₹${(financeRevenueINR / 1e7).toFixed(2)} Cr, expenses ₹${(financeExpensesINR / 1e7).toFixed(2)} Cr, net ₹${(financeProfitLossINR / 1e7).toFixed(2)} Cr. Cash ₹${cashCr} Cr; fixed lease/EMI/payroll run-rate ₹${(totalFixedBurnINR / 1e7).toFixed(2)} Cr/mo.`,
        };
      case 'csuite-cco':
        return {
          action: 'Commercial & Yield Scan',
          summary:
            activeRoutes.length === 0
              ? `No active routes. ${routes.length} route records are available for MD review; no route launch or demand analysis was completed in this cycle.`
              : `Tracking ${activeRoutes.length} active routes (${bookings.length} recent web PNRs, avg ${avgLoadPct}% load factor).`,
        };
      case 'csuite-chro':
        return {
          action: 'Crew Readiness Audit',
          summary: `${staff.length} staff records (${captains.length} Captains, ${lames.length} LAMEs) vs ${fleet.length} aircraft. Duty limits and licence validity were not evaluated in this telemetry cycle.`,
        };
      case 'csuite-cso':
        return {
          action: 'DGCA Airworthiness Gate',
          summary: `${activePlanes.length} aircraft currently carry ACTIVE/IN_FLIGHT status; ${groundedPlanes.length} are grounded and ${safetyCount} safety records exist. Status telemetry is not engineering release certification.`,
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
              ? `No aircraft are on register; autopilot acquisition status: ${autonomy.highlights.find((item) => item.includes('Leased')) ?? 'awaiting startup funding or a feasible lease'}.`
              : `${fleet.length} aircraft on register; reviewed current status and valuation fields.${autonomy.highlights.length ? ` Autopilot activity: ${autonomy.highlights.join(' ')}` : ''}`,
        };
      case 'agent-route':
        return {
          action: 'Hub Bank O&D Analysis',
          summary: topRouteForecast
            ? `ML screened ${routeForecasts.length} active route scenarios. ${topRouteForecast.route.routeCode} leads at ${topRouteForecast.score.predicted_load_factor_pct}% modelled load factor (${topRouteForecast.score.worst_case_lf_pct}–${topRouteForecast.score.best_case_lf_pct}% range; ${topRouteForecast.score.source.replace(/_/g, ' ')}). Synthetic demand inputs; operational gates remain mandatory.`
            : `Evaluated ${airports.length} stations & ${routes.length} routes; ${activeRoutes.length} active routes, current hub focus ${hubs[0] ?? 'DEL'}.${autonomy.highlights.length ? ` Autopilot activity: ${autonomy.highlights.join(' ')}` : ''}`,
        };
      case 'agent-roster':
        return {
          action: 'FDTL Shift Check',
          summary:
            captains.length === 0
              ? 'No Captains are on the roster; flights requiring assigned pilots must not be dispatched.'
              : `${captains.length} Captains found in staff records. This cycle did not generate rosters or certify FDTL compliance.`,
        };
      case 'agent-hr':
        return {
          action: 'Hiring Pipeline Sync',
          summary:
            staff.length === 0
              ? 'No staff records found; recruitment is a planning requirement, not an active candidate pipeline.'
              : `${staff.length} staff records reviewed; no training certificates or real employee records are represented.${autonomy.highlights.length ? ` Autopilot activity: ${autonomy.highlights.join(' ')}` : ''}`,
        };
      case 'agent-fuel':
        return {
          action: 'Jet A-1 Arbitrage Scan',
          summary:
            tankeringCalc.recommendedTankerLiters > 0
              ? `Illustrative tankering scenario only: ${bestFuelStation} vs ${worstFuelStation} suggests ${tankeringCalc.recommendedTankerLiters}L and ₹${tankeringCalc.netSavingINR.toLocaleString('en-IN')} estimated net saving/leg. No flight fuel plan was changed.`
              : `Reviewed ${fxRates.length} FX pairs and station prices; no tankering recommendation was applied to a flight.`,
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
        return { action: 'CAR-145 Engineering Check', summary: maintActionText };
      case 'agent-hotel':
        return {
          action: 'Layover Hotel Block Monitor',
          summary: `Monitoring ${hotels.length} partner hotels and D2D batches. No partner settlement is recognized without a matching posted booking or remittance.`,
        };
      case 'agent-corp':
        return {
          action: 'B2B GST & Corporate Monitor',
          summary: `${corporates.length} corporate account records found. This cycle did not contact accounts or create contracts.`,
        };
      case 'agent-legal':
        return {
          action: 'Statutory & CPA Compliance',
          summary: `${legalCount} compliance check records exist. This cycle did not run a new legal assessment; individual checks remain scoped to their recorded inputs.`,
        };
      case 'agent-cost':
        return {
          action: 'Vendor Cost Audit',
          summary: topExpense
            ? `${payrollMonth} highest recorded spend is ${topExpense[0]} at ₹${(topExpense[1] / 1e7).toFixed(2)} Cr. This is a ledger concentration report, not a claim that vendor savings have been verified.`
            : `No operating outflows are posted for ${payrollMonth}; expense monitoring is based on immutable ledger entries.`,
        };
      case 'agent-cashflow':
        return {
          action: 'Liquidity Early Warning',
          summary:
            cashINR <= (simState?.minimumCashWarningINR ?? 0)
              ? `ALERT: Cash at ₹${cashCr} Cr is at or below the configured warning threshold. ${payrollResult?.status === 'DEFERRED' ? `Payroll is deferred by ₹${(payrollResult.cashShortfallINR / 1e7).toFixed(2)} Cr.` : ''} Autopilot may raise capped synthetic equity; verify the finance ledger for any transaction.`
              : `Cash is ₹${cashCr} Cr; ${payrollMonth} income less posted expense is ₹${(financeProfitLossINR / 1e7).toFixed(2)} Cr. Warning threshold ₹${((simState?.minimumCashWarningINR ?? 0) / 1e7).toFixed(1)} Cr.`,
        };
      case 'agent-fundraising':
        return {
          action: 'Capital Structure Watch',
          summary: `Recorded equity base at ₹${(equityINR / 1e7).toFixed(1)} Cr; active bank debt ₹${(activeLoans.reduce((s, l) => s + l.remainingPrincipalINR, 0) / 1e7).toFixed(1)} Cr.${autonomy.highlights.some((item) => item.includes('equity')) ? ` Autopilot: ${autonomy.highlights.find((item) => item.includes('equity'))}` : ''}`,
        };
      case 'agent-risk':
        return {
          action: 'Monte Carlo Downside Watch',
          summary: `Cash reserve is ₹${cashCr} Cr. A stress test was not run during this review; use the Finance stress-test tool for scenario ranges.`,
        };
      case 'agent-investor':
        return {
          action: 'ROI & Valuation Tracker',
          summary: `Tracking ₹${(equityINR / 1e7).toFixed(1)} Cr starting capital and ${fleet.length} aircraft; no investor valuation was calculated this cycle.`,
        };
      case 'agent-invoice':
        return {
          action: 'Ledger Verification',
          summary: `${ledgerCount} immutable ledger records indexed. ${financeMonthStart.toISOString().slice(0, 7)} recorded ${financeEntries.length} income/expense entries; P&L totals reconcile to ₹${(financeRevenueINR / 1e7).toFixed(2)} Cr income and ₹${(financeExpensesINR / 1e7).toFixed(2)} Cr expense.`,
        };
      case 'agent-income':
        return {
          action: 'Income & Revenue Assurance',
          summary: `${payrollMonth} recognized operating income is ₹${(financeRevenueINR / 1e7).toFixed(2)} Cr from posted, non-financing inflows. Founder contributions, equity and loans are excluded from revenue.`,
        };
      case 'agent-expense':
        return {
          action: 'Expense Category Review',
          summary: topExpense
            ? `${payrollMonth} largest expense category is ${topExpense[0]} at ₹${(topExpense[1] / 1e7).toFixed(2)} Cr; personal owner drawings are excluded from P&L expenses.`
            : `No P&L expenses have been posted for ${payrollMonth}; the report distinguishes personal drawings from operating costs.`,
        };
      case 'agent-payroll':
        return {
          action: 'Payroll & Compensation Review',
          summary: payrollResult?.status === 'DEFERRED'
            ? `Payroll for ${payrollMonth} is unpaid pending ₹${(payrollResult.cashShortfallINR / 1e7).toFixed(2)} Cr in available cash. Current monthly run-rate ₹${(monthlyPayrollINR / 1e7).toFixed(2)} Cr for ${staff.length} employees plus MD compensation.`
            : `${payrollResult?.status === 'PAID' ? `Payroll for ${payrollMonth} paid ₹${(payrollResult.totalPayrollINR / 1e7).toFixed(2)} Cr. ` : ''}Current monthly salary run-rate is ₹${(monthlyPayrollINR / 1e7).toFixed(2)} Cr for ${staff.length} employees including MD compensation.`,
        };
      case 'agent-pnl':
        return {
          action: 'Monthly Profit & Loss Report',
          summary: `${payrollMonth} posted P&L: income ₹${(financeRevenueINR / 1e7).toFixed(2)} Cr less expenses ₹${(financeExpensesINR / 1e7).toFixed(2)} Cr = ${financeProfitLossINR < 0 ? 'loss' : 'profit'} ₹${(Math.abs(financeProfitLossINR) / 1e7).toFixed(2)} Cr.`,
        };
      case 'agent-bank':
        return {
          action: 'RBI Prudential Credit Watch',
          summary:
            equityINR <= 0 && cashINR <= 0
              ? 'RBI Gate: Strictly blocking unsecured debt at ₹0 equity; inject Seed Capital before applying.'
              : `${loans.length} loan records found (${activeLoans.length} active facilities). Each new application receives a separate simulated credit assessment.`,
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
                  autonomousExecuted: false,
                  amountINR: 0,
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
