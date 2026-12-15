import { Router } from 'express';
import { randomUUID } from 'node:crypto';
import bcrypt from 'bcryptjs';
import { FlightInstance } from '../models/FlightInstance.js';
import { Airport } from '../models/Airport.js';
import { Aircraft } from '../models/Aircraft.js';
import { Route } from '../models/Route.js';
import { Caterer, PassengerCareCase, SafetyLog } from '../models/Operations.js';
import { AiAgentProfile, BoardroomMeeting, DecisionInboxItem } from '../models/LegalAndAgent.js';
import { Booking } from '../models/Booking.js';
import { HotelContract, SharedBusBatch, PartnerChannel, CorporateAccount } from '../models/HotelAndPartner.js';
import { SimulationState } from '../models/SimulationState.js';
import { AssistantCommand, type AssistantCommandIntent } from '../models/AssistantCommand.js';
import { User } from '../models/User.js';
import { requireAuth } from '../middleware/auth.js';
import {
  concludeBoardroomMeeting,
  generatePersonalAssistantBriefing,
  runAutonomousAgentCycle,
  runBoardroomDiscussionTurn,
  tryOllamaText,
} from '../engines/aiOrchestratorEngine.js';
import { executeApprovedInboxDecision } from '../engines/inboxExecutionEngine.js';
import { runLegalComplianceGatekeeper } from '../engines/legalEngine.js';
import { recordLedgerEntry } from '../engines/ledgerEngine.js';
import { listOperationalFlights } from '../engines/flightTrackingEngine.js';
import { sseBus } from '../utils/sseBus.js';
import {
  previewInternationalServicePlan,
  requestedAircraftModelFromCommand,
  runAutonomousCompanyCycle,
} from '../engines/autonomousCompanyEngine.js';
import { cancelBookingAndReleaseInventory } from '../engines/bookingAndPricingEngine.js';
import { evaluateLoanWithAiBank } from '../engines/aiOrchestratorEngine.js';

function parseLoanAmountINR(command: string): number | null {
  const match = command.toLowerCase().match(
    /(?:₹\s*)?(\d[\d,]*|zero|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|fifteen|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety)\s*(crores?|cr|lakhs?|lacs?|thousands?|million|k)?\b/
  );
  if (!match) return null;
  const words: Record<string, number> = {
    zero: 0, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9,
    ten: 10, eleven: 11, twelve: 12, fifteen: 15, twenty: 20, thirty: 30, forty: 40, fifty: 50,
    sixty: 60, seventy: 70, eighty: 80, ninety: 90,
  };
  const base = /^\d/.test(match[1]) ? Number(match[1].replace(/,/g, '')) : words[match[1]];
  const unit = match[2] ?? '';
  const multiplier = /^(crore|cr)/.test(unit)
    ? 10_000_000
    : /^(lakh|lac)/.test(unit)
      ? 100_000
      : /^(thousand|k)/.test(unit)
        ? 1_000
        : unit === 'million'
          ? 1_000_000
          : 1;
  const amount = base * multiplier;
  return Number.isSafeInteger(amount) && amount >= 100_000 ? amount : null;
}

function requiresPasswordForIntent(intent: AssistantCommandIntent): boolean {
  return [
    'PAUSE_AUTOPILOT',
    'RESUME_AUTOPILOT',
    'CANCEL_SCHEDULED_FLIGHTS',
    'APPLY_FOR_LOAN',
  ].includes(intent);
}

export const operationsAndAgentsRouter = Router();

// Module G: Operations Control Room, Weather, Turnaround Clocks, GSE, Safety & Care
operationsAndAgentsRouter.get('/operations/control-room', async (_req, res) => {
  const simState = await SimulationState.findOne({ key: 'GLOBAL_SIM' }).lean();
  const simTime = simState?.simTime ?? new Date();
  const [flights, airports, fleet, safetyLogs, careCases, caterers] = await Promise.all([
    listOperationalFlights(simTime),
    Airport.find().lean(),
    Aircraft.find({ status: { $ne: 'RETIRED' } }).lean(),
    SafetyLog.find().sort({ occurredAt: -1 }).limit(40).lean(),
    PassengerCareCase.find().sort({ createdAt: -1 }).limit(30).lean(),
    Caterer.find().lean(),
  ]);

  res.json({
    flights,
    simClock: { simTime, speedMode: simState?.speedMode ?? 'REALTIME' },
    airports,
    fleet,
    safetyLogs,
    careCases,
    caterers,
  });
});

// Live Free Open-Meteo Weather Refresh for Hubs & Stations (Zero Cost, No API Key)
operationsAndAgentsRouter.post('/operations/weather/sync', async (_req, res) => {
  const airports = await Airport.find();
  const updated = [];
  for (const ap of airports.slice(0, 6)) {
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 1800);
      const url = `https://api.open-meteo.com/v1/forecast?latitude=${ap.lat}&longitude=${ap.lon}&current=temperature_2m,wind_speed_10m,weather_code`;
      const resp = await fetch(url, { signal: controller.signal });
      clearTimeout(timer);
      if (resp.ok) {
        const data = (await resp.json()) as { current?: { temperature_2m?: number; wind_speed_10m?: number; weather_code?: number } };
        if (data.current) {
          ap.weatherProfile.tempCelsius = Math.round(data.current.temperature_2m ?? ap.weatherProfile.tempCelsius);
          ap.weatherProfile.windKnots = Math.round((data.current.wind_speed_10m ?? 12) * 0.54);
          ap.weatherProfile.lastFetchedAt = new Date();
          ap.weatherProfile.provenance = 'OPEN_LIVE';
          await ap.save();
        }
      }
    } catch {
      // Offline / firewall graceful fallback keeps seasonal weather intact
    }
    updated.push({ iata: ap.iata, weatherProfile: ap.weatherProfile });
  }
  res.json({ updated });
});

// Trigger Rare Aviation Event / Weather Disruption + Automatic Delay Chain + Passenger Care + Safety Lock
operationsAndAgentsRouter.post('/operations/trigger-event', async (req, res) => {
  const { flightId, eventType = 'GO_AROUND' } = req.body as {
    flightId: string;
    eventType:
      | 'GO_AROUND'
      | 'BIRD_STRIKE'
      | 'MEDICAL_EMERGENCY'
      | 'TECH_FAULT'
      | 'ATC_HOLD'
      | 'RUNWAY_CLOSURE'
      | 'SECURITY_ALERT'
      | 'LOST_BAGGAGE'
      | 'WEATHER_DELAY';
  };

  const flight = await FlightInstance.findById(flightId);
  if (!flight) {
    res.status(404).json({ error: 'Flight not found' });
    return;
  }

  const eventSpecs: Record<string, { delay: number; cost: number; desc: string; steps: string[]; groundPlane: boolean }> = {
    GO_AROUND: {
      delay: 28,
      cost: 285000,
      desc: 'Executed missed approach & go-around due to unstable approach / runway occupancy.',
      steps: ['ATC radar vectoring', 'Extra go-around fuel burn logged', 'Second ILS approach cleared'],
      groundPlane: false,
    },
    BIRD_STRIKE: {
      delay: 145,
      cost: 1850000,
      desc: 'Bird strike reported on climb-out; precautionary return and borescope inspection ordered.',
      steps: ['Aircraft grounded pending LAME borescope', 'Control room evaluating tail swap', 'Meal vouchers distributed'],
      groundPlane: true,
    },
    MEDICAL_EMERGENCY: {
      delay: 95,
      cost: 940000,
      desc: 'In-flight passenger medical emergency; priority landing & ambulance meet at gate.',
      steps: ['MedLink doctor consulted', 'Priority ATC clearance', 'Hospital transfer & refuel'],
      groundPlane: false,
    },
    TECH_FAULT: {
      delay: 190,
      cost: 2450000,
      desc: 'NO-GO hydraulic/avionics MEL fault detected pre-pushback; Safety Interlock grounded tail.',
      steps: ['Aircraft immediately grounded (Safety beats profit)', 'Standby tail search initiated', 'Passenger care activated'],
      groundPlane: true,
    },
    WEATHER_DELAY: {
      delay: 185,
      cost: 1220000,
      desc: 'Dense Delhi winter fog (<150m RVR) / Mumbai monsoon squall holding departures.',
      steps: ['CAT-III crew verification', 'Hotel & meal care issued for >3h delay', 'Downstream tail rotations shifted'],
      groundPlane: false,
    },
    ATC_HOLD: { delay: 45, cost: 340000, desc: 'Airspace congestion ATC enroute hold.', steps: ['Extra holding fuel burned', 'Gate adjusted'], groundPlane: false },
    RUNWAY_CLOSURE: { delay: 110, cost: 1100000, desc: 'Temporary runway closure diversion/hold.', steps: ['Alternate fuel utilized', 'Turnaround rescheduled'], groundPlane: false },
    SECURITY_ALERT: { delay: 130, cost: 780000, desc: 'Secondary baggage/terminal security sweep.', steps: ['CISF/Security sweep', 'Re-boarding clearance'], groundPlane: false },
    LOST_BAGGAGE: { delay: 0, cost: 65000, desc: 'Mishandled transfer baggage flagged at hub.', steps: ['PIR logged', 'Courier delivery & Montreal care issued'], groundPlane: false },
  };

  const spec = eventSpecs[eventType] ?? eventSpecs.WEATHER_DELAY;

  flight.events.push({
    type: eventType,
    description: spec.desc,
    delayAddedMin: spec.delay,
    costINR: spec.cost,
    handlingSteps: spec.steps,
    occurredAt: new Date(),
  });

  if (spec.delay > 0) {
    flight.delayMinutes += spec.delay;
    flight.status = 'DELAYED';
    flight.delayReason = spec.desc;
    flight.estimatedDeparture = new Date(flight.estimatedDeparture.getTime() + spec.delay * 60000);
    flight.estimatedArrival = new Date(flight.estimatedArrival.getTime() + spec.delay * 60000);

    // Delay cascade propagation onto next flight of the same aircraft tail!
    const nextFlight = await FlightInstance.findOne({
      aircraftId: flight.aircraftId,
      _id: { $ne: flight._id },
      scheduledDeparture: { $gt: flight.scheduledDeparture },
      status: 'SCHEDULED',
    }).sort({ scheduledDeparture: 1 });

    if (nextFlight) {
      const propagatedDelay = Math.max(0, spec.delay - 20);
      if (propagatedDelay > 10) {
        nextFlight.delayMinutes += propagatedDelay;
        nextFlight.status = 'DELAYED';
        nextFlight.delayReason = `Downstream rotation delay propagated from ${flight.flightNumber} (${flight.aircraftRegistration})`;
        nextFlight.delayChainParentFlightId = flight._id;
        nextFlight.estimatedDeparture = new Date(nextFlight.estimatedDeparture.getTime() + propagatedDelay * 60000);
        nextFlight.estimatedArrival = new Date(nextFlight.estimatedArrival.getTime() + propagatedDelay * 60000);
        await nextFlight.save();
      }
    }
  }

  if (spec.groundPlane) {
    const ac = await Aircraft.findById(flight.aircraftId);
    if (ac) {
      ac.status = 'GROUNDED_FAULT';
      ac.maintenance.openDefects.push({
        code: `MEL-${eventType}`,
        description: spec.desc,
        severity: 'NO_GO',
        reportedAt: new Date(),
        resolved: false,
      });
      await ac.save();
    }
    await SafetyLog.create({
      eventCode: `SAF-EVT-${Date.now()}`,
      aircraftRegistration: flight.aircraftRegistration,
      flightNumber: flight.flightNumber,
      category: 'DEFECT_REPORT',
      severity: 'CRITICAL_NO_GO',
      description: spec.desc,
      blockedDispatch: true,
      occurredAt: new Date(),
    });
  }

  await flight.save();

  // Create Passenger Care Case + Legal check under DGCA / EU261
  if (spec.delay >= 120 || eventType === 'LOST_BAGGAGE') {
    const isEuUk = ['LHR', 'FRA'].includes(flight.destinationIata) || ['LHR', 'FRA'].includes(flight.originIata);
    const compINR = eventType === 'LOST_BAGGAGE' ? 18000 : isEuUk && spec.delay >= 180 ? 54000 : 10000;
    await PassengerCareCase.create({
      caseCode: `CARE-${Date.now().toString().slice(-6)}`,
      pnr: 'AFFECTED-PAX',
      flightNumber: flight.flightNumber,
      passengerName: `Impacted Cabin Group (${flight.seatsSold.economy + flight.seatsSold.business} pax)`,
      issueType: eventType === 'LOST_BAGGAGE' ? 'LOST_BAGGAGE' : 'DELAY',
      applicableLaw: eventType === 'LOST_BAGGAGE' ? 'MONTREAL_CONVENTION' : isEuUk ? 'EU261' : 'DGCA_CAR',
      delayHours: Number((spec.delay / 60).toFixed(1)),
      compensationINR: compINR,
      mealsProvided: true,
      hotelProvided: spec.delay >= 180,
      status: 'OPEN',
      notes: spec.desc,
    });
    await runLegalComplianceGatekeeper({
      entityType: 'OFFER',
      entitySummary: `Passenger care for ${flight.flightNumber} (${eventType})`,
      data: {
        delayHours: spec.delay / 60,
        routeDestinationCountry: flight.destinationIata === 'LHR' ? 'GB' : flight.destinationIata === 'FRA' ? 'DE' : 'IN',
        compensationOfferedINR: compINR,
      },
    });
  }

  await recordLedgerEntry({
    actorType: 'AI_AGENT',
    actorName: 'Sanjay Kulkarni (Head of OCC)',
    section: 'OPERATIONS',
    subSection: 'OPERATING_EXPENSES',
    direction: 'OUTFLOW',
    amountINR: spec.cost,
    vendorOrCounterparty: 'Airport Operations & Passenger Care',
    reason: `Operational event ${eventType} on ${flight.flightNumber} (+${spec.delay}m delay)`,
    mdDecision: 'AUTO_WITHIN_LIMIT',
    resultSummary: spec.desc,
  });

  sseBus.emit('operations.alert', { flightNumber: flight.flightNumber, eventType, delayAddedMin: spec.delay, desc: spec.desc });
  res.json({ flight, spec });
});

operationsAndAgentsRouter.post('/operations/aircraft-swap', async (req, res) => {
  const { flightId, replacementAircraftId } = req.body as { flightId: string; replacementAircraftId: string };
  const [flight, replacement] = await Promise.all([
    FlightInstance.findById(flightId),
    Aircraft.findById(replacementAircraftId),
  ]);
  if (!flight || !replacement) {
    res.status(404).json({ error: 'Flight or aircraft not found' });
    return;
  }
  if (replacement.status !== 'ACTIVE') {
    res.status(400).json({ error: `Cannot swap to ${replacement.registration} — status is ${replacement.status}` });
    return;
  }
  flight.aircraftId = replacement._id;
  flight.aircraftRegistration = replacement.registration;
  flight.aircraftModel = replacement.modelCode;
  await flight.save();
  res.json({ flight });
});

operationsAndAgentsRouter.get('/operations/catering', async (_req, res) => {
  const [caterers, flights] = await Promise.all([
    Caterer.find().lean(),
    FlightInstance.find({ status: { $in: ['SCHEDULED', 'BOARDING'] } }).limit(20).lean(),
  ]);
  res.json({
    caterers,
    upcomingCateringManifests: flights.map((f) => ({
      flightId: f._id,
      flightNumber: f.flightNumber,
      routeCode: f.routeCode,
      ...f.catering,
    })),
  });
});

// Autonomous AI Team, Decision Inbox, Personal Assistant & Voice Boardroom
operationsAndAgentsRouter.get('/agents', async (_req, res) => {
  const agents = await AiAgentProfile.find().sort({ tier: 1, agentId: 1 }).lean();
  res.json({ agents });
});

operationsAndAgentsRouter.post('/agents/run-cycle', async (_req, res) => {
  const simState = await SimulationState.findOne({ key: 'GLOBAL_SIM' }).select('simTime').lean();
  const report = await runAutonomousAgentCycle(simState?.simTime ?? new Date(), 'MANUAL');
  const agents = await AiAgentProfile.find().sort({ tier: 1, agentId: 1 }).lean();
  res.json({ report, agents });
});

operationsAndAgentsRouter.get('/inbox', async (_req, res) => {
  const [items, recentBookings, simState] = await Promise.all([
    DecisionInboxItem.find().sort({ status: 1, createdAt: -1 }).limit(60).lean(),
    Booking.find().sort({ createdAt: -1 }).limit(15).lean(),
    SimulationState.findOne({ key: 'GLOBAL_SIM' }).lean(),
  ]);
  res.json({ items, recentUpdates: recentBookings, simTime: simState?.simTime });
});

operationsAndAgentsRouter.post('/inbox/:id/respond', async (req, res) => {
  const { decision, mdNotes, modifiedAmountINR } = req.body as {
    decision: 'APPROVED' | 'CHANGED' | 'REJECTED' | 'IGNORED';
    mdNotes?: string;
    modifiedAmountINR?: number;
  };

  const item = await DecisionInboxItem.findById(req.params.id);
  if (!item) {
    res.status(404).json({ error: 'Inbox item not found' });
    return;
  }
  if (item.status !== 'PENDING') {
    res.status(409).json({ error: `Inbox item has already been resolved as ${item.status}.` });
    return;
  }

  let executionSummary = `Recorded MD response (${decision}).`;
  let bankLoanStatus: 'APPROVED' | 'APPROVED_HIGHER_RATE' | 'REJECTED' | undefined;
  let alreadyRecordedMonetaryLedger = false;

  if (decision === 'APPROVED' || decision === 'CHANGED') {
    const execRes = await executeApprovedInboxDecision({
      item,
      decision,
      mdNotes,
      modifiedAmountINR,
    });
    if (execRes.preconditionFailed) {
      res.status(execRes.statusCode ?? 400).json({ error: execRes.executionSummary, item });
      return;
    }
    executionSummary = execRes.executionSummary;
    bankLoanStatus = execRes.bankLoanStatus;
    alreadyRecordedMonetaryLedger = Boolean(execRes.recordedMonetaryLedger);
  }

  item.status = decision;
  item.mdResponseNote = mdNotes ? `${mdNotes} | ${executionSummary}` : executionSummary;
  item.resolvedAt = new Date();
  await item.save();

  if (!alreadyRecordedMonetaryLedger) {
    await recordLedgerEntry({
      actorType: 'MD',
      actorName: 'Managing Director & CEO',
      section: item.moduleSection === 'ROUTES' ? 'ROUTES' : item.moduleSection === 'FLEET' ? 'FLEET' : 'FINANCE',
      subSection: item.moduleSection === 'ROUTES' ? 'ROUTE_SCHEDULE' : item.moduleSection === 'FLEET' ? 'FLEET_DECISION' : 'AUDIT_NOTES',
      direction: 'INFO',
      amountINR: 0,
      vendorOrCounterparty: item.raisedByAgentName,
      reason: `Inbox Decision [${decision}]: ${item.title}${mdNotes ? ` — MD Note: ${mdNotes}` : ''}`,
      aiAdviceShown: {
        agentName: item.raisedByAgentName,
        recommendation: item.recommendation,
        bestCaseINR: item.bestCaseINR,
        worstCaseINR: item.worstCaseINR,
        riskNote: item.risks.join('; '),
      },
      mdDecision: decision,
      resultSummary: executionSummary,
    });
  }

  res.json({ item, executionSummary, bankLoanStatus });
});

operationsAndAgentsRouter.get('/assistant/briefing', requireAuth(['MD']), async (_req, res) => {
  const briefing = await generatePersonalAssistantBriefing();
  res.json(briefing);
});

operationsAndAgentsRouter.post('/assistant/chat', requireAuth(['MD']), async (req, res) => {
  const message = typeof req.body?.message === 'string' ? req.body.message.trim() : '';
  if (!message || message.length > 1000) {
    res.status(400).json({ error: 'Enter a message between 1 and 1,000 characters.' });
    return;
  }

  const normalized = message.toLowerCase().replace(/\bstanton\b/g, 'start an').replace(/\bstartin\b/g, 'start an');
  const asksForRoutesPage =
    /\b(open|show|view|go to|take me to|navigate to)\b/.test(normalized) &&
    /\b(routes?|route page|latest route)\b/.test(normalized);
  const wantsRouteAction =
    !asksForRoutesPage &&
    /\b(route|service|connection)\b/.test(normalized) &&
    /\b(start|launch|open|establish|create|add|schedule|operate)\b/.test(normalized);
  if (wantsRouteAction) {
    res.json({
      reply: `I heard: “${message}”. I’ll check those exact cities and aircraft against route eligibility, range, fleet, crew, and funding. I won’t silently replace your requested aircraft; I’ll show you the plan or explain the blocker before anything is scheduled.`,
      actionRequired: true,
    });
    return;
  }

  if (asksForRoutesPage) {
    const [latestRoute, routeCount] = await Promise.all([
      Route.findOne().sort({ createdAt: -1 }).select('routeCode originIata destinationIata isInternational isActive createdAt').lean(),
      Route.countDocuments(),
    ]);
    const latestSummary = latestRoute
      ? ` The latest route on record is ${latestRoute.routeCode} (${latestRoute.originIata} to ${latestRoute.destinationIata}), ${latestRoute.isInternational ? 'international' : 'domestic'}, currently ${latestRoute.isActive ? 'active' : 'not active'}.`
      : ' There are no route records yet.';
    res.json({
      reply: `Opening Routes for you. The network currently has ${routeCount} route record(s).${latestSummary}`,
      navigateTo: 'ROUTES',
    });
    return;
  }

  if (/\b(brief|briefing|what(?:'s| is) new|update|today|how is the company|company status)\b/.test(normalized)) {
    const briefing = await generatePersonalAssistantBriefing();
    res.json({
      reply: `${briefing.waitingForYou} ${briefing.urgentNow} ${briefing.recommendedNext}`,
    });
    return;
  }

  if (/\b(how are you|how're you|how are things)\b/.test(normalized)) {
    res.json({
      reply: 'I am here and ready to help, Managing Director. I have the latest simulator operations in view. Would you like a briefing, route review, or a recommendation?',
    });
    return;
  }

  if (/\b(opinion|your view|what do you think|recommend|advice)\b/.test(normalized)) {
    const briefing = await generatePersonalAssistantBriefing();
    res.json({
      reply: `My recommendation, based on the current simulator records: ${briefing.recommendedNext} The main risk to check first is: ${briefing.urgentNow}`,
    });
    return;
  }

  const [simState, routeCount, fleetCount, scheduledCount, briefing] = await Promise.all([
    SimulationState.findOne({ key: 'GLOBAL_SIM' }).lean(),
    Route.countDocuments(),
    Aircraft.countDocuments({ status: { $nin: ['RETIRED', 'LEASED_OUT'] } }),
    FlightInstance.countDocuments({ status: 'SCHEDULED' }),
    generatePersonalAssistantBriefing(),
  ]);
  const rawHistory: unknown = req.body?.history;
  const history: Array<{ role: 'md' | 'assistant'; text: string }> = Array.isArray(rawHistory)
    ? rawHistory
      .filter((entry: unknown): entry is { role: 'md' | 'assistant'; text: string } =>
        entry !== null &&
        typeof entry === 'object' &&
        'role' in entry &&
        'text' in entry &&
        (entry.role === 'md' || entry.role === 'assistant') &&
        typeof entry.text === 'string'
      )
      .slice(-8)
      .map((entry) => ({
        role: entry.role,
        text: entry.text.slice(0, 500),
      }))
    : [];
  const modelReply = await tryOllamaText([
    'You are Aanya Sharma, a warm, concise Indian-English executive assistant to Bharat Airlines’ Managing Director.',
    'Answer naturally using only the live simulator facts below; distinguish simulator data from real-world facts, and say when a fact is unavailable.',
    'Never claim to have changed company state or executed a command. Operational requests must be reviewed through the separate action preview.',
    `Live simulator facts: simulated time ${simState?.simTime?.toISOString() ?? 'unavailable'}; cash ₹${(simState?.cashBalanceINR ?? 0).toLocaleString('en-IN')}; fleet aircraft ${fleetCount}; route records ${routeCount}; scheduled flights ${scheduledCount}.`,
    `Current briefing: waiting for MD: ${briefing.waitingForYou}; urgent: ${briefing.urgentNow}; recommended: ${briefing.recommendedNext}.`,
    'Conversation so far:',
    ...history.map((entry) => `${entry.role === 'md' ? 'Managing Director' : 'Aanya'}: ${entry.text}`),
    `Managing Director: ${message}`,
    'Aanya:',
  ].join('\n'));
  if (modelReply) {
    res.json({ reply: modelReply });
    return;
  }
  res.json({
    reply: `I can help with the live simulator. It currently has ${fleetCount} aircraft, ${routeCount} route record(s), and ${scheduledCount} scheduled flight(s), with a cash balance of ₹${(simState?.cashBalanceINR ?? 0).toLocaleString('en-IN')}. Ask me for a daily briefing, an opinion, a route plan, or to open Routes.`,
  });
});

operationsAndAgentsRouter.post('/assistant/commands/preview', requireAuth(['MD']), async (req, res) => {
  const commandText = typeof req.body?.command === 'string' ? req.body.command.trim() : '';
  if (!commandText || commandText.length > 500) {
    res.status(400).json({ error: 'Enter a command between 1 and 500 characters.' });
    return;
  }
  const normalized = commandText.toLowerCase().replace(/\bstanton\b/g, 'start an').replace(/\bstartin\b/g, 'start an');
  let intent: AssistantCommandIntent | null = null;
  if (/\b(cancel|stop|ground)\b.*\b(all|every)\b.*\b(flights?|departures?)\b/.test(normalized)) {
    intent = 'CANCEL_SCHEDULED_FLIGHTS';
  } else if (/\b(pause|disable|stop)\b.*\b(autopilot|automation)\b/.test(normalized)) {
    intent = 'PAUSE_AUTOPILOT';
  } else if (/\b(resume|enable|start)\b.*\b(autopilot|automation)\b/.test(normalized)) {
    intent = 'RESUME_AUTOPILOT';
  } else if (
    /\b(route|service|connection)\b/.test(normalized) &&
    !/\binternational\b/.test(normalized) &&
    /\b(start|launch|open|establish|create|add|schedule|operate)\b/.test(normalized)
  ) {
    intent = 'START_ROUTE_SERVICE';
  } else if (
    /\binternational\b/.test(normalized) &&
    /\b(route|service|connection|aircraft|plane|flight|launch|purchase|acquire|fund)\b/.test(normalized)
  ) {
    intent = 'START_INTERNATIONAL_SERVICE';
  } else if (/\b(loan|borrow|borrowing|credit facility)\b/.test(normalized)) {
    intent = 'APPLY_FOR_LOAN';
    const requestedAmountINR = parseLoanAmountINR(commandText);
    if (!requestedAmountINR) {
      res.status(422).json({ error: 'State a loan amount of at least ₹1 lakh, for example “apply for a loan of ten lakh rupees”.' });
      return;
    }
  }
  if (!intent) {
    res.status(422).json({
      error: 'I could not identify a safe action. Try asking to start a route between two cities, pause or resume autopilot, apply for a loan, or cancel future scheduled flights.',
    });
    return;
  }

  const simState = await SimulationState.findOne({ key: 'GLOBAL_SIM' }).lean();
  const internationalPlan = intent === 'START_INTERNATIONAL_SERVICE' || intent === 'START_ROUTE_SERVICE'
    ? await previewInternationalServicePlan(normalized)
    : null;
  if ((intent === 'START_INTERNATIONAL_SERVICE' || intent === 'START_ROUTE_SERVICE') && !internationalPlan) {
    const requestedModelCode = requestedAircraftModelFromCommand(normalized);
    res.status(409).json({
      error: requestedModelCode
        ? `I heard your request for ${requestedModelCode}, but no safe plan using that exact model passed the requested route’s aircraft, range, and crew eligibility checks. I did not substitute another aircraft; choose an allowed model or review the route’s permitted aircraft.`
        : 'I could not make a safe, feasible plan for those cities. Check that the airports exist, the hub is eligible, and an aircraft can cover the route.',
    });
    return;
  }
  const [futureFlightCount, airborneFlightCount] = await Promise.all([
    FlightInstance.countDocuments({
      status: 'SCHEDULED',
      scheduledDeparture: { $gt: simState?.simTime ?? new Date() },
    }),
    FlightInstance.countDocuments({ status: { $in: ['DEPARTED', 'IN_AIR'] } }),
  ]);
  const commandCode = randomUUID();
  const requestedLoanAmountINR = intent === 'APPLY_FOR_LOAN' ? parseLoanAmountINR(commandText) : null;
  const requestedLoanAmountLabel = requestedLoanAmountINR?.toLocaleString('en-IN') ?? 'unspecified amount';
  const internationalFundingGapINR = internationalPlan
    ? Math.max(internationalPlan.fundingTargetINR - (simState?.cashBalanceINR ?? 0), 0)
    : 0;
  const internationalPlanSummary = internationalPlan
    ? ` Proposed itinerary: ${internationalPlan.itineraryCities.join(' → ')} (${internationalPlan.itineraryIata.join(' → ')}), with ${internationalPlan.hubIata} as hub. Hub-based service sectors: ${internationalPlan.routeCodes.join(', ')}; ${internationalPlan.requiredAircraftCount} aircraft planned (${internationalPlan.modelCode}). Estimated aircraft/startup outlay ₹${internationalPlan.estimatedUpfrontINR.toLocaleString('en-IN')}, reserve target ₹${internationalPlan.fundingTargetINR.toLocaleString('en-IN')}, current funding gap ₹${internationalFundingGapINR.toLocaleString('en-IN')}${internationalPlan.newRouteCodes.length ? `; new simulated route records required: ${internationalPlan.newRouteCodes.join(', ')}` : ''}${internationalPlan.routeModelUpdates.length ? `; after confirmation, the requested ${internationalPlan.modelCode} will be added to the compatible aircraft list for: ${internationalPlan.routeModelUpdates.join(', ')}` : ''}.`
    : '';
  const summaryByIntent: Record<AssistantCommandIntent, string> = {
    PAUSE_AUTOPILOT: 'Pause new autonomous funding, fleet, route, hiring, and scheduling actions. Existing flights continue safely.',
    RESUME_AUTOPILOT: 'Enable the company autopilot and run one immediate operating cycle using current cash, aircraft, crew, route demand, and safety checks.',
    START_ROUTE_SERVICE: `${internationalPlan?.isInternational ? 'Select and attempt this range- and crew-feasible international service plan.' : 'Select and attempt this range- and crew-feasible domestic service plan.'}${internationalPlanSummary} If cash is below the target, the bank first assesses a simulator loan using verified operating evidence; rejection cannot be overridden. The aircraft is simulator-leased; no real money is moved.`,
    START_INTERNATIONAL_SERVICE: `Select and attempt this range- and crew-feasible international service plan.${internationalPlanSummary} If cash is below the target, the bank first assesses a simulator loan using verified operating evidence; rejection cannot be overridden. The aircraft is simulator-leased; no real money is moved.`,
    CANCEL_SCHEDULED_FLIGHTS: `Cancel ${futureFlightCount} future scheduled flight(s), then process linked synthetic bookings through the simulator refund path. ${airborneFlightCount} departed/in-air flight(s) are excluded and will not be stopped mid-flight.`,
    APPLY_FOR_LOAN: `Submit a ₹${requestedLoanAmountLabel} simulated loan request to the credit committee. It will assess trailing 90-day operating income/cash flow, existing debt, cash reserves, and verified owned-asset collateral; it may reject the request and will not fabricate cash.`,
  };
  const command = await AssistantCommand.create({
    commandCode,
    actorUserId: req.auth!.userId,
    intent,
    commandText,
    summary: summaryByIntent[intent],
    payload: {
      futureFlightCount,
      airborneFlightCount,
      requestedLoanAmountINR,
      internationalPlan: internationalPlan
        ? {
            hubIata: internationalPlan.hubIata,
            isInternational: internationalPlan.isInternational,
            modelCode: internationalPlan.modelCode,
            routeCode: internationalPlan.routeCode,
            routeCodes: internationalPlan.routeCodes,
            routeModelUpdates: internationalPlan.routeModelUpdates,
            itineraryIata: internationalPlan.itineraryIata,
            itineraryCities: internationalPlan.itineraryCities,
            fundingTargetINR: internationalPlan.fundingTargetINR,
          }
        : null,
    },
    status: 'PREVIEWED',
    expiresAt: new Date(Date.now() + 5 * 60 * 1000),
  });
  res.status(201).json({
    commandId: command.commandCode,
    intent: command.intent,
    summary: command.summary,
    requiresPassword: requiresPasswordForIntent(command.intent),
    expiresAt: command.expiresAt,
    identityCheck: requiresPasswordForIntent(command.intent)
      ? 'High-impact action: re-enter your MD account password before execution. Voice recognition is not identity verification.'
      : 'Your authenticated MD session authorizes this routine action; no password re-entry is needed.',
    currentCashBalanceINR: simState?.cashBalanceINR ?? 0,
    currentSimulationTime: simState?.simTime ?? new Date(),
  });
});

operationsAndAgentsRouter.post('/assistant/commands/:commandId/confirm', requireAuth(['MD']), async (req, res) => {
  const password = typeof req.body?.password === 'string' ? req.body.password : '';
  const commandFilter = {
    commandCode: req.params.commandId,
    actorUserId: req.auth!.userId,
    status: 'PREVIEWED' as const,
    expiresAt: { $gt: new Date() },
  };
  const preview = await AssistantCommand.findOne(commandFilter).select('intent').lean();
  if (!preview) {
    res.status(409).json({ error: 'Command is expired, already used, or unavailable. Preview it again.' });
    return;
  }
  if (requiresPasswordForIntent(preview.intent)) {
    if (!password) {
      res.status(400).json({ error: 'This high-impact action requires your MD account password.' });
      return;
    }
    const account = await User.findOne({ email: req.auth!.email, role: 'MD' }).select('role passwordHash');
    if (!account || account.role !== 'MD' || !(await bcrypt.compare(password, account.passwordHash))) {
      res.status(401).json({ error: 'MD password verification failed. No command was executed.' });
      return;
    }
  }
  const command = await AssistantCommand.findOneAndUpdate(
    commandFilter,
    { $set: { status: 'EXECUTING' } },
    { returnDocument: 'after' }
  );
  if (!command) {
    res.status(409).json({ error: 'Command is expired, already used, or unavailable. Preview it again.' });
    return;
  }

  try {
    let resultSummary: string;
    if (command.intent === 'PAUSE_AUTOPILOT') {
      const state = await SimulationState.findOneAndUpdate(
        { key: 'GLOBAL_SIM' },
        { $set: { autopilotEnabled: false } },
        { returnDocument: 'after' }
      );
      if (!state) throw new Error('Simulation state is missing; autopilot could not be paused.');
      resultSummary = 'Autopilot paused. Existing flights continue; no new autonomous company actions will start.';
    } else if (command.intent === 'RESUME_AUTOPILOT') {
      const state = await SimulationState.findOneAndUpdate(
        { key: 'GLOBAL_SIM' },
        { $set: { autopilotEnabled: true } },
        { returnDocument: 'after' }
      );
      if (!state) throw new Error('Simulation state is missing; autopilot could not be resumed.');
      const cycle = await runAutonomousCompanyCycle(state.simTime, {}, true);
      resultSummary = `Autopilot resumed. ${cycle.highlights.join(' ') || 'No new action was required.'}`;
    } else if (command.intent === 'START_INTERNATIONAL_SERVICE' || command.intent === 'START_ROUTE_SERVICE') {
      const state = await SimulationState.findOne({ key: 'GLOBAL_SIM' });
      if (!state) throw new Error('Simulation state is missing; no route or aircraft action was taken.');
      const internationalPlan = command.payload.internationalPlan as {
        hubIata: string;
        isInternational: boolean;
        modelCode: string;
        routeCode: string;
        routeCodes: string[];
        fundingTargetINR: number;
      } | null;
      if (
        !internationalPlan ||
        !Array.isArray(internationalPlan.routeCodes) ||
        internationalPlan.routeCodes.length === 0 ||
        !Number.isSafeInteger(internationalPlan.fundingTargetINR) ||
        internationalPlan.fundingTargetINR < 0
      ) {
        throw new Error('Stored international plan or funding target is invalid; no deployment was attempted.');
      }
      const fundingTargetINR = internationalPlan.fundingTargetINR;
      let financingNote = 'No bank loan was needed because current cash met the startup funding target.';
      if (state.cashBalanceINR < fundingTargetINR) {
        const requestedAmountINR = fundingTargetINR - state.cashBalanceINR;
        const financing = await evaluateLoanWithAiBank({
          requestedAmountINR,
          tenureMonths: 60,
          purpose: 'Working capital for MD-confirmed international service planning',
          collateralOffered: 'No verified collateral pledged by voice command',
          mdPitchExplanation: 'MD-directed simulator application; underwriting must rely on recorded operating evidence, not forecasts.',
        });
        financingNote = `Bank assessment: ${financing.bankDecisionStatus}; ${financing.loan.bankEvaluation.decisionReason}`;
      }
      const cycle = await runAutonomousCompanyCycle(state.simTime, {
        internationalOnly: internationalPlan.isInternational,
        preferredHubIata: internationalPlan.hubIata,
        preferredModelCode: internationalPlan.modelCode,
        preferredRouteCode: internationalPlan.routeCode,
        preferredRouteCodes: internationalPlan.routeCodes,
      }, true);
      const scheduledByRoute = await Promise.all(internationalPlan.routeCodes.map(async (routeCode) => {
        const route = await Route.findOne({
          routeCode,
          originIata: internationalPlan.hubIata,
          ...(internationalPlan.isInternational ? { isInternational: true } : {}),
        }).select('_id').lean();
        const scheduledCount = route
          ? await FlightInstance.countDocuments({
            routeId: route._id,
            status: 'SCHEDULED',
            scheduledDeparture: { $gte: state.simTime },
          })
          : 0;
        return { routeCode, scheduledCount };
      }));
      const unscheduledRoutes = scheduledByRoute.filter((entry) => entry.scheduledCount === 0);
      if (unscheduledRoutes.length > 0) {
        throw new Error(
          `Some requested routes could not be scheduled (${unscheduledRoutes.map((entry) => entry.routeCode).join(', ')}). ${cycle.highlights.join(' ')} Review fleet availability, funding, route eligibility, and crew requirements before retrying.`
        );
      }
      const scheduledCount = scheduledByRoute.reduce((total, entry) => total + entry.scheduledCount, 0);
      resultSummary = `${internationalPlan.isInternational ? 'International' : 'Domestic'} service plan executed with ${scheduledCount} future scheduled sector(s). ${financingNote} ${cycle.highlights.join(' ')}`;
    } else if (command.intent === 'APPLY_FOR_LOAN') {
      const requestedAmountINR = Number(command.payload.requestedLoanAmountINR);
      if (!Number.isSafeInteger(requestedAmountINR) || requestedAmountINR < 100_000) {
        throw new Error('Stored loan request amount is invalid; no application was submitted.');
      }
      const result = await evaluateLoanWithAiBank({
        requestedAmountINR,
        tenureMonths: 60,
        purpose: command.commandText,
        collateralOffered: 'No verified collateral pledged by voice command',
        mdPitchExplanation: 'MD-directed simulator application; underwriting must rely on recorded operating evidence, not forecasts.',
      });
      resultSummary = `${result.bankDecisionStatus}: ${result.loan.bankEvaluation.decisionReason}`;
    } else {
      const state = await SimulationState.findOne({ key: 'GLOBAL_SIM' }).lean();
      if (!state) throw new Error('Simulation state is missing; no flight cancellation was performed.');
      const flights = await FlightInstance.find({
        status: 'SCHEDULED',
        scheduledDeparture: { $gt: state.simTime },
      }).select('_id').lean();
      const flightIds = flights.map((flight) => flight._id);
      const bookings = flightIds.length
        ? await Booking.find({
            flightInstanceId: { $in: flightIds },
            status: { $in: ['HELD', 'PENDING_PAYMENT', 'CONFIRMED', 'CHECKED_IN'] },
          }).select('pnr').lean()
        : [];
      const refundFailures: string[] = [];
      let refundedBookingCount = 0;
      for (const booking of bookings) {
        try {
          await cancelBookingAndReleaseInventory(booking.pnr);
          refundedBookingCount += 1;
        } catch {
          refundFailures.push(booking.pnr);
        }
      }
      const cancellation = await FlightInstance.updateMany(
        { _id: { $in: flightIds }, status: 'SCHEDULED', scheduledDeparture: { $gt: state.simTime } },
        { $set: { status: 'CANCELLED', cancelReason: `MD emergency voice command ${command.commandCode}` } }
      );
      resultSummary = `Cancelled ${cancellation.modifiedCount} future scheduled flight(s). Refunded ${refundedBookingCount} linked synthetic booking(s). ${refundFailures.length ? `Follow-up required for ${refundFailures.length} booking cancellation(s); review these PNRs: ${refundFailures.join(', ')}.` : ''} Departed and in-air flights were not altered.`;
      sseBus.emit('agent.activity', { message: resultSummary, simDate: state.simTime });
    }

    command.status = 'EXECUTED';
    command.resultSummary = resultSummary;
    command.executedAt = new Date();
    await command.save();
    res.json({
      commandId: command.commandCode,
      status: command.status,
      resultSummary,
    });
  } catch (error) {
    command.status = 'FAILED';
    command.resultSummary = error instanceof Error ? error.message : 'Command execution failed unexpectedly.';
    command.executedAt = new Date();
    await command.save();
    res.status(409).json({ commandId: command.commandCode, status: command.status, error: command.resultSummary });
  }
});

operationsAndAgentsRouter.get('/meetings', requireAuth(['MD']), async (_req, res) => {
  const meetings = await BoardroomMeeting.find().sort({ createdAt: -1 }).limit(20).lean();
  res.json({ meetings });
});

operationsAndAgentsRouter.post('/meetings/start', requireAuth(['MD']), async (req, res) => {
  const { title = 'Executive Strategy & Risk Boardroom', agenda = ['Liquidity & Fleet Growth', 'Hub Bank Expansion', 'Safety Margins'] } = req.body as {
    title?: string;
    agenda?: string[];
  };
  const rawAttendeeIds: unknown = req.body?.attendeeIds;
  if (rawAttendeeIds !== undefined && !Array.isArray(rawAttendeeIds)) {
    res.status(400).json({ error: 'attendeeIds must be an array of AI member IDs.' });
    return;
  }
  const availableAgents = await AiAgentProfile.find().select('agentId name roleTitle').lean();
  const availableAgentIds = new Set(availableAgents.map((agent) => agent.agentId));
  const requestedAttendeeIds = rawAttendeeIds as unknown[] | undefined;
  if (requestedAttendeeIds?.some((agentId) => typeof agentId !== 'string' || !availableAgentIds.has(agentId))) {
    res.status(400).json({ error: 'One or more requested meeting members are not available AI agents.' });
    return;
  }
  const personalAssistant = availableAgents.find((agent) => agent.agentId === 'agent-pa');
  if (!personalAssistant) {
    res.status(409).json({ error: 'The MD personal assistant profile is unavailable; the boardroom cannot be convened.' });
    return;
  }
  const attendeeIds = requestedAttendeeIds?.length
    ? [...new Set(requestedAttendeeIds as string[])]
    : availableAgents.map((agent) => agent.agentId);
  if (!attendeeIds.includes(personalAssistant.agentId)) attendeeIds.push(personalAssistant.agentId);

  const meeting = await BoardroomMeeting.create({
    meetingCode: `MTG-${Date.now().toString().slice(-6)}`,
    title,
    attendeeIds,
    agenda,
    transcript: [
      {
        speakerId: 'agent-pa',
        speakerName: personalAssistant.name,
        speakerRole: personalAssistant.roleTitle,
        text: `Boardroom session opened with ${attendeeIds.length} AI members. ${personalAssistant.name} is present as your personal assistant. Speak or type your question for the full team.`,
        timestamp: new Date(),
      },
    ],
  });
  res.status(201).json({ meeting });
});

operationsAndAgentsRouter.post('/meetings/:id/turn', requireAuth(['MD']), async (req, res) => {
  const { utterance } = req.body as { utterance: string };
  if (!utterance?.trim()) {
    res.status(400).json({ error: 'Utterance text required' });
    return;
  }
  const result = await runBoardroomDiscussionTurn({ meetingId: req.params.id, mdUtterance: utterance });
  res.json(result);
});

operationsAndAgentsRouter.post('/meetings/:id/conclude', requireAuth(['MD']), async (req, res) => {
  const { confirmToInbox = true } = req.body as { confirmToInbox?: boolean };
  const meeting = await concludeBoardroomMeeting(req.params.id, confirmToInbox);
  res.json({ meeting });
});

// MD Admin Views for Bookings, Celebrations, Hotels, Shared Buses, Corporate & Partners
operationsAndAgentsRouter.get('/admin/commercial-monitor', async (_req, res) => {
  const [bookings, hotels, sharedBuses, partners, corporateAccounts] = await Promise.all([
    Booking.find().sort({ createdAt: -1 }).limit(100).lean(),
    HotelContract.find().lean(),
    SharedBusBatch.find().sort({ travelDate: 1 }).lean(),
    PartnerChannel.find().lean(),
    CorporateAccount.find().lean(),
  ]);

  const segments = ['STUDENT', 'FAMILY', 'CORPORATE', 'SENIOR', 'TOURIST', 'MIGRANT_WORKER'];
  const segmentBreakdown = segments.map((seg) => {
    const segBookings = bookings.filter((b) => b.customerSegment === seg && b.status !== 'CANCELLED');
    return {
      segment: seg,
      count: segBookings.length,
      revenueINR: segBookings.reduce((s, b) => s + b.pricing.totalAmountINR, 0),
    };
  });

  const celebrationBookings = bookings.filter((b) => b.celebration?.hasCelebration);

  res.json({
    bookings,
    celebrationBookings,
    segmentBreakdown,
    hotels,
    sharedBuses,
    partners,
    corporateAccounts,
  });
});
