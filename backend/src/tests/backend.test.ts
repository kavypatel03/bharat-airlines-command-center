import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import { connectDatabase, disconnectDatabase } from '../config/db.js';
import { seedDatabaseIfEmpty } from '../seeds/seedDatabase.js';
import { createApp } from '../server.js';
import { AuditLedger } from '../models/AuditLedger.js';
import { Route } from '../models/Route.js';
import { Airport } from '../models/Airport.js';
import { DecisionInboxItem } from '../models/LegalAndAgent.js';
import { greatCircleKm, evaluateTankering, calculateMonthlyEmi } from '../engines/aviationMath.js';
import { runLegalComplianceGatekeeper } from '../engines/legalEngine.js';

const app = createApp();

beforeAll(async () => {
  await connectDatabase();
  await seedDatabaseIfEmpty(true, 'BENCHMARK');
});

afterAll(async () => {
  await disconnectDatabase();
});

describe('Bharat Airlines Core Aviation & Governance Tests', () => {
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

  it('Customer Website REST API searches flights, applies Demo Booking + Birthday Celebration, and updates live inventory & MD dashboard', async () => {
    const searchRes = await request(app).get('/api/v1/public/flights/search?origin=AMD&destination=DXB');
    expect(searchRes.status).toBe(200);
    expect(searchRes.body.results.length).toBeGreaterThan(0);
    const flight = searchRes.body.results[0];
    const initialSeatsRemaining = flight.remainingSeats;

    // Book on simulated customer website endpoint on birthday date (2026-12-14)
    const bookRes = await request(app)
      .post('/api/v1/customer/bookings')
      .send({
        flightInstanceId: flight.flightInstanceId,
        cabin: 'ECONOMY',
        passengers: [
          {
            fullName: 'Aarav Patel',
            dateOfBirth: '1995-12-14',
            passportNumberDemo: 'Z4928172',
            passportDob: '1995-12-14',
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
  });

  it('AI Boardroom holds multi-turn analytical debates and persists confirmed route & workplan in MongoDB', async () => {
    const startRes = await request(app).post('/api/v1/meetings/start').send({
      title: 'International Route Expansion Debate',
      attendeeIds: ['csuite-cfo', 'csuite-cco', 'csuite-cso', 'agent-bank'],
    });
    expect(startRes.status).toBe(201);
    const meetingId = startRes.body.meeting._id;

    // Turn 1: MD asks an open strategic business question
    const turn1 = await request(app).post(`/api/v1/meetings/${meetingId}/turn`).send({
      utterance: 'Think about a new international route we should open next',
    });
    expect(turn1.status).toBe(200);
    expect(turn1.body.contextState.lastTopic).toBe('NEW_ROUTE');
    expect(turn1.body.contextState.candidatesDiscussed.length).toBeGreaterThanOrEqual(1);
    const firstCand = turn1.body.contextState.candidatesDiscussed[0];

    const turn1Transcript: Array<{ speakerId: string; text: string; disagreesWith?: string }> = turn1.body.meeting.transcript;
    const ccoMsg = turn1Transcript.find((t) => t.speakerId === 'csuite-cco');
    const cfoMsg = turn1Transcript.find((t) => t.speakerId === 'csuite-cfo');
    expect(ccoMsg?.text).toContain(firstCand.routeCode);
    expect(cfoMsg?.disagreesWith).toBeTruthy();

    // Turn 2: MD confirms Option 1 and instructs AI officers to execute
    const turn2 = await request(app).post(`/api/v1/meetings/${meetingId}/turn`).send({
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
  });

  it('MD Inbox Do-It-Now execution genuinely raises Seed Capital, evaluates Bank Loans, leases Fleet, hires Crew & runs all 26 AI Agents', async () => {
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
    expect(ovAfter.body.kpis.staffCount).toBe(9);
    expect(ovAfter.body.kpis.cashBalanceINR).toBeGreaterThan(1500000000);

    // Run All 26 Autonomous AI Agents ground cycle
    const cycleRes = await request(app).post('/api/v1/agents/run-cycle').send({});
    expect(cycleRes.status).toBe(200);
    expect(cycleRes.body.report.updatedCount).toBe(26);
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
});
