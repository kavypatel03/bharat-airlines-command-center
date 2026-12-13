import { Router } from 'express';
import { FlightInstance } from '../models/FlightInstance.js';
import { Airport } from '../models/Airport.js';
import { Aircraft } from '../models/Aircraft.js';
import { Caterer, PassengerCareCase, SafetyLog } from '../models/Operations.js';
import { AiAgentProfile, BoardroomMeeting, DecisionInboxItem } from '../models/LegalAndAgent.js';
import { Booking } from '../models/Booking.js';
import { HotelContract, SharedBusBatch, PartnerChannel, CorporateAccount } from '../models/HotelAndPartner.js';
import { SimulationState } from '../models/SimulationState.js';
import {
  concludeBoardroomMeeting,
  generatePersonalAssistantBriefing,
  runAutonomousAgentCycle,
  runBoardroomDiscussionTurn,
} from '../engines/aiOrchestratorEngine.js';
import { executeApprovedInboxDecision } from '../engines/inboxExecutionEngine.js';
import { runLegalComplianceGatekeeper } from '../engines/legalEngine.js';
import { recordLedgerEntry } from '../engines/ledgerEngine.js';
import { sseBus } from '../utils/sseBus.js';

export const operationsAndAgentsRouter = Router();

// Module G: Operations Control Room, Weather, Turnaround Clocks, GSE, Safety & Care
operationsAndAgentsRouter.get('/operations/control-room', async (_req, res) => {
  const [flights, airports, fleet, safetyLogs, careCases, caterers] = await Promise.all([
    FlightInstance.find().sort({ scheduledDeparture: 1 }).limit(60).lean(),
    Airport.find().lean(),
    Aircraft.find({ status: { $ne: 'RETIRED' } }).lean(),
    SafetyLog.find().sort({ occurredAt: -1 }).limit(40).lean(),
    PassengerCareCase.find().sort({ createdAt: -1 }).limit(30).lean(),
    Caterer.find().lean(),
  ]);

  res.json({
    flights,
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
    await Aircraft.findByIdAndUpdate(flight.aircraftId, {
      status: 'GROUNDED_FAULT',
      $push: {
        maintenance: {},
      },
    });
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

  let executionSummary = `Recorded MD response (${decision}).`;
  let bankLoanStatus: 'APPROVED' | 'APPROVED_HIGHER_RATE' | 'REJECTED' | undefined;
  const selfLoggingActions = new Set([
    'DAY0_SEED_CAPITAL',
    'BOARDROOM_SEED_EQUITY',
    'SEED_CAPITAL',
    'LOAN_APPLICATION',
    'DAY0_LOAN',
    'CASH_RUNWAY_ALERT',
    'DAY0_FIRST_AIRCRAFT',
    'BOARDROOM_FLEET_ORDER',
    'ACQUIRE_FLEET',
    'DAY0_HIRE_CREW',
    'BOARDROOM_CREW_HIRE',
    'HIRE_CREW',
    'FLEET_RETIREMENT_PROMPT',
    'MAINTENANCE_ESCALATION',
  ]);
  const isLoanTitle = /bank loan|working[- ]capital loan|loan application/i.test(item.title) && item.moduleSection === 'FINANCE';
  const alreadyRecordedMonetaryLedger =
    (decision === 'APPROVED' || decision === 'CHANGED') && (selfLoggingActions.has(item.actionType) || isLoanTitle);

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
      amountINR: modifiedAmountINR ?? item.amountINR,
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

operationsAndAgentsRouter.get('/assistant/briefing', async (_req, res) => {
  const briefing = await generatePersonalAssistantBriefing();
  res.json(briefing);
});

operationsAndAgentsRouter.get('/meetings', async (_req, res) => {
  const meetings = await BoardroomMeeting.find().sort({ createdAt: -1 }).limit(20).lean();
  res.json({ meetings });
});

operationsAndAgentsRouter.post('/meetings/start', async (req, res) => {
  const { title = 'Executive Strategy & Risk Boardroom', attendeeIds = ['csuite-cfo', 'csuite-cco', 'csuite-cso', 'csuite-coo', 'agent-bank'], agenda = ['Liquidity & Fleet Growth', 'Hub Bank Expansion', 'Safety Margins'] } = req.body as {
    title?: string;
    attendeeIds?: string[];
    agenda?: string[];
  };

  const meeting = await BoardroomMeeting.create({
    meetingCode: `MTG-${Date.now().toString().slice(-6)}`,
    title,
    attendeeIds,
    agenda,
    transcript: [
      {
        speakerId: 'agent-pa',
        speakerName: 'Aanya Sharma',
        speakerRole: 'Personal Assistant',
        text: `Boardroom session opened with ${attendeeIds.length} officers. Speak or type your question; agents will give honest independent viewpoints.`,
        timestamp: new Date(),
      },
    ],
  });
  res.status(201).json({ meeting });
});

operationsAndAgentsRouter.post('/meetings/:id/turn', async (req, res) => {
  const { utterance } = req.body as { utterance: string };
  if (!utterance?.trim()) {
    res.status(400).json({ error: 'Utterance text required' });
    return;
  }
  const result = await runBoardroomDiscussionTurn({ meetingId: req.params.id, mdUtterance: utterance });
  res.json(result);
});

operationsAndAgentsRouter.post('/meetings/:id/conclude', async (req, res) => {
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
