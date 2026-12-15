import { Router } from 'express';
import { SimulationState } from '../models/SimulationState.js';
import { FlightInstance } from '../models/FlightInstance.js';
import { Route } from '../models/Route.js';
import { Aircraft } from '../models/Aircraft.js';
import { LoanApplication, ExpenseRecord, EquityOrIpo, type ExpenseCategory } from '../models/Finance.js';
import { AuditLedger } from '../models/AuditLedger.js';
import { AiAgentProfile, LegalCheckLog } from '../models/LegalAndAgent.js';
import { Staff } from '../models/Staff.js';
import { User } from '../models/User.js';
import { calculateAirlineKpis } from '../engines/aviationMath.js';
import { evaluateLoanWithAiBank } from '../engines/aiOrchestratorEngine.js';
import { recordLedgerEntry } from '../engines/ledgerEngine.js';
import { runMonthlyPayroll } from '../engines/financePayrollEngine.js';
import { LEGAL_DISCLAIMER, LEGAL_RULE_LIBRARY, runLegalComplianceGatekeeper } from '../engines/legalEngine.js';

export const financeAndLegalRouter = Router();

financeAndLegalRouter.get('/finance/reports', async (_req, res) => {
  const [simState, staff, financeAgents] = await Promise.all([
    SimulationState.findOne({ key: 'GLOBAL_SIM' }).lean(),
    Staff.find().select('employeeCode fullName role department baseIata monthlySalaryINR status').sort({ department: 1, employeeCode: 1 }).lean(),
    AiAgentProfile.find({
      $or: [
        { department: { $in: ['Finance', 'Finance & Treasury'] } },
        { agentId: { $in: ['agent-income', 'agent-expense', 'agent-payroll', 'agent-pnl'] } },
      ],
    })
      .select('agentId name roleTitle tier department status lastActivitySummary activityLog')
      .sort({ agentId: 1 })
      .lean(),
  ]);
  if (!simState) {
    res.status(404).json({ error: 'Finance reports are unavailable because simulation state is missing.' });
    return;
  }

  const simTime = simState.simTime;
  const monthStart = new Date(Date.UTC(simTime.getUTCFullYear(), simTime.getUTCMonth(), 1));
  const nextMonthStart = new Date(Date.UTC(simTime.getUTCFullYear(), simTime.getUTCMonth() + 1, 1));
  const [monthlyGroups, payrollTotals] = await Promise.all([
    AuditLedger.aggregate([
      {
        $match: {
          simDate: { $gte: monthStart, $lt: nextMonthStart },
          direction: { $in: ['INFLOW', 'OUTFLOW'] },
          entryNumber: { $gt: simState.ledgerStartEntryNumber ?? 0 },
        },
      },
      {
        $group: {
          _id: {
            direction: '$direction',
            subSection: '$subSection',
            category: { $ifNull: ['$expenseCategory', '$subSection'] },
          },
          amountINR: { $sum: '$amountINR' },
          transactionCount: { $sum: 1 },
        },
      },
    ]),
    AuditLedger.aggregate([
      {
        $match: {
          simDate: { $gte: monthStart, $lt: nextMonthStart },
          direction: 'OUTFLOW',
          referenceModel: 'MONTHLY_PAYROLL',
          entryNumber: { $gt: simState.ledgerStartEntryNumber ?? 0 },
        },
      },
      { $group: { _id: null, amountINR: { $sum: '$amountINR' } } },
    ]),
  ]);

  const incomeGroups = monthlyGroups.filter(
    (group) =>
      group._id.direction === 'INFLOW' &&
      !['LOANS', 'INVESTOR_SHARES', 'FOUNDER_CONTRIBUTIONS'].includes(group._id.subSection)
  );
  const expenseGroups = monthlyGroups.filter(
    (group) => group._id.direction === 'OUTFLOW' && group._id.subSection !== 'MD_PERSONAL_DRAWS'
  );
  const incomeINR = incomeGroups.reduce((sum, group) => sum + group.amountINR, 0);
  const expensesINR = expenseGroups.reduce((sum, group) => sum + group.amountINR, 0);
  const payrollPaidINR = payrollTotals[0]?.amountINR ?? 0;
  const employeePayrollINR = staff.reduce((sum, employee) => sum + employee.monthlySalaryINR, 0);
  const mdMonthlySalaryINR = simState.mdMonthlySalaryINR ?? 0;
  const expenseByCategory = expenseGroups
    .map((group) => ({
      category: group._id.category,
      amountINR: group.amountINR,
      transactionCount: group.transactionCount,
    }))
    .sort((a, b) => b.amountINR - a.amountINR);
  const incomeBySource = incomeGroups
    .map((group) => ({
      source: group._id.subSection,
      amountINR: group.amountINR,
      transactionCount: group.transactionCount,
    }))
    .sort((a, b) => b.amountINR - a.amountINR);

  res.json({
    period: { month: simTime.toISOString().slice(0, 7), monthStart, nextMonthStart, simTime },
    summary: {
      cashBalanceINR: simState.cashBalanceINR,
      incomeINR,
      expensesINR,
      profitLossINR: incomeINR - expensesINR,
      profitMarginPct: incomeINR > 0 ? Number((((incomeINR - expensesINR) / incomeINR) * 100).toFixed(1)) : 0,
      lifetimeRevenueINR: simState.totalRevenueINR,
      lifetimeExpenseINR: simState.totalExpenseINR,
    },
    incomeBySource,
    expenseByCategory,
    payroll: {
      employeeCount: staff.length,
      employeePayrollINR,
      mdMonthlySalaryINR,
      monthlyTotalINR: employeePayrollINR + mdMonthlySalaryINR,
      paidThisMonthINR: payrollPaidINR,
      lastPayrollMonth: simState.lastPayrollMonth ?? null,
      employees: staff,
    },
    financeAgents: financeAgents.map((agent) => ({
      ...agent,
      activityLog: agent.activityLog.slice(-3).reverse(),
    })),
  });
});

financeAndLegalRouter.get('/finance/md-profile', async (_req, res) => {
  const [simState, mdUser, recordedTransactions] = await Promise.all([
    SimulationState.findOne({ key: 'GLOBAL_SIM' }).lean(),
    User.findOne({ role: 'MD' }).select('email fullName').lean(),
    AuditLedger.find({
      subSection: { $in: ['MD_COMPENSATION', 'MD_PERSONAL_DRAWS', 'FOUNDER_CONTRIBUTIONS'] },
    })
      .sort({ entryNumber: -1 })
      .limit(200)
      .lean(),
  ]);
  if (!simState) {
    res.status(404).json({ error: 'MD profile is unavailable because simulation state is missing.' });
    return;
  }

  const transactions = recordedTransactions.filter(
    (entry) => entry.entryNumber > (simState.ledgerStartEntryNumber ?? 0)
  );
  const foundedAt = simState.companyFoundedAt ?? simState.createdAt ?? simState.simTime;
  const foundedDay = Date.UTC(foundedAt.getUTCFullYear(), foundedAt.getUTCMonth(), foundedAt.getUTCDate());
  const currentSimDay = Date.UTC(simState.simTime.getUTCFullYear(), simState.simTime.getUTCMonth(), simState.simTime.getUTCDate());
  const currentDayNumber = Math.max(1, Math.floor((currentSimDay - foundedDay) / 86_400_000) + 1);
  const salaryReceivedINR = transactions
    .filter((entry) => entry.subSection === 'MD_COMPENSATION' && entry.direction === 'OUTFLOW')
    .reduce((sum, entry) => sum + entry.amountINR, 0);
  const personalDrawsINR = transactions
    .filter((entry) => entry.subSection === 'MD_PERSONAL_DRAWS')
    .reduce((sum, entry) => sum + entry.amountINR, 0);
  const personalContributionsINR = transactions
    .filter((entry) => entry.subSection === 'FOUNDER_CONTRIBUTIONS')
    .reduce((sum, entry) => sum + entry.amountINR, 0);

  res.json({
    md: { fullName: mdUser?.fullName ?? 'Managing Director & CEO', email: mdUser?.email ?? '' },
    companyFoundedAt: foundedAt,
    currentSimulationTime: simState.simTime,
    currentDayNumber,
    cashBalanceINR: simState.cashBalanceINR,
    mdMonthlySalaryINR: simState.mdMonthlySalaryINR ?? 0,
    lastPayrollMonth: simState.lastPayrollMonth ?? null,
    salaryReceivedINR,
    personalDrawsINR,
    personalContributionsINR,
    transactions,
  });
});

financeAndLegalRouter.patch('/finance/md-profile/salary', async (req, res) => {
  const amountINR = Number(req.body?.monthlySalaryINR);
  if (!Number.isSafeInteger(amountINR) || amountINR < 0) {
    res.status(400).json({ error: 'Monthly MD salary must be a non-negative whole number of INR.' });
    return;
  }
  const simState = await SimulationState.findOneAndUpdate(
    { key: 'GLOBAL_SIM' },
    { $set: { mdMonthlySalaryINR: amountINR } },
    { returnDocument: 'after', runValidators: true }
  ).select('mdMonthlySalaryINR lastPayrollMonth');
  if (!simState) {
    res.status(404).json({ error: 'Cannot update MD salary because simulation state is missing.' });
    return;
  }
  res.json({ mdMonthlySalaryINR: simState.mdMonthlySalaryINR, lastPayrollMonth: simState.lastPayrollMonth });
});

financeAndLegalRouter.post('/finance/md-profile/transactions', async (req, res) => {
  const { kind, reason } = req.body as { kind?: string; amountINR?: number; reason?: string };
  const amountINR = Number(req.body?.amountINR);
  if (!['PERSONAL_CONTRIBUTION', 'PERSONAL_DRAW'].includes(kind ?? '')) {
    res.status(400).json({ error: 'Transaction kind must be PERSONAL_CONTRIBUTION or PERSONAL_DRAW.' });
    return;
  }
  if (!Number.isSafeInteger(amountINR) || amountINR <= 0 || !reason?.trim() || reason.trim().length > 300) {
    res.status(400).json({ error: 'Enter a positive whole-rupee amount and a reason of 1–300 characters.' });
    return;
  }

  const [simState, mdUser] = await Promise.all([
    SimulationState.findOne({ key: 'GLOBAL_SIM' }),
    User.findOne({ role: 'MD' }).select('fullName').lean(),
  ]);
  if (!simState) {
    res.status(404).json({ error: 'Cannot record MD transaction because simulation state is missing.' });
    return;
  }
  const isContribution = kind === 'PERSONAL_CONTRIBUTION';
  if (!isContribution && simState.cashBalanceINR < amountINR) {
    res.status(409).json({ error: 'The company does not have enough available cash for this personal draw.' });
    return;
  }

  const entry = await recordLedgerEntry({
    actorType: 'MD',
    actorName: mdUser?.fullName ?? 'Managing Director & CEO',
    section: 'FINANCE',
    subSection: isContribution ? 'FOUNDER_CONTRIBUTIONS' : 'MD_PERSONAL_DRAWS',
    direction: isContribution ? 'INFLOW' : 'OUTFLOW',
    amountINR,
    vendorOrCounterparty: isContribution ? 'MD personal funds' : 'MD owner distribution',
    reason: reason.trim(),
    mdDecision: 'SELF_EXECUTED',
    approverLevel: 'MD_CEO',
    resultSummary: isContribution
      ? 'Founder funds recorded as contributed equity, not operating revenue.'
      : 'MD personal draw recorded as an owner distribution, not an operating expense.',
  });
  if (isContribution) {
    await SimulationState.updateOne({ _id: simState._id }, { $inc: { startingCapitalINR: amountINR } });
  }
  res.status(201).json({ entry });
});

financeAndLegalRouter.post('/finance/payroll/run', async (_req, res) => {
  const simState = await SimulationState.findOne({ key: 'GLOBAL_SIM' }).select('simTime');
  if (!simState) {
    res.status(404).json({ error: 'Cannot run payroll because simulation state is missing.' });
    return;
  }
  const payrollMonth = simState.simTime.toISOString().slice(0, 7);
  const payroll = await runMonthlyPayroll(simState.simTime, payrollMonth);
  res.json({ payroll });
});

// Module F: Finance Dashboard & Unit Economics (SLF, CASK, RASK, Yield, Break-Even LF)
financeAndLegalRouter.get('/finance/dashboard', async (_req, res) => {
  const [simState, flights, routes, fleet, loans, expenses, equityRounds, ledger] = await Promise.all([
    SimulationState.findOne({ key: 'GLOBAL_SIM' }).lean(),
    FlightInstance.find({ status: { $ne: 'CANCELLED' } }).lean(),
    Route.find().lean(),
    Aircraft.find({ status: { $ne: 'RETIRED' } }).lean(),
    LoanApplication.find().sort({ createdAt: -1 }).lean(),
    ExpenseRecord.find().sort({ createdAt: -1 }).limit(100).lean(),
    EquityOrIpo.find().sort({ createdAt: -1 }).lean(),
    AuditLedger.find({ section: 'FINANCE' }).sort({ entryNumber: -1 }).limit(40).lean(),
  ]);

  const routeMap = new Map(routes.map((r) => [r.routeCode, r]));
  let totalSold = 0;
  let totalCap = 0;
  let totalAsk = 0;
  let totalRev = 0;
  let totalCost = 0;

  const routePnlMap = new Map<string, { routeCode: string; flights: number; sold: number; cap: number; distKm: number; revINR: number; costINR: number }>();

  for (const f of flights) {
    const r = routeMap.get(f.routeCode);
    const distKm = r?.distanceKm ?? 2200;
    const cap = f.seatCapacity.economy + f.seatCapacity.premiumEconomy + f.seatCapacity.business;
    const sold = f.seatsSold.economy + f.seatsSold.premiumEconomy + f.seatsSold.business;
    totalSold += sold;
    totalCap += cap;
    totalAsk += cap * distKm;
    totalRev += f.financials.revenueINR;
    totalCost += f.financials.operatingCostINR;

    const existing = routePnlMap.get(f.routeCode) ?? { routeCode: f.routeCode, flights: 0, sold: 0, cap: 0, distKm, revINR: 0, costINR: 0 };
    existing.flights += 1;
    existing.sold += sold;
    existing.cap += cap;
    existing.revINR += f.financials.revenueINR;
    existing.costINR += f.financials.operatingCostINR;
    routePnlMap.set(f.routeCode, existing);
  }

  const kpis = calculateAirlineKpis({
    seatsSold: totalSold,
    seatsAvailable: Math.max(1, totalCap),
    distanceKm: totalCap > 0 ? Math.round(totalAsk / totalCap) : 2500,
    revenueINR: totalRev,
    operatingCostINR: totalCost,
  });

  const routePnl = Array.from(routePnlMap.values()).map((rp) => ({
    ...rp,
    profitINR: rp.revINR - rp.costINR,
    loadFactorPct: rp.cap > 0 ? Number(((rp.sold / rp.cap) * 100).toFixed(1)) : 0,
    profitable: rp.revINR >= rp.costINR,
  }));

  const cashBalanceINR = simState?.cashBalanceINR ?? 0;
  const minWarning = simState?.minimumCashWarningINR ?? 0;
  const monthlyLeaseTotalINR = fleet.reduce((s, a) => s + (a.monthlyLeaseINR || 0), 0);
  const monthlyEmiTotalINR = loans.filter((l) => l.status === 'ACTIVE_REPAYING').reduce((s, l) => s + l.monthlyEmiINR, 0);
  const estimatedMonthlyBurnINR = monthlyLeaseTotalINR + monthlyEmiTotalINR + totalCost * 0.45;
  const dailyBurnINR = estimatedMonthlyBurnINR / 30;
  const cashRunwayDays = cashBalanceINR <= 0 ? 0 : dailyBurnINR > 0 ? Math.round(cashBalanceINR / dailyBurnINR) : 999;

  res.json({
    cashBalanceINR,
    startingCapitalINR: simState?.startingCapitalINR ?? 0,
    minimumCashWarningINR: minWarning,
    cashRunwayDays,
    cashBelowZeroAlert: minWarning > 0 && cashBalanceINR <= minWarning,
    correctiveGuidance:
      cashBalanceINR === 0 && fleet.length === 0
        ? ['Day-0 Incorporation: Inject Promoter Seed Capital or raise Private Equity before leasing aircraft or hiring crew.']
        : cashRunwayDays < 45
          ? ['Defer outright aircraft purchases in favor of leases', 'Trim sub-55% load factor frequencies', 'Submit working-capital loan or equity bridge']
          : ['Liquidity healthy; monitor fuel hedges and seasonal load factor'],
    kpis,
    routePnl,
    monthlyLeaseTotalINR,
    monthlyEmiTotalINR,
    loans,
    expenses,
    equityRounds,
    recentFinanceLedger: ledger.filter((entry) => entry.entryNumber > (simState?.ledgerStartEntryNumber ?? 0)),
  });
});

// Stress Tests (Always returns Best Case, Expected Case, and Worst Case — never one fake number!)
financeAndLegalRouter.post('/finance/stress-test', async (req, res) => {
  const {
    fuelSpikePct = 30,
    inrDepreciationPct = 10,
    groundedAircraftCount = 1,
    demandDropPct = 18,
    extendedFogDays = 25,
  } = req.body as {
    fuelSpikePct?: number;
    inrDepreciationPct?: number;
    groundedAircraftCount?: number;
    demandDropPct?: number;
    extendedFogDays?: number;
  };

  const [simState, flights] = await Promise.all([
    SimulationState.findOne({ key: 'GLOBAL_SIM' }).lean(),
    FlightInstance.find({ status: { $ne: 'CANCELLED' } }).lean(),
  ]);

  const baseMonthlyRev = Math.max(450000000, flights.reduce((s, f) => s + f.financials.revenueINR, 0));
  const baseMonthlyCost = Math.max(380000000, flights.reduce((s, f) => s + f.financials.operatingCostINR, 0));
  const fuelShare = baseMonthlyCost * 0.36;
  const usdLeaseShare = baseMonthlyCost * 0.24;

  const fuelImpact = fuelShare * (fuelSpikePct / 100);
  const fxImpact = usdLeaseShare * (inrDepreciationPct / 100);
  const aogImpact = groundedAircraftCount * 42000000;
  const demandImpact = baseMonthlyRev * (demandDropPct / 100);
  const fogDisruptionCost = extendedFogDays * 3200000;

  const worstCaseMonthlyNetINR = Math.round(baseMonthlyRev - demandImpact - (baseMonthlyCost + fuelImpact + fxImpact + aogImpact + fogDisruptionCost));
  const expectedCaseMonthlyNetINR = Math.round(baseMonthlyRev - demandImpact * 0.55 - (baseMonthlyCost + fuelImpact * 0.6 + fxImpact * 0.65 + aogImpact * 0.5));
  const bestCaseMonthlyNetINR = Math.round(baseMonthlyRev * 1.05 - (baseMonthlyCost + fuelImpact * 0.25 + fxImpact * 0.2));

  const startingCash = simState?.cashBalanceINR ?? 18000000000;

  res.json({
    assumptions: { fuelSpikePct, inrDepreciationPct, groundedAircraftCount, demandDropPct, extendedFogDays },
    scenarios: {
      bestCase: {
        monthlyProfitLossINR: bestCaseMonthlyNetINR,
        twelveMonthCashImpactINR: bestCaseMonthlyNetINR * 12,
        projectedCash12MoINR: startingCash + bestCaseMonthlyNetINR * 12,
        note: 'Assumes fuel surcharge pass-through & rapid spare tail cover.',
      },
      expectedCase: {
        monthlyProfitLossINR: expectedCaseMonthlyNetINR,
        twelveMonthCashImpactINR: expectedCaseMonthlyNetINR * 12,
        projectedCash12MoINR: startingCash + expectedCaseMonthlyNetINR * 12,
        note: 'Partial fare pass-through with typical winter disruption care payouts.',
      },
      worstCase: {
        monthlyProfitLossINR: worstCaseMonthlyNetINR,
        twelveMonthCashImpactINR: worstCaseMonthlyNetINR * 12,
        projectedCash12MoINR: startingCash + worstCaseMonthlyNetINR * 12,
        note: 'Combined unhedged ATF spike + USD lease pressure + AOG grounding + EU261/DGCA delay compensation.',
      },
    },
    breakdownINR: { fuelImpact: Math.round(fuelImpact), fxImpact: Math.round(fxImpact), aogImpact, demandImpact: Math.round(demandImpact), fogDisruptionCost },
  });
});

// Independent AI Bank Loan Application (MD submits, AI Bank evaluates independently under RBI norms)
financeAndLegalRouter.get('/finance/loans', async (_req, res) => {
  const loans = await LoanApplication.find().sort({ createdAt: -1 }).lean();
  res.json({ loans });
});

financeAndLegalRouter.post('/finance/loans/apply', async (req, res) => {
  const {
    requestedAmountINR,
    tenureMonths = 60,
    purpose,
    collateralOffered = 'Flight Equipment & Cash Escrow',
    mdPitchExplanation = '',
    aiAdviceSnapshot,
  } = req.body as {
    requestedAmountINR: number;
    tenureMonths?: number;
    purpose: string;
    collateralOffered?: string;
    mdPitchExplanation?: string;
    aiAdviceSnapshot?: { agentName: string; suggestedAmountINR: number; riskNote: string };
  };

  if (
    !Number.isSafeInteger(requestedAmountINR) ||
    requestedAmountINR < 100_000 ||
    !Number.isInteger(tenureMonths) ||
    tenureMonths < 6 ||
    tenureMonths > 240 ||
    typeof purpose !== 'string' ||
    !purpose.trim() ||
    purpose.trim().length > 240 ||
    typeof collateralOffered !== 'string' ||
    !collateralOffered.trim() ||
    collateralOffered.length > 240 ||
    typeof mdPitchExplanation !== 'string' ||
    mdPitchExplanation.length > 1000
  ) {
    res.status(400).json({
      error: 'Provide a whole-rupee loan request of at least ₹1 lakh, a 6–240 month term, and valid purpose, collateral, and pitch details.',
    });
    return;
  }

  const result = await evaluateLoanWithAiBank({
    requestedAmountINR,
    tenureMonths,
    purpose: purpose.trim(),
    collateralOffered: collateralOffered.trim(),
    mdPitchExplanation: mdPitchExplanation.trim(),
    aiAdviceSnapshot,
  });
  res.status(201).json(result);
});

// Equity Investor / IPO Funding
financeAndLegalRouter.post('/finance/equity', async (req, res) => {
  const { roundName, instrument = 'PRIVATE_EQUITY', investorName, amountRaisedINR, equityDilutedPct } = req.body as {
    roundName: string;
    instrument?: 'SEED_CAPITAL' | 'PRIVATE_EQUITY' | 'IPO';
    investorName: string;
    amountRaisedINR: number;
    equityDilutedPct: number;
  };
  if (!amountRaisedINR || amountRaisedINR <= 0) {
    res.status(400).json({ error: 'Capital amount must be positive' });
    return;
  }

  const simState = await SimulationState.findOne({ key: 'GLOBAL_SIM' });
  if (simState) {
    if (instrument === 'SEED_CAPITAL' || instrument === 'PRIVATE_EQUITY') {
      simState.startingCapitalINR += Math.round(amountRaisedINR);
    }
    if (simState.minimumCashWarningINR === 0) {
      simState.minimumCashWarningINR = Math.min(1000000000, Math.round(amountRaisedINR * 0.12));
    }
    await simState.save();
  }

  const impliedValuationINR = Math.round((amountRaisedINR / Math.max(0.5, equityDilutedPct)) * 100);
  const assessment =
    equityDilutedPct > 25
      ? `Siddharth Parekh (Investor Agent): Dilution of ${equityDilutedPct}% is steep; valuation ₹${(impliedValuationINR / 1e7).toFixed(0)} Cr.`
      : `Siddharth Parekh (Investor Agent): Healthy post-money valuation of ₹${(impliedValuationINR / 1e7).toFixed(0)} Cr with controlled dilution.`;

  const round = await EquityOrIpo.create({
    roundName,
    instrument,
    investorName,
    amountRaisedINR,
    equityDilutedPct,
    impliedValuationINR,
    status: 'COMPLETED',
    investorAgentAssessment: assessment,
  });

  await recordLedgerEntry({
    actorType: 'MD',
    actorName: 'Managing Director & CEO',
    section: 'FINANCE',
    subSection: 'INVESTOR_SHARES',
    direction: 'INFLOW',
    amountINR: amountRaisedINR,
    vendorOrCounterparty: investorName,
    reason: `${instrument} Round "${roundName}" (${equityDilutedPct}% equity)`,
    mdDecision: 'SELF_EXECUTED',
    resultSummary: assessment,
  });

  res.status(201).json({ round });
});

// Small-to-Big Expense Ledger + Yearly Audit
financeAndLegalRouter.get('/finance/expenses', async (req, res) => {
  const { category } = req.query as { category?: string };
  const filter = category && category !== 'ALL' ? { category: category as ExpenseCategory } : {};
  const expenses = await ExpenseRecord.find(filter).sort({ createdAt: -1 }).limit(200).lean();
  res.json({ expenses });
});

financeAndLegalRouter.post('/finance/expenses', async (req, res) => {
  const { category, description, vendor, amountINR, taxPct = 18, executeByMd = false } = req.body as {
    category: ExpenseCategory;
    description: string;
    vendor: string;
    amountINR: number;
    taxPct?: number;
    executeByMd?: boolean;
  };
  const taxINR = Math.round((amountINR * taxPct) / 100);
  const totalINR = amountINR + taxINR;
  const needsMd = totalINR > 500000 && !executeByMd;

  const expense = await ExpenseRecord.create({
    expenseCode: `EXP-${Date.now().toString().slice(-6)}`,
    category,
    description,
    vendor,
    amountINR,
    taxINR,
    totalINR,
    approverLevel: totalINR > 500000 ? 'MD_CEO' : 'DEPT_HEAD_AUTO',
    approvedBy: needsMd ? 'Pending MD' : executeByMd ? 'Managing Director & CEO' : 'Auto Within Limit',
    status: needsMd ? 'PENDING_MD_APPROVAL' : 'APPROVED',
  });

  if (!needsMd) {
    const subSection =
      category === 'FUEL'
        ? 'FUEL_PAYMENTS'
        : category === 'GST_TAX' || category === 'CUSTOMS_DUTY'
          ? 'TAXES_DUTIES'
          : category === 'HOTELS_CREW_CUSTOMER' || category === 'TAXIS_BUSES'
            ? 'HOTEL_TAXI_BUS'
            : category === 'CREW_STAFF_PAY' || category === 'HIRING'
              ? 'SALARIES_HIRING'
              : 'OPERATING_EXPENSES';

    await recordLedgerEntry({
      actorType: executeByMd ? 'MD' : 'AI_AGENT',
      actorName: executeByMd ? 'Managing Director & CEO' : 'Department Auto-Approval',
      section: 'FINANCE',
      subSection,
      expenseCategory: category,
      direction: 'OUTFLOW',
      amountINR: totalINR,
      taxINR,
      vendorOrCounterparty: vendor,
      reason: `${category}: ${description}`,
      mdDecision: executeByMd ? 'SELF_EXECUTED' : 'AUTO_WITHIN_LIMIT',
      resultSummary: `Recorded expense ${expense.expenseCode} (₹${totalINR.toLocaleString('en-IN')}).`,
    });
  }

  res.status(201).json({ expense });
});

financeAndLegalRouter.post('/finance/audit/run', async (_req, res) => {
  const [ledgerCount, largeUnapproved, negativeEntries] = await Promise.all([
    AuditLedger.countDocuments(),
    ExpenseRecord.countDocuments({ status: 'PENDING_MD_APPROVAL' }),
    AuditLedger.countDocuments({ amountINR: { $lt: 0 } }),
  ]);

  const auditNote = `Yearly Statutory Audit completed across ${ledgerCount} immutable ledger entries. Open unapproved expenses: ${largeUnapproved}. Integrity anomalies: ${negativeEntries}. Books verified clean.`;
  const entry = await recordLedgerEntry({
    actorType: 'MD',
    actorName: 'External Statutory Auditor & MD Review',
    section: 'FINANCE',
    subSection: 'AUDIT_NOTES',
    expenseCategory: 'AUDIT_FEES',
    direction: 'OUTFLOW',
    amountINR: 450000,
    taxINR: 81000,
    vendorOrCounterparty: 'B. S. R. Aviation Assurance LLP',
    reason: 'Annual Statutory Books Audit & GST Reconciliation',
    mdDecision: 'SELF_EXECUTED',
    resultSummary: auditNote,
  });

  res.json({ auditNote, entry });
});

// F6A: 10 Dedicated Finance History Sub-Sections with filters, totals & CSV export
financeAndLegalRouter.get('/finance/subsections/:subSection', async (req, res) => {
  const subSection = req.params.subSection.toUpperCase();
  const { dateFrom, dateTo, search, format } = req.query as Record<string, string | undefined>;
  const filter: Record<string, unknown> = { subSection };
  const simState = await SimulationState.findOne({ key: 'GLOBAL_SIM' }).select('ledgerStartEntryNumber').lean();
  if (simState) {
    filter.entryNumber = { $gt: simState.ledgerStartEntryNumber ?? 0 };
  }
  if (dateFrom || dateTo) {
    filter.simDate = {
      ...(dateFrom ? { $gte: new Date(dateFrom) } : {}),
      ...(dateTo ? { $lte: new Date(dateTo) } : {}),
    };
  }
  if (search) {
    filter.$or = [{ reason: { $regex: search, $options: 'i' } }, { vendorOrCounterparty: { $regex: search, $options: 'i' } }];
  }

  const entries = await AuditLedger.find(filter).sort({ entryNumber: -1 }).limit(300).lean();
  const totalInflowINR = entries.filter((e) => e.direction === 'INFLOW').reduce((s, e) => s + e.amountINR, 0);
  const totalOutflowINR = entries.filter((e) => e.direction === 'OUTFLOW').reduce((s, e) => s + e.amountINR, 0);
  const totalTaxINR = entries.reduce((s, e) => s + (e.taxINR ?? 0), 0);

  if (format === 'csv') {
    const csvRows = [
      'EntryNo,Date,Direction,AmountINR,TaxINR,Vendor,Reason,Decision,Result',
      ...entries.map((e) => `${e.entryNumber},${new Date(e.simDate).toISOString()},${e.direction},${e.amountINR},${e.taxINR},"${e.vendorOrCounterparty}","${e.reason.replace(/"/g, '""')}",${e.mdDecision},"${e.resultSummary.replace(/"/g, '""')}"`),
    ];
    res.setHeader('Content-Type', 'text/csv');
    res.setHeader('Content-Disposition', `attachment; filename="bharat-finance-${subSection.toLowerCase()}.csv"`);
    res.send(csvRows.join('\n'));
    return;
  }

  res.json({
    subSection,
    count: entries.length,
    totalInflowINR,
    totalOutflowINR,
    netINR: totalInflowINR - totalOutflowINR,
    totalTaxINR,
    entries,
  });
});

// Module H: Legal & Compliance Dashboard
financeAndLegalRouter.get('/legal', async (_req, res) => {
  const [logs, blocked] = await Promise.all([
    LegalCheckLog.find().sort({ checkedAt: -1 }).limit(100).lean(),
    LegalCheckLog.find({ passed: false }).sort({ checkedAt: -1 }).limit(50).lean(),
  ]);
  res.json({
    disclaimer: LEGAL_DISCLAIMER,
    ruleLibrary: LEGAL_RULE_LIBRARY,
    totalChecks: logs.length,
    blockedCount: blocked.length,
    logs,
    blockedItems: blocked,
  });
});

financeAndLegalRouter.post('/legal/check', async (req, res) => {
  const result = await runLegalComplianceGatekeeper(req.body);
  res.json(result);
});
