import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import mongoose from 'mongoose';
import { connectDatabase, disconnectDatabase } from '../config/db.js';
import { env } from '../config/env.js';
import { seedDatabaseIfEmpty } from '../seeds/seedDatabase.js';
import { createApp } from '../server.js';
import { AuditLedger } from '../models/AuditLedger.js';
import { Route } from '../models/Route.js';
import { Airport } from '../models/Airport.js';
import { Aircraft } from '../models/Aircraft.js';
import { FlightInstance } from '../models/FlightInstance.js';
import { SimulationState } from '../models/SimulationState.js';
import { AiAgentProfile, DecisionInboxItem } from '../models/LegalAndAgent.js';
import { Staff } from '../models/Staff.js';
import { greatCircleKm, evaluateTankering, calculateMonthlyEmi } from '../engines/aviationMath.js';
import { LoanApplication } from '../models/Finance.js';
import { User } from '../models/User.js';
import { recordLedgerEntry } from '../engines/ledgerEngine.js';
import { runLegalComplianceGatekeeper } from '../engines/legalEngine.js';

const app = createApp();
let mdAuthToken = '';

async function loginMD() {
  const login = await request(app).post('/api/v1/auth/md/login').send({
    email: 'md@bharatairlines.in',
    password: 'Bharat@2026',
  });
  return login.body.token as string;
}

beforeAll(async () => {
  await connectDatabase();
  await seedDatabaseIfEmpty(true, 'BENCHMARK');
  mdAuthToken = await loginMD();
});

afterAll(async () => {
  await disconnectDatabase();
});

describe('Bharat Airlines Core Aviation & Governance Tests', () => {
  it('uses an isolated MongoDB database for test data', () => {
    expect(mongoose.connection.name.endsWith('_test')).toBe(true);
  });

  it('returns a JSON diagnostic instead of a platform HTML error for incomplete production configuration', async () => {
    const originalNodeEnv = env.nodeEnv;
    const originalConfigErrors = [...env.productionConfigErrors];
    env.nodeEnv = 'production';
    env.productionConfigErrors.splice(0, env.productionConfigErrors.length, 'CRON_SECRET (at least 32 characters)');

    try {
      const response = await request(app).post('/api/v1/auth/md/login').send({
        email: 'md@bharatairlines.in',
        password: 'irrelevant',
      });
      expect(response.status).toBe(503);
      expect(response.body).toMatchObject({
        error: 'Backend production configuration is incomplete.',
        missingSettings: ['CRON_SECRET (at least 32 characters)'],
      });
    } finally {
      env.nodeEnv = originalNodeEnv;
      env.productionConfigErrors.splice(0, env.productionConfigErrors.length, ...originalConfigErrors);
    }
  });

  it('recreates a missing MD account when the deployment database is already initialized', async () => {
    await User.deleteOne({ role: 'MD' });
    const seedResult = await seedDatabaseIfEmpty(false);
    expect(seedResult.seeded).toBe(false);

    const login = await request(app).post('/api/v1/auth/md/login').send({
      email: 'md@bharatairlines.in',
      password: 'Bharat@2026',
    });
    expect(login.status).toBe(200);
    mdAuthToken = login.body.token as string;
  });

  it('computes accurate great-circle distance DEL -> LHR', () => {
    const km = greatCircleKm(28.5562, 77.1, 51.47, -0.4543);
    expect(km).toBeGreaterThan(6650);
    expect(km).toBeLessThan(6800);
  });

  it('calculates Breguet weight-penalty fuel tankering accurately', () => {
    const res = evaluateTankering({
      tripFuelLiters: 12000,
      flightTimeHours: 3.5,
      maxCapacityLiters: 27200,
      originPricePerLiterINR: 64, // Cheap DXB fuel
      destPricePerLiterINR: 95, // Expensive BOM/DEL fuel
      reserveAndAltLiters: 3500,
    });
    expect(res.recommendedTankerLiters).toBeGreaterThan(0);
    expect(res.netSavingINR).toBeGreaterThan(0);
  });

  it('enforces immutable accounting on AuditLedger (blocks updateOne)', async () => {
    await expect(AuditLedger.updateOne({ entryNumber: 1 }, { $set: { amountINR: 999 } })).rejects.toThrow(/immutable/i);
  });

  it('Legal Gatekeeper blocks fake crossed-out prices, missing consent, and NO-GO defects', async () => {
    const fakePriceCheck = await runLegalComplianceGatekeeper({
      entityType: 'OFFER',
      entitySummary: 'Fake slash promo',
      data: { fakeCrossedOutPriceINR: 9000, realCompetitorOrWebsitePriceINR: 6000 },
    });
    expect(fakePriceCheck.passed).toBe(false);

    const consentCheck = await runLegalComplianceGatekeeper({
      entityType: 'PARTNER_MESSAGE',
      entitySummary: 'MakeMyTrip unsolicited message',
      data: { customerConsentGiven: false, cancellationFeeDisclosed: true },
    });
    expect(consentCheck.passed).toBe(false);

    const safetyCheck = await runLegalComplianceGatekeeper({
      entityType: 'ROSTER',
      entitySummary: 'Dispatch aircraft with NO-GO fault',
      data: { aircraftHasOpenNoGoDefect: true },
    });
    expect(safetyCheck.passed).toBe(false);
  });

  it('requires explicit MD login credentials and does not apply a default password', async () => {
    const missingPassword = await request(app)
      .post('/api/v1/auth/md/login')
      .send({ email: 'md@bharatairlines.in' });
    expect(missingPassword.status).toBe(400);

    const wrongPassword = await request(app)
      .post('/api/v1/auth/md/login')
      .send({ email: 'md@bharatairlines.in', password: 'not-the-account-password' });
    expect(wrongPassword.status).toBe(401);
  });

  it('labels aircraft cost output as an unverified scenario estimate and selects the financing mode consistently', async () => {
    const simState = await SimulationState.findOne({ key: 'GLOBAL_SIM' });
    expect(simState).toBeTruthy();
    const originalCashBalanceINR = simState!.cashBalanceINR;

    try {
      await SimulationState.updateOne({ key: 'GLOBAL_SIM' }, { $set: { cashBalanceINR: 0 } });
      const lowCashQuote = await request(app).post('/api/v1/fleet/advisor-quote').send({
        modelCode: 'A320neo',
        acquisitionMode: 'LEASED',
      });
      expect(lowCashQuote.status).toBe(200);
      expect(lowCashQuote.body.pricingDisclosure).toMatchObject({
        estimateOnly: true,
        supplierQuoteAvailable: false,
        currentMarketPriceVerified: false,
      });
      expect(lowCashQuote.body.planningEstimate.scenarioCashRequirementINR).toBeGreaterThan(0);
      expect(lowCashQuote.body.invoicePreview).toBeUndefined();
      expect(lowCashQuote.body.aiFleetAdvisor.recommendedMode).toBe('LEASED');

      await SimulationState.updateOne(
        { key: 'GLOBAL_SIM' },
        { $set: { cashBalanceINR: 10_000_000_000_000 } }
      );
      const highCashQuote = await request(app).post('/api/v1/fleet/advisor-quote').send({
        modelCode: 'A320neo',
        acquisitionMode: 'LEASED',
      });
      expect(highCashQuote.status).toBe(200);
      expect(highCashQuote.body.aiFleetAdvisor.recommendedMode).toBe('PURCHASED');
    } finally {
      await SimulationState.updateOne(
        { key: 'GLOBAL_SIM' },
        { $set: { cashBalanceINR: originalCashBalanceINR } }
      );
    }
  });

  it('Customer Website REST API searches flights, applies Demo Booking + Birthday Celebration, and updates live inventory & MD dashboard', async () => {
    const searchRes = await request(app).get('/api/v1/public/flights/search?origin=AMD&destination=DXB');
    expect(searchRes.status).toBe(200);
    expect(searchRes.body.results.length).toBeGreaterThan(0);
    const flight = searchRes.body.results[0];
    const initialSeatsRemaining = flight.remainingSeats;

    const flightDate = new Date(flight.scheduledDeparture).toISOString().slice(0, 10);
    const birthday = `1995${flightDate.slice(4)}`;
    const bookRes = await request(app)
      .post('/api/v1/customer/bookings')
      .send({
        flightInstanceId: flight.flightInstanceId,
        cabin: 'ECONOMY',
        passengers: [
          {
            fullName: 'Aarav Patel',
            dateOfBirth: birthday,
            passportNumberDemo: 'Z4928172',
            passportDob: birthday,
            seatNumber: '18A',
            mealPreference: 'VEG_INDIAN',
          },
        ],
        doorToDoor: {
          enabled: true,
          pickupCity: 'Rajkot',
          pickupMode: 'SHARED_BUS',
          hotelNights: 1,
        },
        partnerOffersConsent: true,
        birthdaySurpriseConsent: true,
        source: 'CUSTOMER_WEB',
      });

    expect(bookRes.status).toBe(201);
    const pnr = bookRes.body.booking.pnr;
    expect(bookRes.body.booking.celebration.hasCelebration).toBe(true);
    expect(bookRes.body.booking.celebration.cabinCrewAlerted).toBe(true);

    // Confirm via Test Payment Gateway
    const payRes = await request(app).post(`/api/v1/customer/bookings/${pnr}/pay`);
    expect(payRes.status).toBe(200);
    expect(payRes.body.booking.paymentStatus).toBe('DEMO_PAID');

    // Verify live seat inventory decreased immediately
    const searchAfter = await request(app).get('/api/v1/public/flights/search?origin=AMD&destination=DXB');
    const updatedFlight = searchAfter.body.results.find((f: { flightInstanceId: string }) => f.flightInstanceId === flight.flightInstanceId);
    expect(updatedFlight.remainingSeats).toBe(initialSeatsRemaining - 1);

    // Verify MD Overview sees the customer website booking immediately
    const mdRes = await request(app).get('/api/v1/sim/overview');
    expect(mdRes.status).toBe(200);
    expect(mdRes.body.recentWebBookings.some((b: { pnr: string }) => b.pnr === pnr)).toBe(true);
  });

  it('AI cycle uses ML route/fare advice without changing fare or cash before MD approval', async () => {
    const simState = await SimulationState.findOne({ key: 'GLOBAL_SIM' });
    expect(simState).toBeTruthy();
    const autopilotWasEnabled = simState!.autopilotEnabled;
    simState!.autopilotEnabled = false;
    await simState!.save();

    const flight = await FlightInstance.findOne({ status: 'SCHEDULED' });
    expect(flight).toBeTruthy();
    const economyBucket = flight!.fareBuckets.find((bucket) => bucket.cabin === 'ECONOMY');
    expect(economyBucket).toBeTruthy();
    const fareBefore = economyBucket!.currentPriceINR;
    const cashBefore = (await SimulationState.findOne({ key: 'GLOBAL_SIM' }))!.cashBalanceINR;

    const cycle = await request(app).post('/api/v1/agents/run-cycle').send({});
    expect(cycle.status).toBe(200);
    expect(cycle.body.report.autonomousActionsExecuted).toBe(0);
    expect(
      cycle.body.agents.find((agent: { agentId: string }) => agent.agentId === 'agent-route')?.lastActivitySummary
    ).toContain('ML screened');

    const updatedFlight = await FlightInstance.findById(flight!._id);
    expect(updatedFlight!.fareBuckets.find((bucket) => bucket.code === economyBucket!.code)!.currentPriceINR).toBe(fareBefore);
    expect((await SimulationState.findOne({ key: 'GLOBAL_SIM' }))!.cashBalanceINR).toBe(cashBefore);
    simState!.autopilotEnabled = autopilotWasEnabled;
    await simState!.save();
  });

  it('Independent AI Bank evaluates loan application strictly on RBI norms & EMI math', async () => {
    expect(calculateMonthlyEmi(10000000, 10, 12)).toBeGreaterThan(870000);
    const loanRes = await request(app)
      .post('/api/v1/finance/loans/apply')
      .send({
        requestedAmountINR: 1200000000,
        tenureMonths: 60,
        purpose: 'Working capital and A321XLR spare engine pool expansion at Delhi T3',
        collateralOffered: 'Aircraft spares & cash escrow',
        mdPitchExplanation: 'Strong DEL-SIN and AMD-DXB cash generation with 72% load factor supports comfortable DSCR coverage.',
      });
    expect(loanRes.status).toBe(201);
    expect(loanRes.body.loan.bankEvaluation.hardQuestions.length).toBeGreaterThan(0);
    expect(['APPROVED', 'APPROVED_HIGHER_RATE', 'REJECTED']).toContain(loanRes.body.bankDecisionStatus);

    const simState = await SimulationState.findOne({ key: 'GLOBAL_SIM' });
    const previousFinanceState = {
      cashBalanceINR: simState!.cashBalanceINR,
      startingCapitalINR: simState!.startingCapitalINR,
      totalRevenueINR: simState!.totalRevenueINR,
      totalExpenseINR: simState!.totalExpenseINR,
      ledgerStartEntryNumber: simState!.ledgerStartEntryNumber,
    };
    const latestLedger = await AuditLedger.findOne().sort({ entryNumber: -1 }).select('entryNumber').lean();
    await SimulationState.updateOne(
      { key: 'GLOBAL_SIM' },
      {
        $set: {
          cashBalanceINR: 0,
          startingCapitalINR: 0,
          totalRevenueINR: 0,
          totalExpenseINR: 0,
          ledgerStartEntryNumber: latestLedger?.entryNumber ?? 0,
        },
      }
    );
    const startupLoan = await request(app).post('/api/v1/finance/loans/apply').send({
      requestedAmountINR: 100_000,
      tenureMonths: 60,
      purpose: 'Small startup working capital request',
      collateralOffered: 'Promised future aircraft',
      mdPitchExplanation: 'The new route will probably generate enough sales in future.',
    });
    expect(startupLoan.status).toBe(201);
    expect(startupLoan.body.bankDecisionStatus).toBe('REJECTED');
    expect(startupLoan.body.loan.bankEvaluation.operatingIncome90dINR).toBe(0);
    expect(startupLoan.body.loan.bankEvaluation.decisionReason).toContain('insufficient demonstrated repayment capacity');
    const ledgerAfterStartupDecision = await AuditLedger.findOne().sort({ entryNumber: -1 }).select('entryNumber').lean();
    await SimulationState.updateOne(
      { key: 'GLOBAL_SIM' },
      {
        $set: {
          ...previousFinanceState,
          ledgerStartEntryNumber: ledgerAfterStartupDecision?.entryNumber ?? previousFinanceState.ledgerStartEntryNumber,
        },
      }
    );
  });

  it('24/7 Serverless Cron Tick & Exported ML Weights Inference execute accurately without Python pod', async () => {
    const cronRes = await request(app).post('/api/v1/sim/cron-tick');
    expect(cronRes.status).toBe(200);
    expect(cronRes.body.ok).toBe(true);
    expect(cronRes.body.tickCount).toBeGreaterThan(1);

    const mlRes = await request(app).post('/api/v1/ml/customer-choice').send({
      segment: 'FAMILY',
      bharat_fare_inr: 13500,
      comp_fare_inr: 16200,
      celebration_perk: 1,
    });
    expect(mlRes.status).toBe(200);
    expect(mlRes.body.bharat_choice_probability).toBeGreaterThan(0.5);

    const mcRes = await request(app).post('/api/v1/ml/monte-carlo').send({
      starting_cash_inr: 18000000000,
      base_monthly_rev_inr: 520000000,
      base_monthly_cost_inr: 430000000,
      n_runs: 200,
    });
    expect(mcRes.status).toBe(200);
    expect(mcRes.body.p90_best_case_12m_cash_inr).toBeGreaterThan(mcRes.body.p10_worst_case_12m_cash_inr);

    const invalidMlRes = await request(app)
      .post('/api/v1/ml/customer-choice')
      .send({ segment: 'UNKNOWN', bharat_fare_inr: -1 });
    expect(invalidMlRes.status).toBe(400);

    const routeScore = await request(app).post('/api/v1/ml/route-hub-score').send({
      direct_km: 4200,
      detour_pct: 4,
      local_demand: 380,
      conn_demand: 190,
      free_slots: 6,
      fare_advantage_pct: 8,
    });
    expect(routeScore.status).toBe(200);
    expect(routeScore.body.predicted_load_factor_pct).toBeGreaterThan(0);

    const lowDemandPrice = await request(app).post('/api/v1/ml/dynamic-pricing').send({
      days_to_dep: 21,
      curr_lf: 28,
      holiday_flag: 0,
      comp_ratio: 1,
    });
    const highDemandPrice = await request(app).post('/api/v1/ml/dynamic-pricing').send({
      days_to_dep: 21,
      curr_lf: 88,
      holiday_flag: 1,
      comp_ratio: 1,
    });
    expect(lowDemandPrice.status).toBe(200);
    expect(highDemandPrice.status).toBe(200);
    expect(lowDemandPrice.body.optimal_price_multiplier).toBeLessThan(highDemandPrice.body.optimal_price_multiplier);

    const invalidScenario = await request(app)
      .post('/api/v1/ml/monte-carlo')
      .send({ starting_cash_inr: -100, n_runs: 1000000 });
    expect(invalidScenario.status).toBe(400);
  });

  it('MD approval changes a fare only after compliance review and never books forecast value as cash', async () => {
    const flight = await FlightInstance.findOne({ status: 'SCHEDULED' });
    expect(flight).toBeTruthy();
    const bucket = flight!.fareBuckets.find((fare) => fare.cabin === 'ECONOMY');
    expect(bucket).toBeTruthy();
    const originalFare = bucket!.currentPriceINR;
    const proposedFare = originalFare + 100;
    const simState = await SimulationState.findOne({ key: 'GLOBAL_SIM' });
    const cashBefore = simState!.cashBalanceINR;
    const review = await DecisionInboxItem.create({
      inboxCode: `INB-FARE-TEST-${Date.now()}`,
      title: `Review ${flight!.flightNumber} fare`,
      moduleSection: 'PRICING',
      urgency: 'MEDIUM',
      raisedByAgentId: 'agent-pricing',
      raisedByAgentName: 'Pricing Agent',
      summary: 'Test recommendation, not recognized revenue.',
      amountINR: 0,
      bestCaseINR: 1200000,
      expectedCaseINR: 500000,
      worstCaseINR: -300000,
      recommendation: 'Review fare change.',
      whatNotToDo: 'Do not change without approval.',
      risks: ['Forecast uncertainty'],
      ifWaitConsequence: 'Current fare remains live.',
      actionType: 'FARE_REVIEW',
      actionPayload: {
        flightId: String(flight!._id),
        bucketCode: bucket!.code,
        currentPriceINR: originalFare,
        proposedPriceINR: proposedFare,
      },
      status: 'PENDING',
    });

    const incompleteChange = await request(app)
      .post(`/api/v1/inbox/${review._id}/respond`)
      .send({ decision: 'CHANGED' });
    expect(incompleteChange.status).toBe(400);

    const changedFare = proposedFare + 50;
    const result = await request(app)
      .post(`/api/v1/inbox/${review._id}/respond`)
      .send({ decision: 'CHANGED', modifiedAmountINR: changedFare });
    expect(result.status).toBe(200);
    const updatedFlight = await FlightInstance.findById(flight!._id);
    expect(updatedFlight!.fareBuckets.find((fare) => fare.code === bucket!.code)!.currentPriceINR).toBe(changedFare);
    expect((await SimulationState.findOne({ key: 'GLOBAL_SIM' }))!.cashBalanceINR).toBe(cashBefore);

    const repeatedResponse = await request(app)
      .post(`/api/v1/inbox/${review._id}/respond`)
      .send({ decision: 'APPROVED' });
    expect(repeatedResponse.status).toBe(409);
  });

  it('MRO authorization cannot clear a NO-GO defect or record repair spend before engineering sign-off', async () => {
    const flight = await FlightInstance.findOne({ status: 'SCHEDULED' });
    expect(flight).toBeTruthy();
    const event = await request(app)
      .post('/api/v1/operations/trigger-event')
      .send({ flightId: String(flight!._id), eventType: 'TECH_FAULT' });
    expect(event.status).toBe(200);

    const aircraft = await Aircraft.findById(flight!.aircraftId);
    expect(aircraft?.status).toBe('GROUNDED_FAULT');
    const cashBefore = (await SimulationState.findOne({ key: 'GLOBAL_SIM' }))!.cashBalanceINR;
    const repair = await DecisionInboxItem.create({
      inboxCode: `INB-MRO-TEST-${Date.now()}`,
      title: `Authorize repair for ${aircraft!.registration}`,
      moduleSection: 'FLEET',
      urgency: 'CRITICAL',
      raisedByAgentId: 'agent-maint',
      raisedByAgentName: 'Maintenance Agent',
      summary: 'Repair approval test.',
      amountINR: 850000,
      bestCaseINR: 0,
      expectedCaseINR: 0,
      worstCaseINR: 0,
      recommendation: 'Authorize a repair work order.',
      whatNotToDo: 'Do not release without engineering sign-off.',
      risks: ['Aircraft remains grounded'],
      ifWaitConsequence: 'Aircraft remains grounded.',
      actionType: 'MAINTENANCE_ESCALATION',
      actionPayload: { registration: aircraft!.registration },
      status: 'PENDING',
    });

    const result = await request(app).post(`/api/v1/inbox/${repair._id}/respond`).send({ decision: 'APPROVED' });
    expect(result.status).toBe(200);
    const afterRepairApproval = await Aircraft.findById(aircraft!._id);
    expect(afterRepairApproval?.status).toBe('GROUNDED_FAULT');
    expect(afterRepairApproval?.maintenance.openDefects.some((defect) => !defect.resolved)).toBe(true);
    expect((await SimulationState.findOne({ key: 'GLOBAL_SIM' }))!.cashBalanceINR).toBe(cashBefore);
  });

  it('SCRATCH mode starts strictly at ₹0 Cash, 0 Planes, 0 Staff and enforces funding before aircraft acquisition', async () => {
    const resetRes = await request(app).post('/api/v1/sim/reset').send({ mode: 'SCRATCH' });
    expect(resetRes.status).toBe(200);

    const ov = await request(app).get('/api/v1/sim/overview');
    expect(ov.body.kpis.cashBalanceINR).toBe(0);
    expect(ov.body.kpis.fleetCount).toBe(0);
    expect(ov.body.kpis.staffCount).toBe(0);
    expect(ov.body.kpis.isStartupMode).toBe(true);

    // Ordering aircraft at ₹0 cash is blocked cleanly
    const blockedOrder = await request(app).post('/api/v1/fleet/acquire').send({
      modelCode: 'A320neo',
      quantity: 1,
      acquisitionMode: 'LEASED',
      hubIata: 'DEL',
    });
    expect(blockedOrder.status).toBe(400);

    // Inject ₹250 Cr Promoter Seed Equity
    const eqRes = await request(app).post('/api/v1/finance/equity').send({
      roundName: 'Founder Day-0 Seed Capital',
      instrument: 'SEED_CAPITAL',
      investorName: 'Managing Director Promoter Group',
      amountRaisedINR: 2500000000,
      equityDilutedPct: 100,
    });
    expect(eqRes.status).toBe(201);

    // Now leasing 1st A320neo succeeds
    const acqRes = await request(app).post('/api/v1/fleet/acquire').send({
      modelCode: 'A320neo',
      quantity: 1,
      acquisitionMode: 'LEASED',
      hubIata: 'DEL',
      useCheaperVendors: true,
    });
    expect(acqRes.status).toBe(201);
    expect(acqRes.body.acquiredPlanes.length).toBe(1);
    expect(acqRes.body).toMatchObject({
      executionMode: 'SCENARIO_ONLY',
      realPurchaseExecuted: false,
    });
    expect(acqRes.body.deploymentPlans[0].status).toBe('PROPOSED');
    expect(acqRes.body.deploymentPlans[0].selectedRoute.routeCode).toBeTruthy();
    expect(acqRes.body.deploymentPlans[0].selectedRoute.modelSource).toMatch(/PYTHON_FASTAPI_ML|NODE_HEURISTIC_FALLBACK/);

    const deploymentCard = await DecisionInboxItem.findOne({
      actionType: 'AIRCRAFT_DEPLOYMENT_PLAN',
      'actionPayload.aircraftId': String(acqRes.body.acquiredPlanes[0]._id),
    });
    expect(deploymentCard?.status).toBe('PENDING');
    const deploymentList = await request(app).get('/api/v1/fleet/deployment-plans');
    expect(deploymentList.body.proposals.some((proposal: { _id: string }) => proposal._id === String(deploymentCard!._id))).toBe(true);
    const rejectedForCrew = await request(app)
      .post(`/api/v1/inbox/${deploymentCard!._id}/respond`)
      .send({ decision: 'APPROVED' });
    expect(rejectedForCrew.status).toBe(409);
    expect(rejectedForCrew.body.error).toContain('Crew gate blocked');
    expect((await Route.findById(acqRes.body.deploymentPlans[0].selectedRoute.routeId))?.isActive).toBe(false);
    expect(await FlightInstance.countDocuments({ aircraftId: acqRes.body.acquiredPlanes[0]._id })).toBe(0);
  });

  it('AI Boardroom holds multi-turn analytical debates and persists confirmed route & workplan in MongoDB', async () => {
    const startRes = await request(app).post('/api/v1/meetings/start').set('Authorization', `Bearer ${mdAuthToken}`).send({
      title: 'International Route Expansion Debate',
    });
    expect(startRes.status).toBe(201);
    expect(startRes.body.meeting.attendeeIds).toHaveLength(await AiAgentProfile.countDocuments());
    expect(startRes.body.meeting.attendeeIds).toContain('agent-pa');
    const meetingId = startRes.body.meeting._id;

    // Turn 1: MD asks an open strategic business question
    const turn1 = await request(app).post(`/api/v1/meetings/${meetingId}/turn`).set('Authorization', `Bearer ${mdAuthToken}`).send({
      utterance: 'Think about a new international route we should open next',
    });
    expect(turn1.status).toBe(200);
    expect(turn1.body.contextState.lastTopic).toBe('NEW_ROUTE');
    expect(turn1.body.contextState.candidatesDiscussed.length).toBeGreaterThanOrEqual(1);
    const allAgentReplies = turn1.body.meeting.transcript.slice(2) as Array<{ speakerId: string }>;
    expect(allAgentReplies).toHaveLength(startRes.body.meeting.attendeeIds.length);
    expect(new Set(allAgentReplies.map((reply) => reply.speakerId)).size).toBe(allAgentReplies.length);
    const firstCand = turn1.body.contextState.candidatesDiscussed[0];

    const turn1Transcript: Array<{ speakerId: string; text: string; disagreesWith?: string }> = turn1.body.meeting.transcript;
    const ccoMsg = turn1Transcript.find((t) => t.speakerId === 'csuite-cco');
    const cfoMsg = turn1Transcript.find((t) => t.speakerId === 'csuite-cfo');
    expect(ccoMsg?.text).toContain(firstCand.routeCode);
    expect(cfoMsg?.disagreesWith).toBeTruthy();

    // Turn 2: MD confirms Option 1 and instructs AI officers to execute
    const turn2 = await request(app).post(`/api/v1/meetings/${meetingId}/turn`).set('Authorization', `Bearer ${mdAuthToken}`).send({
      utterance: 'Okay I confirm Option 1 and proceed to work on that',
    });
    expect(turn2.status).toBe(200);
    expect(turn2.body.executedActionSummary).toContain(firstCand.routeCode);
    expect(turn2.body.contextState.pendingProposal).toBeUndefined();

    const savedRoute = await Route.findOne({ routeCode: firstCand.routeCode }).lean();
    const savedAirport = await Airport.findOne({ iata: firstCand.destinationIata }).lean();
    const inboxItem = await DecisionInboxItem.findOne({
      actionType: 'BOARDROOM_ROUTE_LAUNCH',
      title: { $regex: firstCand.routeCode },
    }).lean();

    expect(savedRoute).toBeTruthy();
    expect(savedAirport).toBeTruthy();
    expect(inboxItem).toBeTruthy();
  }, 10_000);

  it('MD Inbox Do-It-Now execution raises capital, deploys fleet and runs all 30 AI Agents', async () => {
    await request(app).post('/api/v1/sim/reset').send({ mode: 'SCRATCH' });

    const inbox1Res = await request(app).get('/api/v1/inbox');
    const items: Array<{ _id: string; actionType: string }> = inbox1Res.body.items;
    const seedCard = items.find((i) => i.actionType === 'DAY0_SEED_CAPITAL');
    const fleetCard = items.find((i) => i.actionType === 'DAY0_FIRST_AIRCRAFT');
    const crewCard = items.find((i) => i.actionType === 'DAY0_HIRE_CREW');
    expect(seedCard && fleetCard && crewCard).toBeTruthy();

    // Leasing aircraft BEFORE capital must cleanly block with 400
    const blockedLease = await request(app)
      .post(`/api/v1/inbox/${fleetCard!._id}/respond`)
      .send({ decision: 'APPROVED' });
    expect(blockedLease.status).toBe(400);

    // Approve Seed Capital via Inbox -> Cash rises to ₹250 Cr
    const seedExec = await request(app)
      .post(`/api/v1/inbox/${seedCard!._id}/respond`)
      .send({ decision: 'APPROVED' });
    expect(seedExec.status).toBe(200);
    expect(seedExec.body.executionSummary).toContain('250.0 Cr');

    // Approve Fleet Lease & Crew Hire via Inbox -> Aircraft #1 & 9 Staff inducted
    const fleetExec = await request(app)
      .post(`/api/v1/inbox/${fleetCard!._id}/respond`)
      .send({ decision: 'APPROVED' });
    expect(fleetExec.status).toBe(200);
    expect(fleetExec.body.executionSummary).toContain('A320neo');

    const crewExec = await request(app)
      .post(`/api/v1/inbox/${crewCard!._id}/respond`)
      .send({ decision: 'APPROVED' });
    expect(crewExec.status).toBe(200);
    expect(crewExec.body.executionSummary).toContain('9x launch crew');

    const acquiredAircraft = await Aircraft.findOne({ status: 'ACTIVE' }).sort({ createdAt: -1 });
    const deploymentCard = await DecisionInboxItem.findOne({
      actionType: 'AIRCRAFT_DEPLOYMENT_PLAN',
      'actionPayload.aircraftId': String(acquiredAircraft!._id),
    });
    expect(deploymentCard?.status).toBe('PENDING');
    const deploymentExec = await request(app)
      .post(`/api/v1/inbox/${deploymentCard!._id}/respond`)
      .send({ decision: 'APPROVED' });
    expect(deploymentExec.status).toBe(409);
    expect(deploymentExec.body.error).toContain('Crew gate blocked');
    const autopilotExec = await request(app).post('/api/v1/sim/autopilot/run').send({});
    expect(autopilotExec.status).toBe(200);
    expect(autopilotExec.body.highlights.join(' ')).toContain('Onboarded');
    expect(autopilotExec.body.highlights.join(' ')).toContain('scheduled');
    const deploymentFlights = await FlightInstance.find({ aircraftId: acquiredAircraft!._id }).sort({ scheduledDeparture: 1 });
    expect(deploymentFlights.length).toBeGreaterThan(2);
    expect(deploymentFlights.length % 2).toBe(0);
    expect(deploymentFlights[0].originIata).toBe(deploymentFlights[1].destinationIata);
    expect(deploymentFlights[0].crewAssigned).toHaveLength(6);
    const deploymentRoute = await Route.findById(deploymentFlights[0].routeId);
    const expectedDestinationRestMs =
      deploymentRoute!.outboundFlightTimeMin + deploymentRoute!.inboundFlightTimeMin <= 6 * 60
        ? 75 * 60 * 1000
        : 12 * 60 * 60 * 1000;
    expect(deploymentFlights[1].scheduledDeparture.getTime() - deploymentFlights[0].scheduledArrival.getTime()).toBe(expectedDestinationRestMs);
    expect(deploymentFlights.length).toBeLessThanOrEqual(42);
    const deploymentSimTime = (await SimulationState.findOne({ key: 'GLOBAL_SIM' }))!.simTime.getTime();
    const initialDepartureLead = deploymentFlights[0].scheduledDeparture.getTime() - deploymentSimTime;
    expect(initialDepartureLead).toBeGreaterThanOrEqual(60 * 60 * 1000);
    expect(initialDepartureLead).toBeLessThanOrEqual(7 * 60 * 60 * 1000);
    expect(deploymentFlights[2].scheduledDeparture.getTime() - deploymentFlights[1].scheduledArrival.getTime()).toBeGreaterThanOrEqual(75 * 60 * 1000);
    expect((await SimulationState.findOne({ key: 'GLOBAL_SIM' }))!.activeHubs).toContain(acquiredAircraft!.currentLocationIata);

    // Submit a Financer Loan Inbox Item -> Independent AI Bank evaluates & persists LoanApplication
    const loanCard = await DecisionInboxItem.create({
      inboxCode: 'INB-LOAN-TEST',
      title: 'Working Capital Bank Loan Application (₹25 Cr)',
      moduleSection: 'FINANCE',
      urgency: 'HIGH',
      raisedByAgentId: 'agent-cashflow',
      raisedByAgentName: 'Vikram Mehta (Cash-Flow Manager)',
      summary: 'Working capital facility backed by ₹250 Cr equity base and leased operations.',
      amountINR: 250000000,
      bestCaseINR: 400000000,
      expectedCaseINR: 250000000,
      worstCaseINR: -50000000,
      recommendation: 'Submit ₹25 Cr facility request to Independent AI Bank.',
      whatNotToDo: 'Avoid over-leverage.',
      risks: ['Interest servicing'],
      ifWaitConsequence: 'Lower liquidity cushion.',
      actionType: 'LOAN_APPLICATION',
      actionPayload: { requestedAmountINR: 250000000 },
      status: 'PENDING',
    });
    const loanExec = await request(app)
      .post(`/api/v1/inbox/${loanCard._id}/respond`)
      .send({ decision: 'APPROVED', mdNotes: 'Strong ₹250 Cr equity cushion and scheduled DEL launch.' });
    expect(loanExec.status).toBe(200);
    expect(['APPROVED', 'APPROVED_HIGHER_RATE', 'REJECTED']).toContain(loanExec.body.bankLoanStatus);

    const ovAfter = await request(app).get('/api/v1/sim/overview');
    expect(ovAfter.body.kpis.fleetCount).toBe(1);
    expect(ovAfter.body.kpis.staffCount).toBeGreaterThanOrEqual(9);
    expect(ovAfter.body.kpis.cashBalanceINR).toBeGreaterThan(1500000000);

    // Run all 30 autonomous AI agents
    const cycleRes = await request(app).post('/api/v1/agents/run-cycle').send({});
    expect(cycleRes.status).toBe(200);
    expect(cycleRes.body.report.updatedCount).toBe(30);
    expect(cycleRes.body.agents.every((a: { activityLog?: unknown[] }) => (a.activityLog?.length ?? 0) > 0)).toBe(true);
  });

  it('Hides inactive routes in SCRATCH mode and credits cash + revenue on AI lease-out/sale inbox approval', async () => {
    await request(app).post('/api/v1/sim/reset').send({ mode: 'SCRATCH' });

    const routesRes = await request(app).get('/api/v1/routes');
    expect(routesRes.status).toBe(200);
    expect(routesRes.body.routes.length).toBe(0);
    expect(routesRes.body.templateRoutes.length).toBeGreaterThan(0);

    // Seed equity + lease 1 plane, then approve an AI Lease-Out card
    await request(app).post('/api/v1/finance/equity').send({
      roundName: 'Test Seed',
      instrument: 'SEED_CAPITAL',
      investorName: 'Promoter',
      amountRaisedINR: 2500000000,
      equityDilutedPct: 100,
    });
    const acqRes = await request(app).post('/api/v1/fleet/acquire').send({
      modelCode: 'A320neo',
      quantity: 1,
      acquisitionMode: 'LEASED',
      hubIata: 'DEL',
      useCheaperVendors: true,
    });
    expect(acqRes.status).toBe(201);
    const reg = acqRes.body.acquiredPlanes[0].registration;

    const beforeOv = await request(app).get('/api/v1/sim/overview');
    const cashBefore = beforeOv.body.kpis.cashBalanceINR;
    const revBefore = beforeOv.body.kpis.totalRevenueINR;

    const leaseOutCard = await DecisionInboxItem.create({
      inboxCode: 'INB-LEASEOUT-TEST',
      title: `Lease-Out / Sell Proposal: ${reg} (A320neo)`,
      moduleSection: 'FLEET',
      urgency: 'MEDIUM',
      raisedByAgentId: 'agent-fleet',
      raisedByAgentName: 'Devendra Rao (AI Fleet Advisor)',
      summary: `Dry lease-out ${reg} for immediate cash inflow.`,
      amountINR: 93000000,
      bestCaseINR: 110000000,
      expectedCaseINR: 93000000,
      worstCaseINR: 60000000,
      recommendation: 'Approve Lease-Out',
      whatNotToDo: 'Leave idle',
      risks: ['Reduced spare'],
      ifWaitConsequence: 'Monthly lease burn continues.',
      actionType: 'FLEET_SELL_OR_LEASE_OUT',
      actionPayload: { registration: reg, disposition: 'LEASE_OUT' },
      status: 'PENDING',
    });

    const execRes = await request(app).post(`/api/v1/inbox/${leaseOutCard._id}/respond`).send({ decision: 'APPROVED' });
    expect(execRes.status).toBe(200);

    const afterOv = await request(app).get('/api/v1/sim/overview');
    expect(afterOv.body.kpis.cashBalanceINR).toBeGreaterThan(cashBefore);
    expect(afterOv.body.kpis.totalRevenueINR).toBeGreaterThan(revBefore);
  });

  it('Autopilot funds and launches a safe synthetic startup, is idempotent, and pauses cleanly', async () => {
    const resetRequestedAt = Date.now();
    const reset = await request(app).post('/api/v1/sim/reset').send({ mode: 'SCRATCH' });
    expect(reset.status).toBe(200);
    expect(reset.body.simState.autopilotEnabled).toBe(true);
    expect(Math.abs(new Date(reset.body.simState.simTime).getTime() - resetRequestedAt)).toBeLessThan(3 * 60 * 1000);

    const firstRun = await request(app).post('/api/v1/sim/autopilot/run').send({});
    expect(firstRun.status).toBe(200);
    expect(firstRun.body.enabled).toBe(true);
    expect(firstRun.body.actionsExecuted).toBeGreaterThan(0);

    const simState = await SimulationState.findOne({ key: 'GLOBAL_SIM' });
    const aircraft = await Aircraft.findOne({ status: 'ACTIVE' });
    const activeRoute = await Route.findOne({ isActive: true });
    const flights = aircraft
      ? await FlightInstance.find({ aircraftId: aircraft._id, status: 'SCHEDULED' }).sort({ scheduledDeparture: 1 })
      : [];
    expect(simState?.startingCapitalINR).toBeGreaterThan(0);
    expect(simState?.startingCapitalINR).toBeLessThanOrEqual(5_000_000_000);
    expect(simState?.cashBalanceINR).toBeGreaterThan(0);
    expect(simState?.totalRevenueINR).toBe(0);
    expect(aircraft?.acquisitionMode).toBe('LEASED');
    expect(activeRoute).toBeTruthy();
    expect(flights.length).toBeGreaterThanOrEqual(2);
    expect(flights.length % 2).toBe(0);
    expect(flights.length).toBeLessThanOrEqual(42);
    expect(flights[0].scheduledDeparture.getTime() - new Date(simState!.simTime).getTime()).toBeGreaterThanOrEqual(60 * 60 * 1000);
    expect(flights[0].scheduledDeparture.getTime() - new Date(simState!.simTime).getTime()).toBeLessThanOrEqual(7 * 60 * 60 * 1000);
    expect(flights.every((flight) => flight.crewAssigned.length === 6)).toBe(true);
    expect(flights.every((flight) => flight.crewAssigned.some((crew) => crew.role === 'CAPTAIN'))).toBe(true);
    expect(flights.every((flight) => flight.crewAssigned.some((crew) => crew.role === 'FIRST_OFFICER'))).toBe(true);
    const firstOutbound = flights.find((flight) => flight.originIata === activeRoute!.originIata);
    expect(firstOutbound).toBeTruthy();
    const tooCloseDeparture = await request(app).post('/api/v1/routes/schedule/create').send({
      flightNumber: 'BH-TEST-CLOSE-SPACING',
      routeId: String(activeRoute!._id),
      aircraftId: String(aircraft!._id),
      scheduledDepartureIso: new Date(firstOutbound!.scheduledDeparture.getTime() + 15 * 60 * 1000).toISOString(),
      bankWave: activeRoute!.bankWave,
    });
    expect(tooCloseDeparture.status).toBe(400);
    expect(tooCloseDeparture.body.reasons.join(' ')).toContain('FREQUENCY BLOCK');

    const controlRoom = await request(app).get('/api/v1/operations/control-room');
    expect(controlRoom.status).toBe(200);
    expect(controlRoom.body.simClock.simTime).toBeTruthy();
    expect(controlRoom.body.flights.some((flight: { _id: string }) => flight._id === String(flights[0]._id))).toBe(true);
    const overview = await request(app).get('/api/v1/sim/overview');
    const scheduleEnd = new Date(new Date(simState!.simTime).getTime() + 7 * 24 * 60 * 60 * 1000);
    const expectedUpcomingLegCount = await FlightInstance.countDocuments({
      status: 'SCHEDULED',
      scheduledDeparture: { $gte: simState!.simTime, $lte: scheduleEnd },
    });
    expect(overview.body.kpis.totalScheduledFlights).toBe(expectedUpcomingLegCount);
    const timetable = await request(app).get('/api/v1/routes/schedule');
    expect(timetable.status).toBe(200);
    expect(timetable.body.simClock.speedMode).toBeTruthy();
    const bankFlights = Object.values(timetable.body.banks as Record<string, Array<{ _id: string }>>).flat();
    expect(bankFlights.some((flight) => flight._id === String(flights[0]._id))).toBe(true);

    const flightCount = await FlightInstance.countDocuments({ aircraftId: aircraft!._id });
    const staffCount = await Staff.countDocuments();
    const secondRun = await request(app).post('/api/v1/sim/autopilot/run').send({});
    expect(secondRun.status).toBe(200);
    expect(await FlightInstance.countDocuments({ aircraftId: aircraft!._id })).toBe(flightCount);
    expect(await Staff.countDocuments()).toBe(staffCount);

    const startingCapitalBeforeLoan = simState!.startingCapitalINR;
    const loanAmountINR = 1_000_000_000_000;
    await LoanApplication.create({
      loanCode: 'LOAN-AUTOPILOT-EXPANSION-TEST',
      requestedAmountINR: loanAmountINR,
      approvedAmountINR: loanAmountINR,
      tenureMonths: 240,
      interestRatePct: 10,
      monthlyEmiINR: calculateMonthlyEmi(loanAmountINR, 10, 240),
      remainingPrincipalINR: loanAmountINR,
      purpose: 'Fund safe fleet expansion in simulator test',
      collateralOffered: 'Simulated operating assets',
      status: 'ACTIVE_REPAYING',
      bankEvaluation: {
        dscrRatio: 2,
        debtToEquityRatio: 1,
        collateralCoveragePct: 100,
        rbiNormStatus: 'COMPLIANT',
        hardQuestions: [],
        decisionReason: 'Test fixture for approved loan proceeds',
      },
      repaymentsPaidCount: 0,
    });
    await recordLedgerEntry({
      actorType: 'SYSTEM',
      actorName: 'Test bank disbursement',
      section: 'FINANCE',
      subSection: 'LOANS',
      direction: 'INFLOW',
      amountINR: loanAmountINR,
      reason: 'Approved simulated loan disbursement for autopilot expansion test.',
      mdDecision: 'AUTO_WITHIN_LIMIT',
      approverLevel: 'SYSTEM',
      resultSummary: 'Loan proceeds credited to operating cash.',
    });
    const loanFundedState = await SimulationState.findOne({ key: 'GLOBAL_SIM' });
    expect(loanFundedState?.cashBalanceINR).toBeGreaterThan(loanAmountINR);
    expect(loanFundedState?.totalRevenueINR).toBe(0);
    const expansionRun = await request(app).post('/api/v1/sim/autopilot/run').send({});
    expect(expansionRun.status).toBe(200);
    expect(expansionRun.body.highlights.join(' ')).toContain('Finance AI approved');
    expect((await SimulationState.findOne({ key: 'GLOBAL_SIM' }))?.startingCapitalINR).toBe(startingCapitalBeforeLoan);
    const acquiredAircraft = await Aircraft.find({ status: { $in: ['ACTIVE', 'IN_FLIGHT'] } }).sort({ createdAt: 1 });
    expect(acquiredAircraft.length).toBe(2);
    const secondAircraftId = acquiredAircraft.find((plane) => String(plane._id) !== String(aircraft!._id))!._id;

    const secondAircraftRun = await request(app).post('/api/v1/sim/autopilot/run').send({});
    expect(secondAircraftRun.status).toBe(200);
    expect(secondAircraftRun.body.highlights.join(' ')).toContain('Onboarded');
    const secondAircraftFlights = await FlightInstance.find({ aircraftId: secondAircraftId, status: 'SCHEDULED' });
    expect(secondAircraftFlights.length).toBeGreaterThanOrEqual(2);
    expect(secondAircraftFlights.length % 2).toBe(0);
    expect(secondAircraftFlights.some((flight) => flight.routeCode !== flights[0].routeCode)).toBe(true);
    const secondAircraftOutbound = secondAircraftFlights
      .filter((flight) => flight.originIata === flight.routeCode.split('-')[0])
      .sort((a, b) => a.scheduledDeparture.getTime() - b.scheduledDeparture.getTime());
    expect(
      secondAircraftOutbound.slice(1).every(
        (flight, index) =>
          flight.scheduledDeparture.getTime() - secondAircraftOutbound[index].scheduledDeparture.getTime() >= 45 * 60 * 1000
      )
    ).toBe(true);
    expect(secondAircraftFlights.every((flight) => flight.crewAssigned.length === 6)).toBe(true);
    const firstAircraftCrew = new Set(flights.flatMap((flight) => flight.crewAssigned.map((crew) => String(crew.staffId))));
    expect(
      secondAircraftFlights.every((flight) =>
        flight.crewAssigned.every((crew) => !firstAircraftCrew.has(String(crew.staffId)))
      )
    ).toBe(true);

    const paused = await request(app)
      .patch('/api/v1/sim/settings')
      .send({ autopilotEnabled: false });
    expect(paused.status).toBe(200);
    const pausedRun = await request(app).post('/api/v1/sim/autopilot/run').send({});
    expect(pausedRun.body.enabled).toBe(false);
    expect(pausedRun.body.actionsExecuted).toBe(0);
    expect(await FlightInstance.countDocuments({ aircraftId: aircraft!._id })).toBe(flightCount);
    expect(await FlightInstance.countDocuments({ aircraftId: secondAircraftId })).toBe(secondAircraftFlights.length);
  });

  it('Finance agents automate payroll and keep founder transactions outside operating P&L', async () => {
    const reset = await request(app).post('/api/v1/sim/reset').send({ mode: 'SCRATCH' });
    expect(reset.status).toBe(200);
    await SimulationState.updateOne(
      { key: 'GLOBAL_SIM' },
      { $set: { cashBalanceINR: 50_000_000_000, mdMonthlySalaryINR: 250_000 } }
    );

    const agentProfiles = await AiAgentProfile.find().lean();
    expect(agentProfiles).toHaveLength(30);
    expect(agentProfiles.filter((agent) => ['agent-income', 'agent-expense', 'agent-payroll', 'agent-pnl'].includes(agent.agentId))).toHaveLength(4);

    const simStateBeforePayroll = await SimulationState.findOne({ key: 'GLOBAL_SIM' });
    const payrollMonth = simStateBeforePayroll!.simTime.toISOString().slice(0, 7);
    const [year, month] = payrollMonth.split('-').map(Number);
    const previousPayrollMonth = new Date(Date.UTC(year, month - 2, 1)).toISOString().slice(0, 7);
    await SimulationState.updateOne(
      { key: 'GLOBAL_SIM' },
      { $set: { lastPayrollMonth: previousPayrollMonth } }
    );

    const agentCycle = await request(app).post('/api/v1/agents/run-cycle').send({});
    expect(agentCycle.status).toBe(200);
    expect(agentCycle.body.report.highlights.join(' ')).toContain(`Finance payroll paid for ${payrollMonth}`);
    expect(agentCycle.body.report.updatedCount).toBe(30);

    const stateAfterPayroll = await SimulationState.findOne({ key: 'GLOBAL_SIM' });
    const payrollRetry = await request(app).post('/api/v1/finance/payroll/run').send({});
    expect(payrollRetry.body.payroll.status).toBe('ALREADY_PAID');
    expect((await SimulationState.findOne({ key: 'GLOBAL_SIM' }))?.cashBalanceINR).toBe(stateAfterPayroll?.cashBalanceINR);

    const reportBeforeOwnerTransactions = await request(app).get('/api/v1/finance/reports');
    expect(reportBeforeOwnerTransactions.status).toBe(200);
    expect(reportBeforeOwnerTransactions.body.payroll.paidThisMonthINR).toBe(
      reportBeforeOwnerTransactions.body.payroll.monthlyTotalINR
    );
    const incomeBeforeOwnerTransactions = reportBeforeOwnerTransactions.body.summary.incomeINR;
    const expensesBeforeOwnerTransactions = reportBeforeOwnerTransactions.body.summary.expensesINR;

    const contribution = await request(app).post('/api/v1/finance/md-profile/transactions').send({
      kind: 'PERSONAL_CONTRIBUTION',
      amountINR: 1_000_000,
      reason: 'Founder liquidity support for finance report test',
    });
    expect(contribution.status).toBe(201);
    const draw = await request(app).post('/api/v1/finance/md-profile/transactions').send({
      kind: 'PERSONAL_DRAW',
      amountINR: 100_000,
      reason: 'Founder distribution for finance report test',
    });
    expect(draw.status).toBe(201);

    const reportAfterOwnerTransactions = await request(app).get('/api/v1/finance/reports');
    expect(reportAfterOwnerTransactions.body.summary.incomeINR).toBe(incomeBeforeOwnerTransactions);
    expect(reportAfterOwnerTransactions.body.summary.expensesINR).toBe(expensesBeforeOwnerTransactions);
    expect(
      reportAfterOwnerTransactions.body.expenseByCategory
        .filter((category: { category: string }) => ['CREW_STAFF_PAY', 'MD_COMPENSATION'].includes(category.category))
        .reduce((sum: number, category: { amountINR: number }) => sum + category.amountINR, 0)
    ).toBeGreaterThanOrEqual(reportAfterOwnerTransactions.body.payroll.monthlyTotalINR);

    const profile = await request(app).get('/api/v1/finance/md-profile');
    expect(profile.status).toBe(200);
    expect(profile.body.currentDayNumber).toBeGreaterThanOrEqual(1);
    expect(profile.body.salaryReceivedINR).toBe(250_000);
    expect(profile.body.personalContributionsINR).toBe(1_000_000);
    expect(profile.body.personalDrawsINR).toBe(100_000);
    expect(
      profile.body.transactions.every(
        (transaction: { entryNumber: number }) =>
          transaction.entryNumber > (simStateBeforePayroll!.ledgerStartEntryNumber ?? 0)
      )
    ).toBe(true);

    const nextMonthTime = new Date(Date.UTC(year, month, 5));
    await SimulationState.updateOne(
      { key: 'GLOBAL_SIM' },
      { $set: { simTime: nextMonthTime, lastPayrollMonth: payrollMonth, cashBalanceINR: 0 } }
    );
    const deferredPayroll = await request(app).post('/api/v1/finance/payroll/run').send({});
    expect(deferredPayroll.body.payroll.status).toBe('DEFERRED');
    expect(deferredPayroll.body.payroll.cashShortfallINR).toBeGreaterThan(0);

    await AiAgentProfile.deleteMany({});
    await SimulationState.updateOne({ key: 'GLOBAL_SIM' }, { $set: { cashBalanceINR: 50_000_000_000 } });
    const payrollWithoutAgentProfiles = await request(app).post('/api/v1/agents/run-cycle').send({});
    expect(payrollWithoutAgentProfiles.status).toBe(200);
    expect(payrollWithoutAgentProfiles.body.report.updatedCount).toBe(0);
    expect(payrollWithoutAgentProfiles.body.report.highlights.join(' ')).toContain(
      `Finance payroll paid for ${nextMonthTime.toISOString().slice(0, 7)}`
    );
  });

  it('Routine voice actions use the MD session while high-impact commands require a password', async () => {
    const reset = await request(app).post('/api/v1/sim/reset').send({ mode: 'SCRATCH' });
    expect(reset.status).toBe(200);
    const unauthenticated = await request(app).post('/api/v1/assistant/commands/preview').send({
      command: 'start an international route',
    });
    expect(unauthenticated.status).toBe(401);

    const token = await loginMD();
    const internationalPreview = await request(app)
      .post('/api/v1/assistant/commands/preview')
      .set('Authorization', `Bearer ${token}`)
      .send({
        command: 'Start a new international route: Dubai to Mumbai and Mumbai to Singapore, with Mumbai as the hub and layover.',
      });
    expect(internationalPreview.status).toBe(201);
    expect(internationalPreview.body.intent).toBe('START_INTERNATIONAL_SERVICE');
    expect(internationalPreview.body.requiresPassword).toBe(false);
    expect(internationalPreview.body.summary).toContain('no real money is moved');
    expect(internationalPreview.body.summary).toContain('Dubai → Mumbai → Singapore');
    expect(internationalPreview.body.summary).toContain('BOM-DXB, BOM-SIN');
    expect(internationalPreview.body.summary).toContain('with BOM as hub');
    expect(internationalPreview.body.summary).toContain('current funding gap ₹');

    const internationalExecution = await request(app)
      .post(`/api/v1/assistant/commands/${internationalPreview.body.commandId}/confirm`)
      .set('Authorization', `Bearer ${token}`)
      .send({});
    expect(internationalExecution.status).toBe(200);
    expect(internationalExecution.body.status).toBe('EXECUTED');
    const scheduledInternational = await FlightInstance.find({
      routeCode: { $in: ['BOM-DXB', 'BOM-SIN'] },
      status: 'SCHEDULED',
      scheduledDeparture: { $gte: reset.body.simState.simTime },
    }).lean();
    expect(new Set(scheduledInternational.map((flight) => flight.routeCode))).toEqual(
      new Set(['BOM-DXB', 'BOM-SIN'])
    );
    for (const scheduledFlight of scheduledInternational) {
      expect((await Route.findById(scheduledFlight.routeId))?.isInternational).toBe(true);
    }

    const replay = await request(app)
      .post(`/api/v1/assistant/commands/${internationalPreview.body.commandId}/confirm`)
      .set('Authorization', `Bearer ${token}`)
      .send({});
    expect(replay.status).toBe(409);

    const loanPreview = await request(app)
      .post('/api/v1/assistant/commands/preview')
      .set('Authorization', `Bearer ${token}`)
      .send({ command: 'Apply for a loan of ten lakh rupees for startup working capital' });
    expect(loanPreview.status).toBe(201);
    expect(loanPreview.body.intent).toBe('APPLY_FOR_LOAN');
    expect(loanPreview.body.requiresPassword).toBe(true);
    expect(loanPreview.body.summary).toContain('₹10,00,000');
    const cashBeforeLoanDecision = (await SimulationState.findOne({ key: 'GLOBAL_SIM' }))!.cashBalanceINR;
    const loanWithoutPassword = await request(app)
      .post(`/api/v1/assistant/commands/${loanPreview.body.commandId}/confirm`)
      .set('Authorization', `Bearer ${token}`)
      .send({});
    expect(loanWithoutPassword.status).toBe(400);
    const loanWithWrongPassword = await request(app)
      .post(`/api/v1/assistant/commands/${loanPreview.body.commandId}/confirm`)
      .set('Authorization', `Bearer ${token}`)
      .send({ password: 'incorrect-password' });
    expect(loanWithWrongPassword.status).toBe(401);
    const loanExecution = await request(app)
      .post(`/api/v1/assistant/commands/${loanPreview.body.commandId}/confirm`)
      .set('Authorization', `Bearer ${token}`)
      .send({ password: 'Bharat@2026' });
    expect(loanExecution.status).toBe(200);
    expect(loanExecution.body.resultSummary).toContain('REJECTED');
    expect((await SimulationState.findOne({ key: 'GLOBAL_SIM' }))!.cashBalanceINR).toBe(cashBeforeLoanDecision);

    const cancellationPreview = await request(app)
      .post('/api/v1/assistant/commands/preview')
      .set('Authorization', `Bearer ${token}`)
      .send({ command: 'cancel all future scheduled flights' });
    expect(cancellationPreview.body.requiresPassword).toBe(true);
    const cancellationWithoutPassword = await request(app)
      .post(`/api/v1/assistant/commands/${cancellationPreview.body.commandId}/confirm`)
      .set('Authorization', `Bearer ${token}`)
      .send({});
    expect(cancellationWithoutPassword.status).toBe(400);
    expect(await FlightInstance.countDocuments({ status: 'SCHEDULED' })).toBeGreaterThan(0);
    const cancellation = await request(app)
      .post(`/api/v1/assistant/commands/${cancellationPreview.body.commandId}/confirm`)
      .set('Authorization', `Bearer ${token}`)
      .send({ password: 'Bharat@2026' });
    expect(cancellation.status).toBe(200);
    expect(cancellation.body.resultSummary).toContain('Departed and in-air flights were not altered');
    expect(await FlightInstance.countDocuments({ status: 'SCHEDULED' })).toBe(0);
  }, 10_000);

  it('Understands two-city route requests and answers assistant chat from current simulator context', async () => {
    await request(app).post('/api/v1/sim/reset').send({ mode: 'SCRATCH' });
    const token = await loginMD();
    const international = await request(app)
      .post('/api/v1/assistant/commands/preview')
      .set('Authorization', `Bearer ${token}`)
      .send({ command: 'Stanton International route from Mumbai to Singapore' });
    expect(international.status).toBe(201);
    expect(international.body.summary).toContain('Mumbai → Singapore');
    expect(international.body.summary).toContain('BOM-SIN');

    const viaHub = await request(app)
      .post('/api/v1/assistant/commands/preview')
      .set('Authorization', `Bearer ${token}`)
      .send({ command: 'Start a new international route from Dubai to Singapore via Bombay' });
    expect(viaHub.status).toBe(201);
    expect(viaHub.body.summary).toContain('Dubai → Mumbai → Singapore');
    expect(viaHub.body.summary).toContain('BOM-DXB, BOM-SIN');

    const requestedA350 = await request(app)
      .post('/api/v1/assistant/commands/preview')
      .set('Authorization', `Bearer ${token}`)
      .send({ command: 'Start a new international route like Dubai to Singapore via Mumbai using a 350 aircraft' });
    expect(requestedA350.status).toBe(201);
    expect(requestedA350.body.summary).toContain('A350-900');
    expect(requestedA350.body.summary).toContain('added to the compatible aircraft list for: BOM-DXB');
    const requestedA350Execution = await request(app)
      .post(`/api/v1/assistant/commands/${requestedA350.body.commandId}/confirm`)
      .set('Authorization', `Bearer ${token}`)
      .send({});
    expect(requestedA350Execution.status).toBe(200);
    const bombayDubaiRoute = await Route.findOne({ routeCode: 'BOM-DXB' }).lean();
    expect(bombayDubaiRoute?.allowedAircraftModels).toContain('A350-900');
    const scheduledA350Sectors = await FlightInstance.find({
      routeCode: { $in: ['BOM-DXB', 'BOM-SIN'] },
      status: 'SCHEDULED',
    }).lean();
    expect(new Set(scheduledA350Sectors.map((flight) => flight.routeCode))).toEqual(
      new Set(['BOM-DXB', 'BOM-SIN'])
    );

    const domestic = await request(app)
      .post('/api/v1/assistant/commands/preview')
      .set('Authorization', `Bearer ${token}`)
      .send({ command: 'Start a new route from Mumbai to Delhi' });
    expect(domestic.status).toBe(201);
    expect(domestic.body.intent).toBe('START_ROUTE_SERVICE');
    expect(domestic.body.summary).toContain('Mumbai → Delhi');
    expect(domestic.body.summary).toContain('BOM-DEL');
    const domesticExecution = await request(app)
      .post(`/api/v1/assistant/commands/${domestic.body.commandId}/confirm`)
      .set('Authorization', `Bearer ${token}`)
      .send({});
    expect(domesticExecution.status).toBe(200);
    const domesticRoute = await Route.findOne({ routeCode: 'BOM-DEL' }).lean();
    expect(domesticRoute?.isInternational).toBe(false);
    expect(await FlightInstance.countDocuments({
      routeId: domesticRoute?._id,
      status: 'SCHEDULED',
    })).toBeGreaterThan(0);

    const greeting = await request(app)
      .post('/api/v1/assistant/chat')
      .set('Authorization', `Bearer ${token}`)
      .send({ message: 'How are you?' });
    expect(greeting.status).toBe(200);
    expect(greeting.body.reply).toContain('ready to help');

    const navigation = await request(app)
      .post('/api/v1/assistant/chat')
      .set('Authorization', `Bearer ${token}`)
      .send({ message: 'Open Routes and show the latest route' });
    expect(navigation.status).toBe(200);
    expect(navigation.body.navigateTo).toBe('ROUTES');
    expect(navigation.body.reply).toContain('latest route');
  }, 10_000);
});
