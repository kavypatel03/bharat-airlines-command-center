import { Aircraft } from '../models/Aircraft.js';
import { Airport } from '../models/Airport.js';
import { EquityOrIpo } from '../models/Finance.js';
import { FlightInstance } from '../models/FlightInstance.js';
import { HotelContract } from '../models/HotelAndPartner.js';
import { AiAgentProfile, type IDecisionInboxItem } from '../models/LegalAndAgent.js';
import { Route } from '../models/Route.js';
import { SimulationState } from '../models/SimulationState.js';
import { HiringPlan, Staff, type AviationRole } from '../models/Staff.js';
import { evaluateLoanWithAiBank } from './aiOrchestratorEngine.js';
import { AIRCRAFT_CATALOG } from './aviationMath.js';
import { recordLedgerEntry } from './ledgerEngine.js';
import { sseBus } from '../utils/sseBus.js';
import { runLegalComplianceGatekeeper } from './legalEngine.js';
import { createAircraftDeploymentPlans, executeAircraftDeploymentPlan } from './fleetDeploymentEngine.js';

export interface InboxExecutionResult {
  executionSummary: string;
  actionSucceeded: boolean;
  preconditionFailed?: boolean;
  statusCode?: number;
  bankLoanStatus?: 'APPROVED' | 'APPROVED_HIGHER_RATE' | 'REJECTED';
  recordedMonetaryLedger?: boolean;
}

async function logAgentExecution(agentIds: string[], action: string, summary: string, amountINR = 0) {
  const simState = await SimulationState.findOne({ key: 'GLOBAL_SIM' }).select('simTime').lean();
  const simDate = simState?.simTime ?? new Date();
  await AiAgentProfile.updateMany(
    { agentId: { $in: agentIds } },
    {
      $set: { lastActivitySummary: summary },
      $push: {
        activityLog: {
          $each: [
            {
              timestamp: new Date(),
              simDate,
              action,
              reason: summary,
              autonomousExecuted: false,
              amountINR,
            },
          ],
          $slice: -25,
        },
      },
    }
  );
}

/**
 * Executes genuine ground-level simulator actions whenever the MD clicks
 * "Do It / Approve" or "Change It" on any Decision Inbox card.
 */
export async function executeApprovedInboxDecision(params: {
  item: IDecisionInboxItem;
  decision: 'APPROVED' | 'CHANGED';
  mdNotes?: string;
  modifiedAmountINR?: number;
}): Promise<InboxExecutionResult> {
  const { item, decision, mdNotes, modifiedAmountINR } = params;
  const payload = (item.actionPayload ?? {}) as Record<string, unknown>;
  const simState = await SimulationState.findOne({ key: 'GLOBAL_SIM' });
  const currentCash = simState?.cashBalanceINR ?? 0;

  const isSeedCapital =
    item.actionType === 'DAY0_SEED_CAPITAL' ||
    item.actionType === 'BOARDROOM_SEED_EQUITY' ||
    item.actionType === 'SEED_CAPITAL';

  const isLoanRequest =
    item.actionType === 'LOAN_APPLICATION' ||
    item.actionType === 'DAY0_LOAN' ||
    item.actionType === 'CASH_RUNWAY_ALERT' ||
    (/bank loan|working[- ]capital loan|loan application/i.test(item.title) && item.moduleSection === 'FINANCE');

  const isAircraftOrder =
    item.actionType === 'DAY0_FIRST_AIRCRAFT' ||
    item.actionType === 'BOARDROOM_FLEET_ORDER' ||
    item.actionType === 'ACQUIRE_FLEET';

  const isCrewHiring =
    item.actionType === 'DAY0_HIRE_CREW' ||
    item.actionType === 'BOARDROOM_CREW_HIRE' ||
    item.actionType === 'HIRE_CREW';

  const isRouteLaunch =
    item.actionType === 'BOARDROOM_ROUTE_LAUNCH' ||
    item.actionType === 'ROUTE_BANK_ALIGN';
  const isFareReview = item.actionType === 'FARE_REVIEW';

  if (item.actionType === 'AIRCRAFT_DEPLOYMENT_PLAN') {
    const result = await executeAircraftDeploymentPlan(item, decision);
    if (!result.success) {
      return {
        executionSummary: result.summary,
        actionSucceeded: false,
        preconditionFailed: true,
        statusCode: result.statusCode ?? 409,
      };
    }
    await logAgentExecution(['agent-route', 'agent-hr', 'agent-roster'], 'MD approved aircraft deployment plan', result.summary);
    sseBus.emit('agent.activity', { message: result.summary });
    return { executionSummary: result.summary, actionSucceeded: true };
  }

  if (isFareReview) {
    const flightId = String(payload.flightId ?? '');
    const bucketCode = String(payload.bucketCode ?? '');
    const currentPriceINR = Number(payload.currentPriceINR);
    if (decision === 'CHANGED' && modifiedAmountINR === undefined) {
      return {
        executionSummary: 'Enter the fare you want to set before submitting a changed fare review.',
        actionSucceeded: false,
        preconditionFailed: true,
        statusCode: 400,
      };
    }
    const proposedPriceINR = Math.round(
      decision === 'CHANGED' ? Number(modifiedAmountINR) : Number(payload.proposedPriceINR)
    );
    const flight = flightId ? await FlightInstance.findById(flightId) : null;
    if (!flight || !Number.isFinite(proposedPriceINR) || proposedPriceINR <= 0) {
      return {
        executionSummary: 'Fare review is invalid or its flight no longer exists; no fare was changed.',
        actionSucceeded: false,
        preconditionFailed: true,
        statusCode: 400,
      };
    }

    const bucket = flight.fareBuckets.find((fareBucket) => fareBucket.code === bucketCode);
    if (!bucket || bucket.currentPriceINR !== currentPriceINR) {
      return {
        executionSummary: `Fare review for ${flight.flightNumber} is stale; current fare has changed and requires a fresh review.`,
        actionSucceeded: false,
        preconditionFailed: true,
        statusCode: 409,
      };
    }

    const legalCheck = await runLegalComplianceGatekeeper({
      entityType: 'FARE',
      entitySummary: `MD-approved fare review ${flight.flightNumber} ${bucketCode}`,
      data: {
        basePriceINR: proposedPriceINR,
        taxesAndFeesINR: 0,
        shownFinalPriceINR: proposedPriceINR,
        hiddenFeesINR: 0,
      },
    });
    if (!legalCheck.passed) {
      return {
        executionSummary: `Compliance blocked the fare change: ${legalCheck.blockedReasons.join('; ')}`,
        actionSucceeded: false,
        preconditionFailed: true,
        statusCode: 400,
      };
    }

    bucket.currentPriceINR = proposedPriceINR;
    await flight.save();
    const summary = `MD approved ${flight.flightNumber} ${bucketCode} fare change from ₹${currentPriceINR} to ₹${proposedPriceINR}. No revenue is recorded until a ticket is sold.`;
    await logAgentExecution(['agent-pricing'], `MD approved fare review ${flight.flightNumber}`, summary);
    sseBus.emit('agent.activity', { message: summary });
    return { executionSummary: summary, actionSucceeded: true };
  }

  // 1. Promoter Seed Equity Injection
  if (isSeedCapital) {
    const raiseINR = Math.max(
      10000000,
      Math.round(
        modifiedAmountINR ??
          Number(payload.recommendedEquityINR ?? payload.amountRaisedINR ?? (item.amountINR || 2500000000))
      )
    );
    if (simState) {
      simState.startingCapitalINR += raiseINR;
      if (simState.minimumCashWarningINR === 0) {
        simState.minimumCashWarningINR = Math.min(1000000000, Math.round(raiseINR * 0.12));
      }
      await simState.save();
    }

    const round = await EquityOrIpo.create({
      roundName: `MD Approved Inbox Seed Capital (${item.inboxCode})`,
      instrument: 'SEED_CAPITAL',
      investorName: 'Managing Director & Promoter Syndicate',
      amountRaisedINR: raiseINR,
      equityDilutedPct: 100,
      impliedValuationINR: raiseINR,
      status: 'COMPLETED',
      investorAgentAssessment: `Capitalized Bharat Airlines with ₹${(raiseINR / 1e7).toFixed(1)} Cr cash via MD Inbox execution.`,
    });

    await recordLedgerEntry({
      actorType: 'MD',
      actorName: 'Managing Director & CEO',
      section: 'FINANCE',
      subSection: 'INVESTOR_SHARES',
      direction: 'INFLOW',
      amountINR: raiseINR,
      vendorOrCounterparty: round.investorName,
      reason: `MD approved Inbox Seed Capital (${item.inboxCode}): ${item.title}`,
      mdDecision: decision,
      resultSummary: `Injected ₹${(raiseINR / 1e7).toFixed(2)} Cr Promoter Equity; cash balance updated.`,
      referenceModel: 'EquityOrIpo',
      referenceId: String(round._id),
    });

    const summary = `Injected ₹${(raiseINR / 1e7).toFixed(1)} Cr Seed Equity into Cash Reserve. Aircraft leasing & crew hiring are now unlocked.`;
    await logAgentExecution(['csuite-cfo', 'agent-cashflow', 'agent-fundraising', 'agent-investor'], `Inbox Seed Capital (${item.inboxCode})`, summary, raiseINR);
    sseBus.emit('agent.activity', { message: summary });
    return { executionSummary: summary, actionSucceeded: true, recordedMonetaryLedger: true };
  }

  // 2. Bank Loan Submission to Independent AI Bank (RBI Norms Preserved)
  if (isLoanRequest) {
    const requestedINR = Math.max(
      10000000,
      Math.round(
        modifiedAmountINR ??
          Number(payload.suggestedLoanINR ?? payload.requestedAmountINR ?? (item.amountINR || 1000000000))
      )
    );
    const tenureMonths = Number(payload.tenureMonths ?? 60);
    const pitch = mdNotes?.trim() || item.summary || 'Working capital and initial aircraft lease security facility requested per MD Inbox approval.';

    const { loan, bankDecisionStatus } = await evaluateLoanWithAiBank({
      requestedAmountINR: requestedINR,
      tenureMonths,
      purpose: `${item.title} (${item.inboxCode})`,
      collateralOffered: String(payload.collateralOffered ?? 'Corporate Cash Flow & Flight Equipment'),
      mdPitchExplanation: pitch,
      aiAdviceSnapshot: {
        agentName: item.raisedByAgentName,
        suggestedAmountINR: requestedINR,
        riskNote: item.risks.join('; '),
      },
    });

    if (bankDecisionStatus === 'REJECTED') {
      const summary = `Finance agent submitted Loan ${loan.loanCode} (₹${(requestedINR / 1e7).toFixed(1)} Cr) to Independent AI Bank — REJECTED under RBI norms: ${loan.bankEvaluation.decisionReason}`;
      await logAgentExecution(['csuite-cfo', 'agent-cashflow', 'agent-bank'], `Loan Application ${loan.loanCode} Rejected`, summary, 0);
      return {
        executionSummary: summary,
        actionSucceeded: false,
        bankLoanStatus: 'REJECTED',
      };
    }

    const summary = `Finance agent secured Loan ${loan.loanCode}: ₹${(loan.approvedAmountINR / 1e7).toFixed(2)} Cr disbursed at ${loan.interestRatePct}% p.a. (EMI ₹${(loan.monthlyEmiINR / 1e5).toFixed(2)} L/mo).`;
    await logAgentExecution(['csuite-cfo', 'agent-cashflow', 'agent-bank'], `Loan Application ${loan.loanCode} Disbursed`, summary, loan.approvedAmountINR);
    sseBus.emit('agent.activity', { message: summary });
    return {
      executionSummary: summary,
      actionSucceeded: true,
      bankLoanStatus: bankDecisionStatus,
      recordedMonetaryLedger: true,
    };
  }

  // 3. Aircraft Acquisition / Dry Lease Order
  if (isAircraftOrder) {
    const modelRaw = String(payload.suggestedModel ?? payload.modelCode ?? 'A320neo') as keyof typeof AIRCRAFT_CATALOG;
    const spec = AIRCRAFT_CATALOG[modelRaw] ?? AIRCRAFT_CATALOG.A320neo;
    const rawMode = String(payload.mode ?? payload.acquisitionMode ?? 'LEASED');
    const acquisitionMode: 'PURCHASED' | 'LEASED' | 'USED' =
      rawMode === 'PURCHASED' || rawMode === 'OWNED' ? 'PURCHASED' : rawMode === 'USED' ? 'USED' : 'LEASED';

    const baseUnitPrice = acquisitionMode === 'USED' ? Math.round(spec.listPriceINR * 0.42) : spec.listPriceINR;
    const customizationsPerPlane = Math.round((spec.category === 'WIDEBODY' ? 920000000 : 285000000) * 0.82); // Value vendor default
    const upfrontINR =
      acquisitionMode === 'LEASED'
        ? spec.monthlyLeaseINR * 3 + customizationsPerPlane + 28000000
        : Math.round(baseUnitPrice * 1.075) + customizationsPerPlane + 28000000;

    if (currentCash < upfrontINR) {
      return {
        executionSummary: `Cannot acquire ${spec.modelCode} (${acquisitionMode}): Cash balance ₹${(currentCash / 1e7).toFixed(2)} Cr is below required ₹${(upfrontINR / 1e7).toFixed(2)} Cr deposit. Inject Seed Capital or secure a Bank Loan first.`,
        actionSucceeded: false,
        preconditionFailed: true,
        statusCode: 400,
      };
    }

    const existingCount = await Aircraft.countDocuments();
    const suffix = String.fromCharCode(65 + (existingCount % 26)) + String.fromCharCode(72 + (existingCount % 15));
    const registration = `VT-B${suffix}`;
    const totalSeats =
      spec.defaultLayout.economy.seats + spec.defaultLayout.premiumEconomy.seats + spec.defaultLayout.business.seats;
    const hubIata = simState?.activeHubs?.[0] ?? 'DEL';

    const ac = await Aircraft.create({
      registration,
      modelCode: spec.modelCode,
      manufacturer: spec.manufacturer,
      category: spec.category,
      seatLayout: spec.defaultLayout,
      totalSeats,
      mtowKg: spec.mtowKg,
      maxRangeKm: spec.maxRangeKm,
      fuelCapacityLiters: spec.fuelCapacityLiters,
      baseFuelBurnLitersPerHr: spec.baseFuelBurnLitersPerHr,
      currentFuelBurnLitersPerHr: spec.baseFuelBurnLitersPerHr,
      baseMaintCostPerHrINR: spec.baseMaintCostPerHrINR,
      currentMaintCostPerHrINR: spec.baseMaintCostPerHrINR,
      cruiseSpeedKmh: spec.cruiseSpeedKmh,
      engineType: spec.engineType,
      acquisitionMode,
      purchaseDate: new Date(),
      purchasePriceINR: baseUnitPrice,
      currentValuationINR: baseUnitPrice,
      monthlyLeaseINR: acquisitionMode === 'LEASED' ? spec.monthlyLeaseINR : 0,
      currentLocationIata: hubIata,
      status: 'ACTIVE',
      ageYears: acquisitionMode === 'USED' ? 8.5 : 0.1,
    });

    await recordLedgerEntry({
      actorType: 'MD',
      actorName: 'Managing Director & CEO',
      section: 'FLEET',
      subSection: acquisitionMode === 'LEASED' ? 'LEASES' : 'AIRCRAFT_PURCHASES',
      expenseCategory: 'AIRCRAFT_PURCHASE_LEASE',
      direction: 'OUTFLOW',
      amountINR: upfrontINR,
      vendorOrCounterparty: `${spec.manufacturer} / GIFT City Lessor`,
      reason: `MD Inbox Approved Aircraft (${item.inboxCode}): ${registration} (${spec.modelCode}, ${acquisitionMode})`,
      mdDecision: decision,
      resultSummary: `Inducted ${registration} (${spec.modelCode}) at ${hubIata} hub.`,
      referenceModel: 'Aircraft',
      referenceId: String(ac._id),
    });

    const deploymentPlans = await createAircraftDeploymentPlans([ac], hubIata, simState?.simTime ?? new Date());
    const selectedRoute = deploymentPlans[0]?.selectedRoute;
    const summary = selectedRoute
      ? `Leased & inducted ${registration} (${spec.modelCode}, ${totalSeats} seats) at ${hubIata} for ₹${(upfrontINR / 1e7).toFixed(2)} Cr upfront. ML prepared ${selectedRoute.routeCode} and a ${selectedRoute.weeklyRoundTrips}-round-trip weekly crew plan for MD review.`
      : `Leased & inducted ${registration} (${spec.modelCode}, ${totalSeats} seats) at ${hubIata} for ₹${(upfrontINR / 1e7).toFixed(2)} Cr upfront. ${deploymentPlans[0]?.reason ?? 'No feasible route was found.'}`;
    await logAgentExecution(['agent-fleet', 'csuite-cco', 'csuite-cso'], `Inducted ${registration}`, summary, upfrontINR);
    sseBus.emit('agent.activity', { message: summary });
    return { executionSummary: summary, actionSucceeded: true, recordedMonetaryLedger: true };
  }

  // 4. Hire Launch Crew Cohort (Captains, First Officers, Cabin Crew, CAR-145 LAME)
  if (isCrewHiring) {
    const firstPlane = await Aircraft.findOne({ status: { $ne: 'RETIRED' } }).select('modelCode currentLocationIata').lean();
    const aircraftType = String(payload.aircraftType ?? firstPlane?.modelCode ?? 'A320neo');
    const baseIata = firstPlane?.currentLocationIata ?? simState?.activeHubs?.[0] ?? 'DEL';
    const cohortCostINR = Math.round(modifiedAmountINR ?? (item.amountINR > 0 ? item.amountINR : 35000000));

    if (currentCash < cohortCostINR) {
      return {
        executionSummary: `Cannot hire launch crew cohort: Cash balance ₹${(currentCash / 1e7).toFixed(2)} Cr is below ₹${(cohortCostINR / 1e7).toFixed(2)} Cr onboarding/simulator cost. Raise capital first.`,
        actionSucceeded: false,
        preconditionFailed: true,
        statusCode: 400,
      };
    }

    const rosterSpec: Array<{ role: AviationRole; dept: 'FLIGHT_DECK' | 'CABIN' | 'ENGINEERING'; salary: number; label: string }> = [
      { role: 'CAPTAIN', dept: 'FLIGHT_DECK', salary: 720000, label: 'Capt.' },
      { role: 'CAPTAIN', dept: 'FLIGHT_DECK', salary: 720000, label: 'Capt.' },
      { role: 'FIRST_OFFICER', dept: 'FLIGHT_DECK', salary: 340000, label: 'FO' },
      { role: 'FIRST_OFFICER', dept: 'FLIGHT_DECK', salary: 340000, label: 'FO' },
      { role: 'PURSER', dept: 'CABIN', salary: 140000, label: 'Purser' },
      { role: 'CABIN_ATTENDANT', dept: 'CABIN', salary: 78000, label: 'Crew' },
      { role: 'CABIN_ATTENDANT', dept: 'CABIN', salary: 78000, label: 'Crew' },
      { role: 'CABIN_ATTENDANT', dept: 'CABIN', salary: 78000, label: 'Crew' },
      { role: 'LAME', dept: 'ENGINEERING', salary: 280000, label: 'Er.' },
    ];

    const namesPool = ['Raghav Sharma', 'Neeraj Nair', 'Vikramjit Gill', 'Aniket Kulkarni', 'Megha Joshi', 'Sana Mirza', 'Kavya Reddy', 'Rohan Das', 'Rajeshwar Rao'];
    const stamp = Date.now().toString().slice(-5);

    for (let i = 0; i < rosterSpec.length; i += 1) {
      const spec = rosterSpec[i];
      const code = `BH-CRW-${stamp}-${i + 1}`;
      await Staff.create({
        employeeCode: code,
        fullName: `${spec.label} ${namesPool[i]}`,
        role: spec.role,
        department: spec.dept,
        baseIata,
        licenceNumber: `DGCA-${code}`,
        licenceExpiry: new Date('2029-12-31'),
        medicalExpiry: new Date('2027-12-31'),
        typeRatings: [aircraftType],
        monthlySalaryINR: spec.salary,
        equipmentIssued: [
          { item: 'Uniform Set, Shoes & Safety Gear', costINR: 18500, vendor: 'Raymond Aviation Tailors', issuedAt: new Date() },
          { item: 'Crew ID Card, Diary & Logbook Kit', costINR: 4200, vendor: 'PrintCraft Delhi', issuedAt: new Date() },
        ],
      });
    }

    await HiringPlan.create({
      title: `Launch Cohort: 9x Rated Flight, Cabin & Engineering Team (${aircraftType})`,
      role: 'CAPTAIN',
      headcount: rosterSpec.length,
      baseIata,
      triggerReason: `MD Inbox Execution (${item.inboxCode})`,
      status: 'COMPLETED',
      costBreakdownINR: { totalINR: cohortCostINR },
      aiAdvisorNote: `Rented Level-D simulator blocks saved ₹110 Cr upfront vs buying own simulator.`,
    });

    await recordLedgerEntry({
      actorType: 'MD',
      actorName: 'Managing Director & CEO',
      section: 'CREW',
      subSection: 'SALARIES_HIRING',
      expenseCategory: 'HIRING',
      direction: 'OUTFLOW',
      amountINR: cohortCostINR,
      vendorOrCounterparty: 'DGCA ATO Simulator & Aviation Recruiters',
      reason: `Onboarded 9x launch crew (${aircraftType}) at ${baseIata} via Inbox (${item.inboxCode})`,
      mdDecision: decision,
      resultSummary: `Onboarded 2 Captains, 2 First Officers, 4 Cabin Crew & 1 CAR-145 LAME Engineer.`,
    });

    const summary = `Hired 9x launch crew (2 Captains, 2 FOs, 4 Cabin Crew, 1 LAME Engineer) rated for ${aircraftType} at ${baseIata}.`;
    await logAgentExecution(['agent-hr', 'csuite-chro', 'agent-roster'], `Hired ${aircraftType} Crew`, summary, cohortCostINR);
    sseBus.emit('agent.activity', { message: summary });
    return { executionSummary: summary, actionSucceeded: true, recordedMonetaryLedger: true };
  }

  // 5. Route Activation / Launch Schedule
  if (isRouteLaunch) {
    const routeCode = String(payload.routeCode ?? payload.pair ?? '');
    const route = routeCode ? await Route.findOne({ routeCode }) : null;
    if (route) {
      route.isActive = true;
      await route.save();

      const activePlane = await Aircraft.findOne({ status: 'ACTIVE', maxRangeKm: { $gte: route.distanceKm * 1.08 } });
      const captain = activePlane ? await Staff.findOne({ role: 'CAPTAIN', typeRatings: activePlane.modelCode }) : null;

      if (activePlane && captain) {
        const simTime = simState?.simTime ? new Date(simState.simTime) : new Date();
        const depDate = new Date(simTime.getTime() + 4 * 3600000);
        const arrDate = new Date(depDate.getTime() + route.outboundFlightTimeMin * 60000);
        const fCount = await FlightInstance.countDocuments();
        const ecoCap = activePlane.seatLayout.economy.seats;
        const peCap = activePlane.seatLayout.premiumEconomy.seats;
        const bizCap = activePlane.seatLayout.business.seats;
        const fn = `BH-${300 + fCount + 1}`;

        await FlightInstance.create({
          flightNumber: fn,
          routeId: route._id,
          routeCode: route.routeCode,
          originIata: route.originIata,
          destinationIata: route.destinationIata,
          aircraftId: activePlane._id,
          aircraftRegistration: activePlane.registration,
          aircraftModel: activePlane.modelCode,
          scheduledDeparture: depDate,
          scheduledArrival: arrDate,
          estimatedDeparture: depDate,
          estimatedArrival: arrDate,
          dayOfWeek: depDate.getUTCDay(),
          bankWave: route.bankWave,
          status: 'SCHEDULED',
          seatCapacity: { economy: ecoCap, premiumEconomy: peCap, business: bizCap },
          fareBuckets: [
            { code: 'Y1', cabin: 'ECONOMY', allocatedSeats: Math.round(ecoCap * 0.4), soldSeats: 0, basePriceINR: route.baseFaresINR.economy, currentPriceINR: route.baseFaresINR.economy },
            { code: 'Y2', cabin: 'ECONOMY', allocatedSeats: Math.round(ecoCap * 0.6), soldSeats: 0, basePriceINR: Math.round(route.baseFaresINR.economy * 1.25), currentPriceINR: Math.round(route.baseFaresINR.economy * 1.25) },
            { code: 'W1', cabin: 'PREMIUM_ECONOMY', allocatedSeats: peCap, soldSeats: 0, basePriceINR: route.baseFaresINR.premiumEconomy, currentPriceINR: route.baseFaresINR.premiumEconomy },
            { code: 'J1', cabin: 'BUSINESS', allocatedSeats: bizCap, soldSeats: 0, basePriceINR: route.baseFaresINR.business, currentPriceINR: route.baseFaresINR.business },
          ],
          crewAssigned: [{ staffId: captain._id, name: captain.fullName, role: captain.role }],
        });

        const summary = `Activated route ${route.routeCode} & scheduled flight ${fn} (${activePlane.registration}) — live for Customer Website ticket booking!`;
        await logAgentExecution(['agent-route', 'csuite-cco', 'csuite-coo'], `Launched Flight ${fn}`, summary, 0);
        sseBus.emit('agent.activity', { message: summary });
        return { executionSummary: summary, actionSucceeded: true };
      }

      const summary = `Activated route ${route.routeCode} in Network Planning. Waiting for an ACTIVE aircraft & rated Captain before dispatching Flight #1.`;
      await logAgentExecution(['agent-route', 'csuite-cco'], `Activated Route ${route.routeCode}`, summary, 0);
      return { executionSummary: summary, actionSucceeded: true };
    }
  }

  // 6. Aging Aircraft Retirement / Sale / Lease-Out
  const isFleetSellOrLeaseOut =
    item.actionType === 'FLEET_RETIREMENT_PROMPT' ||
    item.actionType === 'FLEET_SELL_OR_LEASE_OUT' ||
    /\b(sell|lease\s*out|sublease|retire)\b/i.test(item.title);
  if (isFleetSellOrLeaseOut) {
    const reg = String(payload.registration ?? '');
    const ac = reg
      ? await Aircraft.findOne({ registration: reg, status: { $nin: ['RETIRED', 'LEASED_OUT'] } })
      : await Aircraft.findOne({ status: { $nin: ['RETIRED', 'LEASED_OUT'] } }).sort({ ageYears: -1 });
    if (ac) {
      const isLeaseOut =
        String(payload.disposition ?? '').toUpperCase() === 'LEASE_OUT' ||
        /\blease\s*out|sublease\b/i.test(item.title);
      const proceedsINR = isLeaseOut
        ? Math.max(5000000, Math.round(modifiedAmountINR ?? (ac.monthlyLeaseINR > 0 ? ac.monthlyLeaseINR * 3 : ac.currentValuationINR * 0.08)))
        : Math.max(10000000, Math.round(modifiedAmountINR ?? ac.currentValuationINR * 0.72));
      ac.status = isLeaseOut ? 'LEASED_OUT' : 'RETIRED';
      await ac.save();
      await recordLedgerEntry({
        actorType: 'MD',
        actorName: 'Managing Director & CEO',
        section: 'FLEET',
        subSection: isLeaseOut ? 'LEASES' : 'AIRCRAFT_PURCHASES',
        direction: 'INFLOW',
        amountINR: proceedsINR,
        vendorOrCounterparty: isLeaseOut ? 'Dry-Lease Lessee Carrier' : 'Secondary Aircraft Market Buyer',
        reason: `${isLeaseOut ? 'Leased out' : 'Retired & sold'} ${ac.registration} (${ac.modelCode}) per Inbox approval (${item.inboxCode})`,
        mdDecision: decision,
        resultSummary: `${isLeaseOut ? 'Leased out' : 'Sold'} ${ac.registration} and credited ₹${(proceedsINR / 1e7).toFixed(2)} Cr to cash & revenue.`,
      });
      const summary = `${isLeaseOut ? 'Leased out' : 'Sold/retired'} ${ac.registration} (${ac.modelCode}) and credited ₹${(proceedsINR / 1e7).toFixed(2)} Cr to treasury & revenue.`;
      await logAgentExecution(['agent-fleet', 'csuite-cfo'], `${isLeaseOut ? 'Leased out' : 'Retired'} ${ac.registration}`, summary, proceedsINR);
      sseBus.emit('agent.activity', { message: summary });
      return { executionSummary: summary, actionSucceeded: true, recordedMonetaryLedger: true };
    }
  }

  // 7. Hotel Guarantee Renewal
  if (item.actionType === 'HOTEL_LIMIT_RENEW') {
    const city = String(payload.city ?? 'London');
    const newLimit = Number(payload.newLimit ?? 19);
    await HotelContract.updateOne({ city }, { guaranteedRoomLimit: newLimit });
    const summary = `Updated ${city} partner hotel room guarantee to ${newLimit} rooms/night.`;
    await logAgentExecution(['agent-hotel'], `Updated ${city} Hotel Block`, summary, 0);
    return { executionSummary: summary, actionSucceeded: true };
  }

  // 8. Repair authorization does not constitute a maintenance release.
  if (item.actionType === 'MAINTENANCE_ESCALATION') {
    const reg = String(payload.registration ?? '');
    const ac = reg ? await Aircraft.findOne({ registration: reg }) : await Aircraft.findOne({ status: 'GROUNDED_FAULT' });
    if (ac) {
      const summary = `MRO repair authorization recorded for ${ac.registration}. Aircraft remains ${ac.status}; a qualified engineer must complete the repair and sign off the aircraft before it can return to service.`;
      await logAgentExecution(['agent-maint', 'csuite-cso'], `Repair authorized for ${ac.registration}`, summary);
      return { executionSummary: summary, actionSucceeded: true };
    }
  }

  // Unknown directives are recorded as decisions only; they never create money movement.
  const genericSummary = `Directive "${item.title}" acknowledged (${decision}) and assigned to ${item.raisedByAgentName}.`;
  if (item.raisedByAgentId) {
    await logAgentExecution([item.raisedByAgentId], `MD ${decision} Directive`, genericSummary, 0);
  }
  return { executionSummary: genericSummary, actionSucceeded: true };
}
