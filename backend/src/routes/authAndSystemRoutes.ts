import { Router } from 'express';
import bcrypt from 'bcryptjs';
import { User } from '../models/User.js';
import { Staff } from '../models/Staff.js';
import { Route } from '../models/Route.js';
import { SimulationState, type SimSpeedMode } from '../models/SimulationState.js';
import { Aircraft } from '../models/Aircraft.js';
import { FlightInstance } from '../models/FlightInstance.js';
import { AuditLedger } from '../models/AuditLedger.js';
import { DecisionInboxItem } from '../models/LegalAndAgent.js';
import { Booking } from '../models/Booking.js';
import { signAuthToken, requireAuth } from '../middleware/auth.js';
import { advanceSimulationStep, catchUpSimulationIfNeeded } from '../engines/simClockEngine.js';
import { env } from '../config/env.js';
import { recordLedgerEntry } from '../engines/ledgerEngine.js';
import { seedDatabaseIfEmpty, type SimulationSeedMode } from '../seeds/seedDatabase.js';
import { sseBus } from '../utils/sseBus.js';
import { runAutonomousCompanyCycle } from '../engines/autonomousCompanyEngine.js';

export const authAndSystemRouter = Router();

// MD Command Center Login (or password-verified local login)
authAndSystemRouter.post('/auth/md/login', async (req, res) => {
  const { email, password } = req.body as { email?: string; password?: string };
  if (typeof email !== 'string' || !email.trim() || typeof password !== 'string' || !password) {
    res.status(400).json({ error: 'Email and password are required.' });
    return;
  }
  const user = await User.findOne({ email: email.trim().toLowerCase(), role: 'MD' });
  if (!user) {
    res.status(401).json({ error: 'MD account not found' });
    return;
  }
  const ok = await bcrypt.compare(password, user.passwordHash);
  if (!ok) {
    res.status(401).json({ error: 'Invalid credentials' });
    return;
  }
  const token = signAuthToken({
    userId: String(user._id),
    email: user.email,
    fullName: user.fullName,
    role: user.role,
  });
  res.json({
    token,
    user: { id: String(user._id), email: user.email, fullName: user.fullName, role: user.role },
  });
});

// MD Home Screen Overview (Glance KPIs + Live Alerts + Formula Breakdowns)
authAndSystemRouter.get('/sim/overview', async (_req, res) => {
  const [simState, fleet, staffCount, activeRoutesCount, flights, pendingInbox, recentLedger, recentWebBookings] = await Promise.all([
    SimulationState.findOne({ key: 'GLOBAL_SIM' }).lean(),
    Aircraft.find({ status: { $ne: 'RETIRED' } }).lean(),
    Staff.countDocuments({ status: { $ne: 'SICK_LEAVE' } }),
    Route.countDocuments({ isActive: true }),
    FlightInstance.find().sort({ scheduledDeparture: 1 }).limit(80).lean(),
    DecisionInboxItem.find({ status: 'PENDING' }).sort({ urgency: 1, createdAt: -1 }).lean(),
    AuditLedger.find().sort({ entryNumber: -1 }).limit(12).lean(),
    Booking.find({ source: { $in: ['CUSTOMER_WEB', 'CORPORATE_PORTAL'] } }).sort({ createdAt: -1 }).limit(10).lean(),
  ]);

  const simTime = simState?.simTime ?? new Date();
  const scheduleHorizon = new Date(simTime.getTime() + 7 * 24 * 60 * 60 * 1000);
  const totalScheduledFlights = await FlightInstance.countDocuments({
    status: 'SCHEDULED',
    scheduledDeparture: { $gte: simTime, $lte: scheduleHorizon },
  });

  const inAirFlights = flights.filter((f) => f.status === 'IN_AIR');
  const delayedOrDiverted = flights.filter((f) => f.status === 'DELAYED' || f.status === 'DIVERTED');
  const completedOrActive = flights.filter((f) => f.status !== 'CANCELLED');

  let totalCap = 0;
  let totalSold = 0;
  for (const f of completedOrActive) {
    totalCap += f.seatCapacity.economy + f.seatCapacity.premiumEconomy + f.seatCapacity.business;
    totalSold += f.seatsSold.economy + f.seatsSold.premiumEconomy + f.seatsSold.business;
  }

  const loadFactorPct = totalCap > 0 ? Number(((totalSold / totalCap) * 100).toFixed(1)) : 0;
  const onTimePct =
    completedOrActive.length > 0
      ? Number((((completedOrActive.length - delayedOrDiverted.length) / completedOrActive.length) * 100).toFixed(1))
      : 100;

  const monthlyProfitINR = (simState?.totalRevenueINR ?? 0) - (simState?.totalExpenseINR ?? 0);
  const cashBalanceINR = simState?.cashBalanceINR ?? 0;
  const minWarning = simState?.minimumCashWarningINR ?? 0;

  res.json({
    simState,
    kpis: {
      cashBalanceINR,
      cashRunwayLow: minWarning > 0 && cashBalanceINR < minWarning,
      flightsInAirCount: inAirFlights.length,
      totalScheduledFlights,
      fleetCount: fleet.length,
      staffCount,
      activeRoutesCount,
      isStartupMode: fleet.length === 0 && staffCount === 0 && cashBalanceINR === 0,
      groundedCount: fleet.filter((a) => a.status === 'GROUNDED_FAULT' || a.status === 'MAINTENANCE').length,
      loadFactorPct,
      onTimePct,
      monthlyProfitINR,
      totalRevenueINR: simState?.totalRevenueINR ?? 0,
      totalExpenseINR: simState?.totalExpenseINR ?? 0,
      pendingInboxCount: pendingInbox.length,
    },
    formulas: {
      loadFactor: `${totalSold.toLocaleString('en-IN')} seats sold ÷ ${Math.max(1, totalCap).toLocaleString('en-IN')} available seats × 100 = ${loadFactorPct}%`,
      onTime: `(${completedOrActive.length} active flights − ${delayedOrDiverted.length} delayed/diverted) ÷ ${Math.max(1, completedOrActive.length)} × 100 = ${onTimePct}%`,
      monthlyProfit: `₹${((simState?.totalRevenueINR ?? 0) / 1e7).toFixed(2)} Cr revenue − ₹${((simState?.totalExpenseINR ?? 0) / 1e7).toFixed(2)} Cr expense = ₹${(monthlyProfitINR / 1e7).toFixed(2)} Cr`,
    },
    pendingInboxPreview: pendingInbox.slice(0, 6),
    recentLedger,
    recentWebBookings,
  });
});

// Reset Simulation World (SCRATCH = ₹0 / 0 planes / 0 staff, or BENCHMARK = Mid-Level Airline)
authAndSystemRouter.post('/sim/reset', async (req, res) => {
  const { mode = 'SCRATCH' } = req.body as { mode?: SimulationSeedMode };
  const normalized: SimulationSeedMode = mode === 'BENCHMARK' ? 'BENCHMARK' : 'SCRATCH';
  const result = await seedDatabaseIfEmpty(true, normalized);
  const simState = await SimulationState.findOne({ key: 'GLOBAL_SIM' }).lean();
  sseBus.emit('sim.tick', {
    simTime: simState?.simTime,
    speedMode: simState?.speedMode,
    tickCount: simState?.tickCount,
    cashBalanceINR: simState?.cashBalanceINR ?? 0,
  });
  res.json({ ok: true, mode: normalized, result, simState });
});

// Time Control (Pause / Realtime / Hour / Day / Week / Month / Manual Fast Forward)
authAndSystemRouter.post('/sim/control', async (req, res) => {
  const { speedMode, advanceMinutes } = req.body as {
    speedMode?: SimSpeedMode;
    advanceMinutes?: number;
  };
  const simState = await SimulationState.findOne({ key: 'GLOBAL_SIM' });
  if (!simState) {
    res.status(404).json({ error: 'Simulation not initialized' });
    return;
  }

  if (speedMode) {
    simState.speedMode = speedMode;
    await simState.save();
  }

  let updated = simState;
  if (advanceMinutes && advanceMinutes > 0) {
    const step = await advanceSimulationStep(advanceMinutes);
    if (step) updated = step;
  }

  sseBus.emit('sim.tick', {
    simTime: updated.simTime,
    speedMode: updated.speedMode,
    tickCount: updated.tickCount,
    cashBalanceINR: updated.cashBalanceINR,
  });

  res.json({ simState: updated });
});

authAndSystemRouter.get('/sim/settings', async (_req, res) => {
  const simState = await SimulationState.findOne({ key: 'GLOBAL_SIM' }).lean();
  res.json({
    agentSpendingLimits: simState?.agentSpendingLimits,
    minimumCashWarningINR: simState?.minimumCashWarningINR,
    aiEngineMode: simState?.aiEngineMode,
    autopilotEnabled: simState?.autopilotEnabled ?? true,
    tutorialCompleted: simState?.tutorialCompleted,
  });
});

authAndSystemRouter.patch('/sim/settings', async (req, res) => {
  const simState = await SimulationState.findOne({ key: 'GLOBAL_SIM' });
  if (!simState) {
    res.status(404).json({ error: 'Simulation not found' });
    return;
  }
  const { agentSpendingLimits, minimumCashWarningINR, tutorialCompleted, aiEngineMode, autopilotEnabled } = req.body;
  if (agentSpendingLimits) simState.agentSpendingLimits = { ...simState.agentSpendingLimits, ...agentSpendingLimits };
  if (typeof minimumCashWarningINR === 'number') simState.minimumCashWarningINR = minimumCashWarningINR;
  if (typeof tutorialCompleted === 'boolean') simState.tutorialCompleted = tutorialCompleted;
  if (typeof autopilotEnabled === 'boolean') simState.autopilotEnabled = autopilotEnabled;
  if (aiEngineMode) simState.aiEngineMode = aiEngineMode;
  await simState.save();
  res.json({ simState });
});

authAndSystemRouter.post('/sim/autopilot/run', async (_req, res) => {
  const simState = await SimulationState.findOne({ key: 'GLOBAL_SIM' }).select('simTime autopilotEnabled');
  if (!simState) {
    res.status(404).json({ error: 'Simulation not initialized' });
    return;
  }
  const result = await runAutonomousCompanyCycle(simState.simTime);
  res.json(result);
});

// Research Scenario Snapshots (5-10 year research comparison)
authAndSystemRouter.get('/sim/snapshots', async (_req, res) => {
  const simState = await SimulationState.findOne({ key: 'GLOBAL_SIM' }).lean();
  res.json({ snapshots: simState?.snapshots ?? [] });
});

authAndSystemRouter.post('/sim/snapshots', async (req, res) => {
  const { name, notes } = req.body as { name: string; notes?: string };
  const [simState, fleet, flights] = await Promise.all([
    SimulationState.findOne({ key: 'GLOBAL_SIM' }),
    Aircraft.countDocuments({ status: { $ne: 'RETIRED' } }),
    FlightInstance.find({ status: { $ne: 'CANCELLED' } }).lean(),
  ]);
  if (!simState) {
    res.status(404).json({ error: 'Simulation not found' });
    return;
  }
  const totalCap = flights.reduce((s, f) => s + f.seatCapacity.economy + f.seatCapacity.premiumEconomy + f.seatCapacity.business, 0);
  const totalSold = flights.reduce((s, f) => s + f.seatsSold.economy + f.seatsSold.premiumEconomy + f.seatsSold.business, 0);
  const delayed = flights.filter((f) => f.status === 'DELAYED' || f.status === 'DIVERTED').length;

  simState.snapshots.push({
    name: name || `Research Snapshot #${simState.snapshots.length + 1}`,
    notes: notes ?? '',
    simTime: simState.simTime,
    cashBalanceINR: simState.cashBalanceINR,
    fleetCount: fleet,
    activeHubs: simState.activeHubs,
    monthlyProfitINR: simState.totalRevenueINR - simState.totalExpenseINR,
    loadFactorPct: totalCap > 0 ? Number(((totalSold / totalCap) * 100).toFixed(1)) : 0,
    onTimePct: flights.length > 0 ? Number((((flights.length - delayed) / flights.length) * 100).toFixed(1)) : 100,
    createdAt: new Date(),
  });
  await simState.save();
  res.status(201).json({ snapshots: simState.snapshots });
});

// Permanent Immutable Activity History & Accounts Ledger
authAndSystemRouter.get('/sim/ledger', async (req, res) => {
  const { section, subSection, search, format } = req.query as Record<string, string | undefined>;
  const filter: Record<string, unknown> = {};
  if (section && section !== 'ALL') filter.section = section;
  if (subSection && subSection !== 'ALL') filter.subSection = subSection;
  if (search) {
    filter.$or = [
      { reason: { $regex: search, $options: 'i' } },
      { vendorOrCounterparty: { $regex: search, $options: 'i' } },
      { resultSummary: { $regex: search, $options: 'i' } },
    ];
  }

  const entries = await AuditLedger.find(filter).sort({ entryNumber: -1 }).limit(300).lean();

  if (format === 'csv') {
    const header = 'EntryNo,SimDate,Actor,Section,SubSection,Direction,AmountINR,TaxINR,Vendor,MDDecision,Reason,Result';
    const rows = entries.map((e) =>
      [
        e.entryNumber,
        new Date(e.simDate).toISOString(),
        `"${e.actorName}"`,
        e.section,
        e.subSection,
        e.direction,
        e.amountINR,
        e.taxINR,
        `"${e.vendorOrCounterparty}"`,
        e.mdDecision,
        `"${(e.reason ?? '').replace(/"/g, '""')}"`,
        `"${(e.resultSummary ?? '').replace(/"/g, '""')}"`,
      ].join(',')
    );
    res.setHeader('Content-Type', 'text/csv');
    res.setHeader('Content-Disposition', 'attachment; filename="bharat-airlines-ledger.csv"');
    res.send([header, ...rows].join('\n'));
    return;
  }

  res.json({ entries });
});

authAndSystemRouter.post('/sim/ledger/correct', async (req, res) => {
  const { correctionOfId, direction, amountINR, reason } = req.body as {
    correctionOfId: string;
    direction: 'INFLOW' | 'OUTFLOW' | 'INFO';
    amountINR: number;
    reason: string;
  };
  const original = await AuditLedger.findById(correctionOfId);
  if (!original) {
    res.status(404).json({ error: 'Original ledger entry not found' });
    return;
  }
  const entry = await recordLedgerEntry({
    actorType: 'MD',
    actorName: 'Managing Director & CEO',
    section: original.section,
    subSection: original.subSection,
    direction,
    amountINR,
    vendorOrCounterparty: original.vendorOrCounterparty,
    reason: `Audit Correction referencing Entry #${original.entryNumber}: ${reason}`,
    mdDecision: 'SELF_EXECUTED',
    resultSummary: `Appended accounting correction entry (original #${original.entryNumber} remains immutable).`,
    correctionOfId: String(original._id),
  });
  res.status(201).json({ entry });
});

// MD Live SSE Stream
authAndSystemRouter.get('/sim/stream', (req, res) => {
  const clientId = `md-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
  sseBus.addClient(clientId, 'md', res);
});

// 24/7 Serverless Cron Heartbeat (called by Vercel Cron or free 5-min GitHub Actions scheduler)
const handleCronTick = async (req: import('express').Request, res: import('express').Response) => {
  if (env.cronSecret) {
    const authHeader = req.headers.authorization;
    if (authHeader !== `Bearer ${env.cronSecret}`) {
      res.status(401).json({ error: 'Unauthorized cron token' });
      return;
    }
  }
  const updated = (await catchUpSimulationIfNeeded()) ?? (await advanceSimulationStep(5));
  res.json({
    ok: true,
    tickCount: updated?.tickCount ?? 0,
    simTime: updated?.simTime,
    cashBalanceINR: updated?.cashBalanceINR,
  });
};

authAndSystemRouter.get('/sim/cron-tick', handleCronTick);
authAndSystemRouter.post('/sim/cron-tick', handleCronTick);

// Keep requireAuth exported usage clean
export { requireAuth };
