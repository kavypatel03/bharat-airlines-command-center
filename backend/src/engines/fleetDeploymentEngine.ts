import { Aircraft, type IAircraft } from '../models/Aircraft.js';
import { Airport } from '../models/Airport.js';
import { DecisionInboxItem, type IDecisionInboxItem } from '../models/LegalAndAgent.js';
import { FlightInstance } from '../models/FlightInstance.js';
import { Route, type IRoute } from '../models/Route.js';
import { SimulationState } from '../models/SimulationState.js';
import { Staff, type AviationRole } from '../models/Staff.js';
import { recordLedgerEntry } from './ledgerEngine.js';
import { scoreRouteHub } from './mlInferenceEngine.js';

type PlannedCrewRole = Extract<
  AviationRole,
  'CAPTAIN' | 'FIRST_OFFICER' | 'PURSER' | 'CABIN_ATTENDANT' | 'LAME'
>;

interface CrewRequirement {
  role: PlannedCrewRole;
  required: number;
  qualifiedAvailable: number;
  shortfall: number;
}

interface RankedRoute {
  routeId: string;
  routeCode: string;
  originIata: string;
  destinationIata: string;
  distanceKm: number;
  weeklyRoundTrips: number;
  isInternational: boolean;
  predictedLoadFactorPct: number;
  loadFactorRangePct: { worst: number; best: number };
  hubScore: number;
  modelSource: string;
  crewRequirements: CrewRequirement[];
}

const MINIMUM_TURNAROUND_MINUTES = 75;
const MAX_WEEKLY_ROUND_TRIPS = 21;
const INITIAL_DEPARTURE_LEAD_MINUTES = 60;
const LONGHAUL_CREW_REST_MINUTES = 12 * 60;

export interface AircraftDeploymentPlan {
  aircraftId: string;
  registration: string;
  modelCode: string;
  hubIata: string;
  hubActivationRequired: boolean;
  status: 'PROPOSED' | 'NO_FEASIBLE_ROUTE';
  selectedRoute: RankedRoute | null;
  alternatives: RankedRoute[];
  reason?: string;
}

export interface DeploymentPreferences {
  internationalOnly?: boolean;
  preferredHubIata?: string;
  preferredRouteCode?: string;
  preferredRouteCodes?: string[];
  preferredModelCode?: string;
}

function weeklyRoundTripTarget(
  aircraft: IAircraft,
  route: IRoute,
  predictedLoadFactorPct: number,
  alreadyScheduledSeats: number
): number {
  const roundTripFlightMinutes = route.outboundFlightTimeMin + route.inboundFlightTimeMin;
  const crewRestMinutes = roundTripFlightMinutes <= 6 * 60
    ? MINIMUM_TURNAROUND_MINUTES
    : LONGHAUL_CREW_REST_MINUTES;
  const aircraftCycleMinutes =
    roundTripFlightMinutes + crewRestMinutes + MINIMUM_TURNAROUND_MINUTES;
  const aircraftCapacity = Math.floor((7 * 24 * 60) / aircraftCycleMinutes);
  const targetLoadFactor = Math.max(0.5, Math.min(0.9, predictedLoadFactorPct / 100));
  const weeklyMarketDemand =
    (route.demandProfile.localDailyDemandPax + route.demandProfile.connectingDailyDemandPax) * 7;
  const demandCapacity = Math.floor(
    weeklyMarketDemand / (aircraft.totalSeats * 2 * targetLoadFactor)
  );
  const quotaCapacity = Math.floor(
    (route.bilateralWeeklySeatQuota - alreadyScheduledSeats) / (aircraft.totalSeats * 2)
  );

  if (aircraftCapacity < 1 || demandCapacity < 1 || quotaCapacity < 1) return 0;
  return Math.min(MAX_WEEKLY_ROUND_TRIPS, aircraftCapacity, demandCapacity, quotaCapacity);
}

function isCrewQualified(
  staff: {
    role: string;
    baseIata: string;
    status: string;
    licenceExpiry: Date;
    medicalExpiry: Date;
    typeRatings: string[];
    dutyStats: {
      flightHoursLast7d: number;
      dutyHoursToday: number;
      lastDutyEndAt?: Date;
      minRestUntil?: Date;
    };
  },
  role: PlannedCrewRole,
  aircraft: IAircraft,
  hubIata: string,
  simTime: Date
): boolean {
  return (
    staff.role === role &&
    staff.baseIata === hubIata &&
    (staff.status === 'ACTIVE' || staff.status === 'STANDBY') &&
    staff.licenceExpiry >= simTime &&
    staff.medicalExpiry >= simTime &&
    (role !== 'CAPTAIN' && role !== 'FIRST_OFFICER' && role !== 'LAME'
      ? true
      : staff.typeRatings.includes(aircraft.modelCode)) &&
    staff.dutyStats.flightHoursLast7d < 32 &&
    staff.dutyStats.dutyHoursToday < 10 &&
    (!staff.dutyStats.minRestUntil || staff.dutyStats.minRestUntil <= simTime) &&
    (!staff.dutyStats.lastDutyEndAt ||
      staff.dutyStats.lastDutyEndAt.getTime() + 12 * 60 * 60 * 1000 <= simTime.getTime())
  );
}

function requiredCrewForRoute(
  aircraft: IAircraft,
  route: {
    outboundFlightTimeMin: number;
    inboundFlightTimeMin: number;
  },
  weeklyRoundTrips: number,
  staff: Awaited<ReturnType<typeof Staff.find>>,
  simTime: Date,
): CrewRequirement[] {
  const roundTripHours = (route.outboundFlightTimeMin + route.inboundFlightTimeMin) / 60;
  const tripsPerCrewWeek = Math.max(1, Math.floor(32 / roundTripHours));
  const coverageTeams = Math.max(2, Math.ceil((weeklyRoundTrips / tripsPerCrewWeek) * 1.25));
  const cabinCrewPerFlight = Math.max(3, Math.ceil(aircraft.totalSeats / 50));
  const requested: Array<{ role: PlannedCrewRole; required: number }> = [
    { role: 'CAPTAIN', required: coverageTeams },
    { role: 'FIRST_OFFICER', required: coverageTeams },
    { role: 'PURSER', required: coverageTeams },
    { role: 'CABIN_ATTENDANT', required: (cabinCrewPerFlight - 1) * coverageTeams },
    { role: 'LAME', required: 1 },
  ];

  return requested.map(({ role, required }) => {
    const qualifiedAvailable = staff.filter((member) =>
      isCrewQualified(member, role, aircraft, aircraft.currentLocationIata, simTime)
    ).length;
    return {
      role,
      required,
      qualifiedAvailable,
      shortfall: Math.max(0, required - qualifiedAvailable),
    };
  });
}

function isInCurfew(
  airport: { curfewStartUtcHour?: number; curfewEndUtcHour?: number },
  time: Date
): boolean {
  if (airport.curfewStartUtcHour === undefined || airport.curfewEndUtcHour === undefined) return false;
  const hour = time.getUTCHours();
  const start = airport.curfewStartUtcHour;
  const end = airport.curfewEndUtcHour;
  return start > end ? hour >= start || hour < end : hour >= start && hour < end;
}

function eligibleForInitialFlight(
  staff: Awaited<ReturnType<typeof Staff.find>>,
  role: PlannedCrewRole,
  aircraft: IAircraft,
  hubIata: string,
  departure: Date
) {
  return staff.filter((member) => {
    const qualified = isCrewQualified(member, role, aircraft, hubIata, departure);
    const hours =
      role === 'CAPTAIN' || role === 'FIRST_OFFICER' ? member.dutyStats.flightHoursLast7d : 0;
    return qualified && hours < 32;
  });
}

function makeFlightDocument(params: {
  flightNumber: string;
  route: IRoute;
  aircraft: IAircraft;
  departure: Date;
  arrival: Date;
  originIata: string;
  destinationIata: string;
  crew: Array<{ staffId: unknown; name: string; role: string }>;
}) {
  const { route, aircraft, departure, arrival, originIata, destinationIata, crew, flightNumber } = params;
  const economy = aircraft.seatLayout.economy.seats;
  const premiumEconomy = aircraft.seatLayout.premiumEconomy.seats;
  const business = aircraft.seatLayout.business.seats;
  return {
    flightNumber,
    routeId: route._id,
    routeCode: route.routeCode,
    originIata,
    destinationIata,
    aircraftId: aircraft._id,
    aircraftRegistration: aircraft.registration,
    aircraftModel: aircraft.modelCode,
    scheduledDeparture: departure,
    scheduledArrival: arrival,
    estimatedDeparture: departure,
    estimatedArrival: arrival,
    dayOfWeek: departure.getUTCDay(),
    bankWave: route.bankWave,
    status: 'SCHEDULED' as const,
    seatCapacity: { economy, premiumEconomy, business },
    fareBuckets: [
      { code: 'Y1', cabin: 'ECONOMY' as const, allocatedSeats: Math.round(economy * 0.4), soldSeats: 0, basePriceINR: route.baseFaresINR.economy, currentPriceINR: route.baseFaresINR.economy },
      { code: 'Y2', cabin: 'ECONOMY' as const, allocatedSeats: Math.round(economy * 0.6), soldSeats: 0, basePriceINR: Math.round(route.baseFaresINR.economy * 1.25), currentPriceINR: Math.round(route.baseFaresINR.economy * 1.25) },
      { code: 'W1', cabin: 'PREMIUM_ECONOMY' as const, allocatedSeats: premiumEconomy, soldSeats: 0, basePriceINR: route.baseFaresINR.premiumEconomy, currentPriceINR: route.baseFaresINR.premiumEconomy },
      { code: 'J1', cabin: 'BUSINESS' as const, allocatedSeats: business, soldSeats: 0, basePriceINR: route.baseFaresINR.business, currentPriceINR: route.baseFaresINR.business },
    ],
    crewAssigned: crew,
  };
}

export async function createAircraftDeploymentPlans(
  aircraft: IAircraft[],
  hubIata: string,
  simTime: Date,
  preferences: DeploymentPreferences = {}
): Promise<AircraftDeploymentPlan[]> {
  const hub = hubIata.toUpperCase();
  const [simState, routes, airports, staff] = await Promise.all([
    SimulationState.findOne({ key: 'GLOBAL_SIM' }).lean(),
    Route.find().lean(),
    Airport.find().lean(),
    Staff.find({ status: { $in: ['ACTIVE', 'STANDBY'] } }),
  ]);
  const activeHubs = simState?.activeHubs ?? ['DEL', 'BOM', 'BLR'];
  const airportByIata = new Map(airports.map((airport) => [airport.iata, airport]));
  const baseAirport = airportByIata.get(hub);
  const scheduleHorizon = new Date(simTime.getTime() + 7 * 24 * 60 * 60 * 1000);
  const scheduledFlights = routes.length
    ? await FlightInstance.find({
        routeId: { $in: routes.map((route) => route._id) },
        status: { $ne: 'CANCELLED' },
        scheduledDeparture: { $gte: simTime, $lte: scheduleHorizon },
      })
        .select('routeId originIata aircraftId seatCapacity')
        .lean()
    : [];
  const routeById = new Map(routes.map((route) => [String(route._id), route]));
  const scheduledSeatsByRoute = new Map<string, number>();
  const aircraftByRoute = new Map<string, Set<string>>();
  for (const flight of scheduledFlights) {
    const route = routeById.get(String(flight.routeId));
    if (!route) continue;
    const seats = flight.seatCapacity.economy + flight.seatCapacity.premiumEconomy + flight.seatCapacity.business;
    const routeId = String(flight.routeId);
    scheduledSeatsByRoute.set(routeId, (scheduledSeatsByRoute.get(routeId) ?? 0) + seats);
    const assigned = aircraftByRoute.get(routeId) ?? new Set<string>();
    assigned.add(String(flight.aircraftId));
    aircraftByRoute.set(routeId, assigned);
  }
  const existingPlans = await DecisionInboxItem.find({
    actionType: 'AIRCRAFT_DEPLOYMENT_PLAN',
    status: { $in: ['PENDING', 'APPROVED'] },
  })
    .select('actionPayload')
    .lean();
  const plannedAircraftByRoute = new Map<string, Set<string>>();
  for (const item of existingPlans) {
    const plan = (item.actionPayload as { plan?: AircraftDeploymentPlan }).plan;
    const routeId = plan?.selectedRoute?.routeId;
    const aircraftId = plan?.aircraftId;
    if (!routeId || !aircraftId) continue;
    const assigned = plannedAircraftByRoute.get(routeId) ?? new Set<string>();
    assigned.add(aircraftId);
    plannedAircraftByRoute.set(routeId, assigned);
  }

  const results: AircraftDeploymentPlan[] = [];
  for (const plane of aircraft) {
    const existing = await DecisionInboxItem.findOne({
      actionType: 'AIRCRAFT_DEPLOYMENT_PLAN',
      'actionPayload.aircraftId': String(plane._id),
    }).lean();
    if (existing) {
      results.push(existing.actionPayload.plan as AircraftDeploymentPlan);
      continue;
    }

    const hubActivationRequired = !activeHubs.includes(hub);
    if ((hubActivationRequired && activeHubs.length >= 3) || !baseAirport?.isHubEligible) {
      results.push({
        aircraftId: String(plane._id),
        registration: plane.registration,
        modelCode: plane.modelCode,
        hubIata: hub,
        hubActivationRequired,
        status: 'NO_FEASIBLE_ROUTE',
        selectedRoute: null,
        alternatives: [],
        reason: `${hub} is not an approved active hub. A hub decision is required before route planning.`,
      });
      continue;
    }

    const feasibleRoutes = routes.filter((route) => {
      const destination = airportByIata.get(route.destinationIata);
      return (
        route.originIata === hub &&
        (!preferences.internationalOnly || route.isInternational) &&
        (!preferences.preferredRouteCode || route.routeCode === preferences.preferredRouteCode.toUpperCase()) &&
        destination !== undefined &&
        route.allowedAircraftModels.includes(plane.modelCode) &&
        plane.maxRangeKm >= route.distanceKm * 1.08 &&
        route.outboundFlightTimeMin <= 540 &&
        route.inboundFlightTimeMin <= 540 &&
        baseAirport.usedSlotsPerHour < baseAirport.maxSlotsPerHour &&
        destination.usedSlotsPerHour < destination.maxSlotsPerHour &&
        route.bilateralWeeklySeatQuota - (scheduledSeatsByRoute.get(String(route._id)) ?? 0) >=
          plane.totalSeats * 2 &&
        route.demandProfile.localDailyDemandPax + route.demandProfile.connectingDailyDemandPax > 0
      );
    });

    const ranked = await Promise.all(feasibleRoutes.map(async (route) => {
      const destination = airportByIata.get(route.destinationIata);
      if (!destination) return null;
      const model = await scoreRouteHub({
        direct_km: route.distanceKm,
        detour_pct: 0,
        local_demand: route.demandProfile.localDailyDemandPax,
        conn_demand: route.demandProfile.connectingDailyDemandPax,
        free_slots: Math.max(0, Math.min(baseAirport.maxSlotsPerHour - baseAirport.usedSlotsPerHour, destination.maxSlotsPerHour - destination.usedSlotsPerHour)),
        fare_advantage_pct: Math.max(
          -50,
          Math.min(100, ((route.demandProfile.avgMarketFareINR - route.baseFaresINR.economy) / route.demandProfile.avgMarketFareINR) * 100)
        ),
      });
      const weeklyRoundTrips = weeklyRoundTripTarget(
        plane,
        route,
        model.predicted_load_factor_pct,
        scheduledSeatsByRoute.get(String(route._id)) ?? 0
      );
      if (weeklyRoundTrips < 1) return null;
      const crewRequirements = requiredCrewForRoute(plane, route, weeklyRoundTrips, staff, simTime);
      const routeId = String(route._id);
      const existingAircraftCount = new Set([
        ...(aircraftByRoute.get(routeId) ?? []),
        ...(plannedAircraftByRoute.get(routeId) ?? []),
      ]).size;
      const diversityAdjustment = existingAircraftCount === 0 ? 200 : 0;
      const internationalAdjustment = route.isInternational ? 6 : 0;
      const preferenceAdjustment =
        preferences.preferredRouteCode === route.routeCode ? 100 : 0;
      return {
        rank:
          model.hub_score_100 +
          Math.min(10, route.demandProfile.localDailyDemandPax / 100) +
          diversityAdjustment +
          internationalAdjustment +
          preferenceAdjustment,
        plan: {
          routeId,
          routeCode: route.routeCode,
          originIata: route.originIata,
          destinationIata: route.destinationIata,
          distanceKm: route.distanceKm,
          weeklyRoundTrips,
          isInternational: route.isInternational,
          predictedLoadFactorPct: model.predicted_load_factor_pct,
          loadFactorRangePct: { worst: model.worst_case_lf_pct, best: model.best_case_lf_pct },
          hubScore: model.hub_score_100,
          modelSource: model.source,
          crewRequirements,
        },
      };
    }));
    const rankedRoutes = ranked.filter((candidate): candidate is NonNullable<typeof candidate> => candidate !== null);
    rankedRoutes.sort((a, b) => b.rank - a.rank);

    const selectedRoute = rankedRoutes[0]?.plan ?? null;
    const alternatives = rankedRoutes.slice(1, 4).map(({ plan }) => plan);
    const deploymentPlan: AircraftDeploymentPlan = selectedRoute
      ? {
          aircraftId: String(plane._id),
          registration: plane.registration,
          modelCode: plane.modelCode,
          hubIata: hub,
          hubActivationRequired,
          status: 'PROPOSED',
          selectedRoute,
          alternatives,
        }
      : {
          aircraftId: String(plane._id),
          registration: plane.registration,
          modelCode: plane.modelCode,
          hubIata: hub,
          hubActivationRequired,
          status: 'NO_FEASIBLE_ROUTE',
          selectedRoute: null,
          alternatives: [],
          reason: `No route from ${hub} passed aircraft range/type-rating, 9-hour crew-duty, airport slot, bilateral seat-quota, and demand checks.`,
        };
    results.push(deploymentPlan);

    if (selectedRoute) {
      const planned = plannedAircraftByRoute.get(selectedRoute.routeId) ?? new Set<string>();
      planned.add(String(plane._id));
      plannedAircraftByRoute.set(selectedRoute.routeId, planned);
      const crewGaps = selectedRoute.crewRequirements
        .filter((need) => need.shortfall > 0)
        .map((need) => `${need.role}: ${need.shortfall} short`);
      await DecisionInboxItem.create({
        inboxCode: `INB-DEP-${String(plane._id).slice(-8)}-${Date.now()}`,
        title: `Review ML Fleet Deployment: ${plane.registration} · ${selectedRoute.routeCode}`,
        moduleSection: 'FLEET',
        urgency: crewGaps.length ? 'HIGH' : 'MEDIUM',
        raisedByAgentId: 'agent-route',
        raisedByAgentName: 'Bharat Route & Crew Planning AI',
        summary: `ML-ranked deployment for ${plane.registration}: ${selectedRoute.routeCode}, estimated load factor ${selectedRoute.predictedLoadFactorPct}% (${selectedRoute.loadFactorRangePct.worst}–${selectedRoute.loadFactorRangePct.best}%). Model: ${selectedRoute.modelSource}. Weekly target: ${selectedRoute.weeklyRoundTrips} round trips. ${hubActivationRequired ? `${hub} also requires MD approval as an active hub. ` : ''}${crewGaps.length ? `Crew gaps: ${crewGaps.join(', ')}.` : 'Current qualified crew coverage meets the planned weekly roster.'}`,
        amountINR: 0,
        bestCaseINR: 0,
        expectedCaseINR: 0,
        worstCaseINR: 0,
        recommendation: 'Review and approve the route and crew plan. The route will only activate after live aircraft, slot, duty/rest, licence, medical, and qualified-crew checks pass.',
        whatNotToDo: 'Do not launch a route or assign unqualified, expired, fatigued, or type-unrated crew to meet the target.',
        risks: [
          'Load-factor estimates are model forecasts, not guaranteed demand or revenue.',
          ...(crewGaps.length ? [`Crew coverage is incomplete: ${crewGaps.join(', ')}.`] : []),
        ],
        ifWaitConsequence: 'The aircraft remains unassigned until the MD reviews the deployment proposal.',
        actionType: 'AIRCRAFT_DEPLOYMENT_PLAN',
        actionPayload: {
          aircraftId: String(plane._id),
          routeId: selectedRoute.routeId,
          hubIata: hub,
          plan: deploymentPlan,
        },
        status: 'PENDING',
      });
    }
  }
  return results;
}

export async function executeAircraftDeploymentPlan(
  item: IDecisionInboxItem,
  decision: 'APPROVED' | 'CHANGED',
  executionMode: 'MD' | 'AI_AGENT' = 'MD'
): Promise<{ success: boolean; summary: string; statusCode?: number; scheduledRoundTrips?: number }> {
  const payload = item.actionPayload as {
    aircraftId?: string;
    routeId?: string;
    hubIata?: string;
    plan?: AircraftDeploymentPlan;
  };
  const [aircraft, route, simState] = await Promise.all([
    payload.aircraftId ? Aircraft.findById(payload.aircraftId) : null,
    payload.routeId ? Route.findById(payload.routeId) : null,
    SimulationState.findOne({ key: 'GLOBAL_SIM' }),
  ]);
  if (!aircraft || !route || !simState) {
    return { success: false, summary: 'Deployment proposal is stale: aircraft, route, or simulation state no longer exists.', statusCode: 409 };
  }

  const hub = String(payload.hubIata ?? '').toUpperCase();
  const airports = await Airport.find({ iata: { $in: [route.originIata, route.destinationIata] } }).lean();
  const origin = airports.find((airport) => airport.iata === route.originIata);
  const destination = airports.find((airport) => airport.iata === route.destinationIata);
  const simTime = simState.simTime;
  const safetyBlock =
    !['ACTIVE', 'IN_FLIGHT'].includes(aircraft.status) ||
    aircraft.maxRangeKm < route.distanceKm * 1.08 ||
    route.outboundFlightTimeMin > 540 ||
    route.inboundFlightTimeMin > 540 ||
    !route.allowedAircraftModels.includes(aircraft.modelCode) ||
    aircraft.maintenance.hoursSinceACheck >= aircraft.maintenance.aCheckIntervalHours ||
    aircraft.maintenance.openDefects.some((defect) => !defect.resolved && defect.severity === 'NO_GO');
  if (
    safetyBlock ||
    !origin ||
    !destination ||
    route.originIata !== hub ||
    (!simState.activeHubs.includes(hub) && simState.activeHubs.length >= 3) ||
    origin.usedSlotsPerHour >= origin.maxSlotsPerHour ||
    destination.usedSlotsPerHour >= destination.maxSlotsPerHour
  ) {
    return {
      success: false,
      summary: 'Deployment is blocked by a changed aircraft condition, hub approval, route range/type, or airport slot constraint. No route or flight was activated.',
      statusCode: 409,
    };
  }

  const crew = await Staff.find({
    baseIata: hub,
    status: { $in: ['ACTIVE', 'STANDBY'] },
    role: { $in: ['CAPTAIN', 'FIRST_OFFICER', 'PURSER', 'CABIN_ATTENDANT'] },
  });
  const weeklyTarget = Math.min(MAX_WEEKLY_ROUND_TRIPS, Math.max(1, payload.plan?.selectedRoute?.weeklyRoundTrips ?? 1));
  const scheduleHorizon = new Date(simTime.getTime() + 7 * 24 * 60 * 60 * 1000);
  const scheduledOutbound = await FlightInstance.find({
    aircraftId: aircraft._id,
    routeId: route._id,
    originIata: hub,
    status: { $ne: 'CANCELLED' },
    scheduledDeparture: { $gte: simTime, $lte: scheduleHorizon },
  }).sort({ scheduledDeparture: 1 });
  const missingRoundTrips = Math.max(0, weeklyTarget - scheduledOutbound.length);
  if (missingRoundTrips === 0) {
    if (!route.isActive) {
      route.isActive = true;
      await route.save();
    }
    return {
      success: true,
      summary: `${aircraft.registration} is already covered by ${scheduledOutbound.length} outbound round trips in the rolling 7-day schedule.`,
      scheduledRoundTrips: 0,
    };
  }

  const roundTripFlightMinutes = route.outboundFlightTimeMin + route.inboundFlightTimeMin;
  const crewRestMinutes = roundTripFlightMinutes <= 6 * 60
    ? MINIMUM_TURNAROUND_MINUTES
    : LONGHAUL_CREW_REST_MINUTES;
  const departureIntervalMs =
    (roundTripFlightMinutes + crewRestMinutes + MINIMUM_TURNAROUND_MINUTES) * 60_000;
  const latestExistingDeparture = scheduledOutbound.at(-1)?.scheduledDeparture;
  const firstPossibleDeparture = new Date(
    simTime.getTime() + INITIAL_DEPARTURE_LEAD_MINUTES * 60_000
  );
  const firstDeparture = latestExistingDeparture
    ? new Date(Math.max(firstPossibleDeparture.getTime(), latestExistingDeparture.getTime() + departureIntervalMs))
    : firstPossibleDeparture;
  const cabinCount = Math.max(3, Math.ceil(aircraft.totalSeats / 50));
  const crewRoles: PlannedCrewRole[] = [
    'CAPTAIN',
    'FIRST_OFFICER',
    'PURSER',
    ...Array.from({ length: cabinCount - 1 }, () => 'CABIN_ATTENDANT' as const),
  ];
  const crewIds = crew.map((member) => member._id);
  const existingFlights = await FlightInstance.find({
    aircraftId: aircraft._id,
    status: { $ne: 'CANCELLED' },
    scheduledDeparture: { $gte: simTime, $lt: new Date(scheduleHorizon.getTime() + 24 * 60 * 60 * 1000) },
  }).sort({ scheduledDeparture: 1 });
  const otherCrewFlights = await FlightInstance.find({
    aircraftId: { $ne: aircraft._id },
    'crewAssigned.staffId': { $in: crewIds },
    status: { $ne: 'CANCELLED' },
    scheduledDeparture: { $gte: simTime, $lt: new Date(scheduleHorizon.getTime() + 24 * 60 * 60 * 1000) },
  }).sort({ scheduledDeparture: 1 });
  const allAssignedFlights = [...existingFlights, ...otherCrewFlights];
  const crewHours = new Map(crew.map((member) => [String(member._id), member.dutyStats.flightHoursLast7d]));
  const crewAvailableAt = new Map<string, number>();
  for (const flight of allAssignedFlights) {
    const hours = (flight.scheduledArrival.getTime() - flight.scheduledDeparture.getTime()) / 3600000;
    for (const assigned of flight.crewAssigned) {
      const id = String(assigned.staffId);
      if (!crewHours.has(id)) continue;
      crewHours.set(id, (crewHours.get(id) ?? 0) + hours);
      crewAvailableAt.set(id, flight.scheduledArrival.getTime() + 12 * 60 * 60 * 1000);
    }
  }

  const flightsToCreate: ReturnType<typeof makeFlightDocument>[] = [];
  const scheduleSummaries: string[] = [];
  const tripDurationHours = (route.outboundFlightTimeMin + route.inboundFlightTimeMin) / 60;
  const latestScheduleTime = new Date(simTime.getTime() + 9 * 24 * 60 * 60 * 1000);
  for (let tripIndex = 0; tripIndex < missingRoundTrips; tripIndex += 1) {
    const preferredDeparture = new Date(firstDeparture.getTime() + tripIndex * departureIntervalMs);
    let trip: {
      outboundDeparture: Date;
      outboundArrival: Date;
      returnDeparture: Date;
      returnArrival: Date;
    } | null = null;
    for (let offsetMin = 0; offsetMin <= 6 * 60; offsetMin += 30) {
      const candidateDeparture = new Date(preferredDeparture.getTime() + offsetMin * 60000);
      const candidateArrival = new Date(candidateDeparture.getTime() + route.outboundFlightTimeMin * 60000);
      const candidateReturnDeparture = new Date(candidateArrival.getTime() + crewRestMinutes * 60_000);
      const candidateReturnArrival = new Date(candidateReturnDeparture.getTime() + route.inboundFlightTimeMin * 60000);
      if (
        candidateDeparture > scheduleHorizon ||
        candidateReturnArrival > latestScheduleTime ||
        isInCurfew(origin, candidateDeparture) ||
        isInCurfew(destination, candidateArrival) ||
        isInCurfew(destination, candidateReturnDeparture) ||
        isInCurfew(origin, candidateReturnArrival)
      ) {
        continue;
      }
      const overlapsAircraft = [...allAssignedFlights, ...flightsToCreate].some(
        (flight) =>
          String(flight.aircraftId) === String(aircraft._id) &&
          flight.scheduledDeparture < candidateReturnArrival &&
          flight.scheduledArrival > candidateDeparture
      );
      if (!overlapsAircraft) {
        trip = {
          outboundDeparture: candidateDeparture,
          outboundArrival: candidateArrival,
          returnDeparture: candidateReturnDeparture,
          returnArrival: candidateReturnArrival,
        };
        break;
      }
    }
    if (!trip) {
      return {
        success: false,
        summary: `Could not complete the weekly schedule for ${route.routeCode} within curfew, turnaround, and aircraft-rotation limits. No new flights were activated.`,
        statusCode: 409,
      };
    }

    const selectedCrew: Array<{ staffId: unknown; name: string; role: string }> = [];
    const selectedIds = new Set<string>();
    const shortages: string[] = [];
    for (const role of crewRoles) {
      const eligible = eligibleForInitialFlight(crew, role, aircraft, hub, trip.outboundDeparture)
        .filter((member) => {
          const id = String(member._id);
          return (
            !selectedIds.has(id) &&
            (crewHours.get(id) ?? member.dutyStats.flightHoursLast7d) + tripDurationHours <= 32 &&
            (crewAvailableAt.get(id) ?? 0) <= trip.outboundDeparture.getTime()
          );
        })
        .sort(
          (a, b) =>
            (crewHours.get(String(a._id)) ?? a.dutyStats.flightHoursLast7d) -
            (crewHours.get(String(b._id)) ?? b.dutyStats.flightHoursLast7d)
        )[0];
      if (!eligible) {
        shortages.push(role);
        continue;
      }
      const id = String(eligible._id);
      selectedIds.add(id);
      selectedCrew.push({ staffId: eligible._id, name: eligible.fullName, role: eligible.role });
      crewHours.set(id, (crewHours.get(id) ?? eligible.dutyStats.flightHoursLast7d) + tripDurationHours);
      crewAvailableAt.set(id, trip.returnArrival.getTime() + 12 * 60 * 60 * 1000);
    }
    if (shortages.length) {
      return {
        success: false,
        summary: `Crew gate blocked deployment: qualified rested ${Array.from(new Set(shortages)).join(', ')} are unavailable for rotation ${tripIndex + 1}/${missingRoundTrips}. No new flights were activated; recruitment or roster changes are required.`,
        statusCode: 409,
      };
    }

    flightsToCreate.push(
      makeFlightDocument({
        flightNumber: `TEMP-DEP-${tripIndex}-OUT`,
        route,
        aircraft,
        departure: trip.outboundDeparture,
        arrival: trip.outboundArrival,
        originIata: route.originIata,
        destinationIata: route.destinationIata,
        crew: selectedCrew,
      }),
      makeFlightDocument({
        flightNumber: `TEMP-DEP-${tripIndex}-RET`,
        route,
        aircraft,
        departure: trip.returnDeparture,
        arrival: trip.returnArrival,
        originIata: route.destinationIata,
        destinationIata: route.originIata,
        crew: selectedCrew,
      })
    );
    scheduleSummaries.push(
      `${trip.outboundDeparture.toISOString()} ${route.originIata}-${route.destinationIata} / ${trip.returnDeparture.toISOString()} return`
    );
  }

  const existingFlightCount = await FlightInstance.countDocuments();
  flightsToCreate.forEach((flight, index) => {
    flight.flightNumber = `BH-${500 + existingFlightCount + index + 1}`;
  });
  const flights = await FlightInstance.insertMany(flightsToCreate);
  route.isActive = true;
  await route.save();
  if (!simState.activeHubs.includes(hub)) {
    simState.activeHubs.push(hub);
    await simState.save();
  }

  await recordLedgerEntry({
    actorType: executionMode === 'AI_AGENT' ? 'AI_AGENT' : 'MD',
    actorName: executionMode === 'AI_AGENT' ? 'Bharat Airlines Autopilot' : 'Managing Director & CEO',
    section: 'ROUTES',
    subSection: 'ROUTE_SCHEDULE',
    direction: 'INFO',
    amountINR: 0,
    reason: `${executionMode === 'AI_AGENT' ? 'Autopilot executed' : 'MD approved'} ML deployment ${aircraft.registration} on ${route.routeCode} (${item.inboxCode})`,
    mdDecision: executionMode === 'AI_AGENT' ? 'AUTO_WITHIN_LIMIT' : decision,
    approverLevel: executionMode === 'AI_AGENT' ? 'C_SUITE_AUTO' : 'MD_CEO',
    resultSummary: `Created ${flights.length / 2} rested round-trip rotations (${flights.length} flights) with qualified crew. Forecasts are not revenue guarantees.`,
    referenceModel: 'Aircraft',
    referenceId: String(aircraft._id),
  });

  const coverage = crewRestMinutes === LONGHAUL_CREW_REST_MINUTES
    ? `Each rotation includes a 12-hour crew rest at ${route.destinationIata}.`
    : `Each rotation uses a 75-minute destination turnaround; the assigned crew receives 12 hours of rest after returning to base.`;
  return {
    success: true,
    summary: `${executionMode === 'AI_AGENT' ? 'Autopilot scheduled' : 'Approved'} ${aircraft.registration} deployment on ${route.routeCode}. Added ${flights.length / 2} round trips (${flights.length} flights) with qualified crew. ${coverage}`,
    scheduledRoundTrips: flights.length / 2,
  };
}
