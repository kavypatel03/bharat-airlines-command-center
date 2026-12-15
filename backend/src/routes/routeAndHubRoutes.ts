import { Router } from 'express';
import { Route } from '../models/Route.js';
import { Airport } from '../models/Airport.js';
import { SimulationState } from '../models/SimulationState.js';
import { Aircraft } from '../models/Aircraft.js';
import { FlightInstance } from '../models/FlightInstance.js';
import { Staff } from '../models/Staff.js';
import { SafetyLog } from '../models/Operations.js';
import { computeBlockTimeMin, greatCircleKm } from '../engines/aviationMath.js';
import { recordLedgerEntry } from '../engines/ledgerEngine.js';
import { listOperationalFlights } from '../engines/flightTrackingEngine.js';

export const routeAndHubRouter = Router();

routeAndHubRouter.get('/', async (_req, res) => {
  const [routes, templateRoutes, airports, simState] = await Promise.all([
    Route.find({ isActive: true }).sort({ isInternational: -1, routeCode: 1 }).lean(),
    Route.find({ isActive: false }).sort({ isInternational: -1, routeCode: 1 }).lean(),
    Airport.find().lean(),
    SimulationState.findOne({ key: 'GLOBAL_SIM' }).lean(),
  ]);
  res.json({ routes, templateRoutes, airports, activeHubs: simState?.activeHubs ?? ['DEL', 'BOM', 'BLR'] });
});

routeAndHubRouter.post('/:id/activate', async (req, res) => {
  const route = await Route.findById(req.params.id);
  if (!route) {
    res.status(404).json({ error: 'Route not found' });
    return;
  }
  route.isActive = true;
  await route.save();
  await recordLedgerEntry({
    actorType: 'MD',
    actorName: 'Managing Director & CEO',
    section: 'ROUTES',
    subSection: 'ROUTE_SCHEDULE',
    direction: 'INFO',
    amountINR: 0,
    reason: `Activated route ${route.routeCode} (${route.distanceKm} km)`,
    mdDecision: 'SELF_EXECUTED',
    resultSummary: `Route ${route.routeCode} is now active in Routes & Timetable.`,
  });
  res.json({ route });
});

// Hub Chooser: scores DEL, BOM, BLR, HYD on local demand, connecting demand, and airport cost + free slots
routeAndHubRouter.get('/hubs/scores', async (_req, res) => {
  const [airports, routes, simState] = await Promise.all([
    Airport.find({ isHubEligible: true }).lean(),
    Route.find().lean(),
    SimulationState.findOne({ key: 'GLOBAL_SIM' }).lean(),
  ]);

  const hubScores = airports.map((hub) => {
    const hubRoutes = routes.filter((r) => r.originIata === hub.iata || r.destinationIata === hub.iata);
    const localDemandScore = Math.min(40, Math.round(hubRoutes.reduce((s, r) => s + r.demandProfile.localDailyDemandPax, 0) / 55));
    const connectingDemandScore = Math.min(35, Math.round(hubRoutes.reduce((s, r) => s + r.demandProfile.connectingDailyDemandPax, 0) / 28));
    const freeSlots = Math.max(0, hub.maxSlotsPerHour - hub.usedSlotsPerHour);
    const slotAndCostScore = Math.min(25, Math.round((freeSlots / hub.maxSlotsPerHour) * 20 + (290000 - hub.landingFeeWidebodyINR) / 10000));
    const totalScore = Math.min(100, localDemandScore + connectingDemandScore + slotAndCostScore);

    return {
      iata: hub.iata,
      city: hub.city,
      name: hub.name,
      isActiveHub: (simState?.activeHubs ?? ['DEL', 'BOM', 'BLR']).includes(hub.iata),
      freeSlotsPerHour: freeSlots,
      maxSlotsPerHour: hub.maxSlotsPerHour,
      landingFeeWidebodyINR: hub.landingFeeWidebodyINR,
      weatherRisk: hub.weatherProfile.dominantRisk,
      scores: {
        localDemandScore,
        connectingDemandScore,
        slotAndCostScore,
        totalScore,
      },
      examplePairings:
        hub.iata === 'DEL'
          ? 'FRA -> DEL -> SIN & LHR -> DEL -> SYD (high local + strong Australia/SE Asia bank)'
          : hub.iata === 'BOM'
            ? 'FRA -> BOM -> DXB/SIN (strong corporate finance demand)'
            : hub.iata === 'BLR'
              ? 'BLR -> SIN -> SYD (cleanest weather + abundant free slots)'
              : 'HYD -> DXB / SIN (low landing fee growth hub)',
    };
  });

  hubScores.sort((a, b) => b.scores.totalScore - a.scores.totalScore);
  res.json({
    hubScores,
    activeHubs: simState?.activeHubs ?? ['DEL', 'BOM', 'BLR'],
    hubChangesThisYear: simState?.hubChangesThisYear ?? 0,
    maxHubChangesPerYear: 2,
  });
});

// Change Hubs (enforces max 2-3 hubs & only a few changes per year)
routeAndHubRouter.post('/hubs/change', async (req, res) => {
  const { activeHubs } = req.body as { activeHubs: string[] };
  if (!Array.isArray(activeHubs) || activeHubs.length < 1 || activeHubs.length > 3) {
    res.status(400).json({ error: 'Bharat Airlines strategy allows 1 to 3 international hubs.' });
    return;
  }
  const simState = await SimulationState.findOne({ key: 'GLOBAL_SIM' });
  if (!simState) {
    res.status(404).json({ error: 'Simulation not initialized' });
    return;
  }
  const simYear = simState.simTime.getUTCFullYear();
  if (simState.lastHubChangeYear !== simYear) {
    simState.lastHubChangeYear = simYear;
    simState.hubChangesThisYear = 0;
  }
  if (simState.hubChangesThisYear >= 2) {
    res.status(400).json({ error: 'Hub stability rule: you may change hubs at most twice per simulated year.' });
    return;
  }

  simState.activeHubs = activeHubs.map((h) => h.toUpperCase());
  simState.hubChangesThisYear += 1;
  await simState.save();

  await recordLedgerEntry({
    actorType: 'MD',
    actorName: 'Managing Director & CEO',
    section: 'ROUTES',
    subSection: 'ROUTE_SCHEDULE',
    direction: 'INFO',
    amountINR: 0,
    reason: `MD updated primary international hubs to: ${simState.activeHubs.join(', ')}`,
    mdDecision: 'SELF_EXECUTED',
    resultSummary: `Hub change ${simState.hubChangesThisYear}/2 recorded for ${simYear}.`,
  });

  res.json({ activeHubs: simState.activeHubs, hubChangesThisYear: simState.hubChangesThisYear });
});

// AI Route Advisor (Evaluates O&D demand pairs, detour circuity %, and hub slot capacity)
routeAndHubRouter.get('/advisor', async (_req, res) => {
  const [airports, simState] = await Promise.all([
    Airport.find().lean(),
    SimulationState.findOne({ key: 'GLOBAL_SIM' }).lean(),
  ]);
  const map = new Map(airports.map((a) => [a.iata, a]));
  const hubs = simState?.activeHubs ?? ['DEL', 'BOM', 'BLR'];

  const candidateOdPairs = [
    { origin: 'LHR', dest: 'SYD', dailyPaxMarket: 640, avgCompetitorFareINR: 118000, competitorHours: 23.5 },
    { origin: 'FRA', dest: 'SIN', dailyPaxMarket: 490, avgCompetitorFareINR: 82000, competitorHours: 13.5 },
    { origin: 'DXB', dest: 'SYD', dailyPaxMarket: 520, avgCompetitorFareINR: 94000, competitorHours: 14.2 },
    { origin: 'LHR', dest: 'SIN', dailyPaxMarket: 580, avgCompetitorFareINR: 89000, competitorHours: 13.8 },
  ];

  const suggestions = candidateOdPairs.map((pair) => {
    const o = map.get(pair.origin);
    const d = map.get(pair.dest);
    const directDist = o && d ? greatCircleKm(o.lat, o.lon, d.lat, d.lon) : 12000;

    const hubEvaluations = (hubs.length > 0 ? hubs : ['DEL', 'BOM', 'BLR']).map((hIata) => {
      const h = map.get(hIata);
      if (!o || !d || !h) return { hubIata: hIata, detourPct: 99, score: 0, slotHeadroom: 0 };
      const viaDist = greatCircleKm(o.lat, o.lon, h.lat, h.lon) + greatCircleKm(h.lat, h.lon, d.lat, d.lon);
      const detourPct = Number((((viaDist - directDist) / directDist) * 100).toFixed(1));
      const freeSlots = Math.max(0, h.maxSlotsPerHour - h.usedSlotsPerHour);
      const totalFlightHrs = Number(((computeBlockTimeMin(viaDist, 880, o.lon, d.lon) + 95) / 60).toFixed(1));
      const detourPenalty = detourPct > 18 ? 35 : detourPct * 1.4;
      const slotBonus = Math.min(20, freeSlots * 1.6);
      const score = Math.max(15, Math.min(98, Math.round(86 - detourPenalty + slotBonus)));
      return { hubIata: hIata, viaDistKm: viaDist, detourPct, freeSlots, totalJourneyHrs: totalFlightHrs, score };
    });

    hubEvaluations.sort((a, b) => b.score - a.score);
    const best = hubEvaluations[0];
    const proposedFareINR = Math.round(pair.avgCompetitorFareINR * 0.84);

    return {
      odPair: `${pair.origin}-${pair.dest}`,
      dailyPaxMarket: pair.dailyPaxMarket,
      directDistanceKm: directDist,
      recommendedHub: best.hubIata,
      score: best.score,
      detourPct: best.detourPct,
      totalJourneyHours: best.totalJourneyHrs,
      proposedBharatFareINR: proposedFareINR,
      competitorAvgFareINR: pair.avgCompetitorFareINR,
      priceAdvantagePct: 16,
      bestCaseMonthlyMarginINR: Math.round(pair.dailyPaxMarket * 0.14 * 30 * 9500),
      worstCaseMonthlyMarginINR: Math.round(-pair.dailyPaxMarket * 0.04 * 30 * 4200),
      reasoning:
        best.detourPct <= 12
          ? `Low ${best.detourPct}% detour via ${best.hubIata} (${best.freeSlots} free slots/hr) beats incumbent ${pair.avgCompetitorFareINR.toLocaleString('en-IN')} INR options by 16% while pooling local ${best.hubIata}-${pair.dest} traffic.`
          : `Moderate detour (${best.detourPct}%) via ${best.hubIata}; viable mainly for price-sensitive leisure & VFR traffic.`,
      provenance: 'SIMULATED',
    };
  });

  res.json({ suggestions });
});

// Weekly Timetable & Bank Scheduling Timeline
routeAndHubRouter.get('/schedule', async (_req, res) => {
  const simState = await SimulationState.findOne({ key: 'GLOBAL_SIM' }).lean();
  const simTime = simState?.simTime ?? new Date();
  const flights = await listOperationalFlights(simTime);
  const banks = {
    MORNING_BANK: flights.filter((f) => f.bankWave === 'MORNING_BANK'),
    MIDDAY_BANK: flights.filter((f) => f.bankWave === 'MIDDAY_BANK'),
    NIGHT_INTL_BANK: flights.filter((f) => f.bankWave === 'NIGHT_INTL_BANK'),
  };
  res.json({ flights, banks, simClock: { simTime, speedMode: simState?.speedMode ?? 'REALTIME' } });
});

// Schedule Builder: Validates range, turnaround, curfews, slots, crew, maintenance & Safety Interlock!
routeAndHubRouter.post('/schedule/create', async (req, res) => {
  const {
    flightNumber,
    routeId,
    aircraftId,
    scheduledDepartureIso,
    bankWave = 'NIGHT_INTL_BANK',
  } = req.body as {
    flightNumber: string;
    routeId: string;
    aircraftId: string;
    scheduledDepartureIso: string;
    bankWave?: 'MORNING_BANK' | 'MIDDAY_BANK' | 'NIGHT_INTL_BANK';
  };

  const [route, aircraft] = await Promise.all([
    Route.findById(routeId),
    Aircraft.findById(aircraftId),
  ]);
  if (!route || !aircraft) {
    res.status(404).json({ error: 'Route or aircraft not found' });
    return;
  }

  const [originAirport, destAirport] = await Promise.all([
    Airport.findOne({ iata: route.originIata }).lean(),
    Airport.findOne({ iata: route.destinationIata }).lean(),
  ]);
  const simState = await SimulationState.findOne({ key: 'GLOBAL_SIM' }).lean();

  const errors: string[] = [];

  // 1. SAFETY INTERLOCK: Never schedule grounded/defective/expired-check aircraft!
  const hasOpenNoGo = aircraft.maintenance.openDefects.some((d) => !d.resolved && d.severity === 'NO_GO');
  if (aircraft.status === 'GROUNDED_FAULT' || aircraft.status === 'MAINTENANCE' || aircraft.status === 'RETIRED' || hasOpenNoGo) {
    errors.push(`SAFETY BLOCK: Aircraft ${aircraft.registration} is ${aircraft.status} or has open NO-GO defect.`);
  }
  if (aircraft.maintenance.hoursSinceACheck >= aircraft.maintenance.aCheckIntervalHours) {
    errors.push(`SAFETY BLOCK: Aircraft ${aircraft.registration} exceeded A-Check limit (${aircraft.maintenance.hoursSinceACheck}/${aircraft.maintenance.aCheckIntervalHours} hrs).`);
  }

  // 2. Aircraft Range Validation
  if (aircraft.maxRangeKm < route.distanceKm * 1.08) {
    errors.push(`RANGE BLOCK: ${aircraft.modelCode} max range (${aircraft.maxRangeKm} km) insufficient for ${route.routeCode} (${route.distanceKm} km + reserves).`);
  }

  // 3. Curfew Check at Destination
  const depDate = new Date(scheduledDepartureIso);
  if (!Number.isFinite(depDate.getTime())) {
    res.status(400).json({ blocked: true, reasons: ['TIME BLOCK: Provide a valid scheduled departure timestamp.'] });
    return;
  }
  const arrDate = new Date(depDate.getTime() + route.outboundFlightTimeMin * 60000);
  if (depDate <= (simState?.simTime ?? new Date())) {
    errors.push('TIME BLOCK: Departure must be a valid future time after the current simulator clock.');
  }
  const routeSpacingMs = 45 * 60 * 1000;
  const nearbySameRouteFlight = await FlightInstance.findOne({
    routeCode: route.routeCode,
    originIata: route.originIata,
    status: { $ne: 'CANCELLED' },
    scheduledDeparture: {
      $gt: new Date(depDate.getTime() - routeSpacingMs),
      $lt: new Date(depDate.getTime() + routeSpacingMs),
    },
  }).lean();
  if (nearbySameRouteFlight) {
    errors.push(
      `FREQUENCY BLOCK: ${route.routeCode} departures must be at least 45 minutes apart; ${nearbySameRouteFlight.flightNumber} is scheduled at ${nearbySameRouteFlight.scheduledDeparture.toISOString()}.`
    );
  }

  const departureHour = new Date(depDate);
  departureHour.setUTCMinutes(0, 0, 0);
  const arrivalHour = new Date(arrDate);
  arrivalHour.setUTCMinutes(0, 0, 0);
  const [originSlotsUsed, destinationSlotsUsed] = await Promise.all([
    FlightInstance.countDocuments({
      originIata: route.originIata,
      status: { $ne: 'CANCELLED' },
      scheduledDeparture: { $gte: departureHour, $lt: new Date(departureHour.getTime() + 60 * 60 * 1000) },
    }),
    FlightInstance.countDocuments({
      destinationIata: route.destinationIata,
      status: { $ne: 'CANCELLED' },
      scheduledArrival: { $gte: arrivalHour, $lt: new Date(arrivalHour.getTime() + 60 * 60 * 1000) },
    }),
  ]);
  if (originAirport && originSlotsUsed >= originAirport.maxSlotsPerHour) {
    errors.push(`SLOT BLOCK: ${originAirport.iata} already has ${originSlotsUsed}/${originAirport.maxSlotsPerHour} scheduled departures in this hour.`);
  }
  if (destAirport && destinationSlotsUsed >= destAirport.maxSlotsPerHour) {
    errors.push(`SLOT BLOCK: ${destAirport.iata} already has ${destinationSlotsUsed}/${destAirport.maxSlotsPerHour} scheduled arrivals in this hour.`);
  }

  if (
    originAirport?.curfewStartUtcHour !== undefined &&
    originAirport?.curfewEndUtcHour !== undefined
  ) {
    const hour = depDate.getUTCHours();
    const start = originAirport.curfewStartUtcHour;
    const end = originAirport.curfewEndUtcHour;
    const inCurfew = start > end ? hour >= start || hour < end : hour >= start && hour < end;
    if (inCurfew) {
      errors.push(`CURFEW BLOCK: Departure from ${originAirport.iata} at ${hour}:00 UTC violates airport curfew (${start}:00–${end}:00 UTC).`);
    }
  }
  const arrUtcHour = arrDate.getUTCHours();
  if (
    destAirport?.curfewStartUtcHour !== undefined &&
    destAirport?.curfewEndUtcHour !== undefined
  ) {
    const start = destAirport.curfewStartUtcHour;
    const end = destAirport.curfewEndUtcHour;
    const inCurfew = start > end ? arrUtcHour >= start || arrUtcHour < end : arrUtcHour >= start && arrUtcHour < end;
    if (inCurfew) {
      errors.push(`CURFEW BLOCK: Arrival at ${destAirport.iata} (${arrUtcHour}:00 UTC) violates airport night curfew (${start}:00–${end}:00 UTC).`);
    }
  }

  // 4. Slot Capacity Check
  if (originAirport && originAirport.usedSlotsPerHour >= originAirport.maxSlotsPerHour) {
    errors.push(`SLOT BLOCK: ${originAirport.iata} slot capacity exhausted (${originAirport.usedSlotsPerHour}/${originAirport.maxSlotsPerHour}).`);
  }

  // 5. Turnaround Overlap / Aircraft Conflict Check
  const overlapping = await FlightInstance.findOne({
    aircraftId: aircraft._id,
    status: { $ne: 'CANCELLED' },
    scheduledDeparture: { $lt: new Date(arrDate.getTime() + 65 * 60000) },
    scheduledArrival: { $gt: new Date(depDate.getTime() - 65 * 60000) },
  }).lean();
  if (overlapping) {
    errors.push(`TURNAROUND CONFLICT: ${aircraft.registration} is already assigned to ${overlapping.flightNumber} within the 65-minute turnaround window.`);
  }

  // 6. Crew Rating Availability Check
  const ratedCrew = await Staff.find({ role: 'CAPTAIN', typeRatings: aircraft.modelCode, status: { $in: ['ACTIVE', 'STANDBY'] } }).limit(2);
  if (ratedCrew.length === 0) {
    errors.push(`CREW BLOCK: Zero active Captains hold valid ${aircraft.modelCode} type rating.`);
  }

  if (errors.length > 0) {
    if (errors.some((e) => e.startsWith('SAFETY BLOCK'))) {
      await SafetyLog.create({
        eventCode: `SAF-BLK-${Date.now()}`,
        aircraftRegistration: aircraft.registration,
        flightNumber,
        category: 'SAFETY_BLOCK',
        severity: 'CRITICAL_NO_GO',
        description: errors.join(' | '),
        blockedDispatch: true,
        occurredAt: new Date(),
      });
    }
    res.status(400).json({ blocked: true, reasons: errors });
    return;
  }

  const ecoCap = aircraft.seatLayout.economy.seats;
  const peCap = aircraft.seatLayout.premiumEconomy.seats;
  const bizCap = aircraft.seatLayout.business.seats;

  const flight = await FlightInstance.create({
    flightNumber: flightNumber.toUpperCase(),
    routeId: route._id,
    routeCode: route.routeCode,
    originIata: route.originIata,
    destinationIata: route.destinationIata,
    aircraftId: aircraft._id,
    aircraftRegistration: aircraft.registration,
    aircraftModel: aircraft.modelCode,
    scheduledDeparture: depDate,
    scheduledArrival: arrDate,
    estimatedDeparture: depDate,
    estimatedArrival: arrDate,
    dayOfWeek: depDate.getUTCDay(),
    bankWave,
    status: 'SCHEDULED',
    seatCapacity: { economy: ecoCap, premiumEconomy: peCap, business: bizCap },
    fareBuckets: [
      { code: 'Y1', cabin: 'ECONOMY', allocatedSeats: Math.round(ecoCap * 0.4), soldSeats: 0, basePriceINR: route.baseFaresINR.economy, currentPriceINR: route.baseFaresINR.economy },
      { code: 'Y2', cabin: 'ECONOMY', allocatedSeats: Math.round(ecoCap * 0.6), soldSeats: 0, basePriceINR: Math.round(route.baseFaresINR.economy * 1.25), currentPriceINR: Math.round(route.baseFaresINR.economy * 1.25) },
      { code: 'W1', cabin: 'PREMIUM_ECONOMY', allocatedSeats: peCap, soldSeats: 0, basePriceINR: route.baseFaresINR.premiumEconomy, currentPriceINR: route.baseFaresINR.premiumEconomy },
      { code: 'J1', cabin: 'BUSINESS', allocatedSeats: bizCap, soldSeats: 0, basePriceINR: route.baseFaresINR.business, currentPriceINR: route.baseFaresINR.business },
    ],
    crewAssigned: ratedCrew.map((c) => ({ staffId: c._id, name: c.fullName, role: c.role })),
  });

  if (!route.isActive) {
    route.isActive = true;
    await route.save();
  }
  if (simState && originAirport?.isHubEligible && !simState.activeHubs.includes(originAirport.iata) && simState.activeHubs.length < 3) {
    simState.activeHubs.push(originAirport.iata);
    await simState.save();
  }

  await recordLedgerEntry({
    actorType: 'MD',
    actorName: 'Managing Director & CEO',
    section: 'ROUTES',
    subSection: 'ROUTE_SCHEDULE',
    direction: 'INFO',
    amountINR: 0,
    reason: `Scheduled ${flight.flightNumber} (${flight.routeCode}) with ${aircraft.registration}`,
    mdDecision: 'SELF_EXECUTED',
    resultSummary: 'Passed safety, range, curfew, slot, turnaround & crew checks.',
  });

  res.status(201).json({ flight });
});

// One-ticket Connection + Partner Interline + Transit Visa & 3 Layover Tiers
routeAndHubRouter.get('/connections', async (req, res) => {
  const { origin = 'FRA', destination = 'DEL' } = req.query as Record<string, string>;
  const [routes, airports] = await Promise.all([Route.find().lean(), Airport.find().lean()]);
  const airportMap = new Map(airports.map((a) => [a.iata, a]));

  // Example: FRA -> BOM on Bharat + BOM -> DEL with Partner or Domestic Feeder on one ticket
  const firstLegs = routes.filter((r) => r.originIata === origin.toUpperCase() || r.destinationIata === origin.toUpperCase());
  const connections = [];

  for (const leg1 of firstLegs) {
    const hubIata = leg1.originIata === origin.toUpperCase() ? leg1.destinationIata : leg1.originIata;
    const hub = airportMap.get(hubIata);
    if (!hub) continue;
    const secondLeg = routes.find(
      (r) =>
        (r.originIata === hubIata && r.destinationIata === destination.toUpperCase()) ||
        (r.destinationIata === hubIata && r.originIata === destination.toUpperCase())
    );
    const layoverHours = secondLeg ? 3.5 : 6.2;
    const layoverTier =
      layoverHours < 4
        ? { tier: 'SHORT (<4h)', benefit: 'Complimentary Express Snack Zone + Gate Transfer', costINR: 320 }
        : layoverHours <= 8
          ? { tier: 'MEDIUM (4-8h)', benefit: 'Value Royal Lounge Access + Shower Pass', costINR: 950 }
          : {
              tier: 'LONG (>8h)',
              benefit: hub.transitVisaRules.cityTourVisaFreeOrEvisa
                ? 'Private Rest-Room Lounge + Optional City Heritage Tour (Visa Eligible)'
                : 'Private Rest-Room Lounge Inside Terminal (Airside Transit)',
              costINR: 2100,
            };

    connections.push({
      itinerary: `${origin.toUpperCase()} -> ${hubIata} (Bharat Airlines) -> ${destination.toUpperCase()} (${secondLeg ? 'Bharat Airlines' : 'Partner Interline on One Ticket'})`,
      hubIata,
      mctMinutes: hub.mctMinutes,
      baggageThroughChecked: true,
      transitVisaNote: hub.transitVisaRules.note,
      layoverTier,
      bundledOneTicketFareINR: leg1.baseFaresINR.economy + (secondLeg ? Math.round(secondLeg.baseFaresINR.economy * 0.78) : 3400),
      directCompetitorEstimateINR: leg1.baseFaresINR.economy + 11500,
    });
  }

  res.json({ origin: origin.toUpperCase(), destination: destination.toUpperCase(), connections });
});
