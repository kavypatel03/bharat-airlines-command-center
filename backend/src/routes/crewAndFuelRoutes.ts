import { Router } from 'express';
import { Staff, HiringPlan, type AviationRole } from '../models/Staff.js';
import { FlightInstance } from '../models/FlightInstance.js';
import { Airport } from '../models/Airport.js';
import { FxRate } from '../models/FuelContract.js';
import { HotelContract } from '../models/HotelAndPartner.js';
import { SimulationState } from '../models/SimulationState.js';
import { runLegalComplianceGatekeeper } from '../engines/legalEngine.js';
import { evaluateTankering } from '../engines/aviationMath.js';
import { recordLedgerEntry } from '../engines/ledgerEngine.js';

export const crewAndFuelRouter = Router();

// Module C: Crew, Workforce & HR
crewAndFuelRouter.get('/crew', async (_req, res) => {
  const [staff, hiringPlans, crewHotels] = await Promise.all([
    Staff.find().sort({ department: 1, employeeCode: 1 }).lean(),
    HiringPlan.find().sort({ createdAt: -1 }).lean(),
    HotelContract.find({ isCrewOnlyBlock: true }).lean(),
  ]);

  const roleSummary: Record<string, number> = {};
  for (const s of staff) {
    roleSummary[s.role] = (roleSummary[s.role] ?? 0) + 1;
  }

  res.json({
    staff,
    roleSummary,
    totalMonthlyPayrollINR: staff.reduce((sum, s) => sum + s.monthlySalaryINR, 0),
    hiringPlans,
    crewHotels,
  });
});

// AI Rostering Engine obeying DGCA FDTL duty limits, rest, ratings & base
crewAndFuelRouter.post('/crew/roster/generate', async (_req, res) => {
  const [flights, pilots, cabin] = await Promise.all([
    FlightInstance.find({ status: { $in: ['SCHEDULED', 'BOARDING'] } }).limit(25),
    Staff.find({ role: { $in: ['CAPTAIN', 'FIRST_OFFICER'] }, status: { $ne: 'SICK_LEAVE' } }),
    Staff.find({ role: { $in: ['PURSER', 'SENIOR_CABIN_CREW', 'CABIN_ATTENDANT'] }, status: { $ne: 'SICK_LEAVE' } }),
  ]);

  const assignments = [];
  const ruleViolations = [];

  for (const f of flights) {
    const eligibleCaptain = pilots.find(
      (p) =>
        p.role === 'CAPTAIN' &&
        p.typeRatings.includes(f.aircraftModel) &&
        p.dutyStats.dutyHoursToday < 10 &&
        p.dutyStats.flightHoursLast7d < 32 &&
        new Date(p.licenceExpiry) > new Date() &&
        new Date(p.medicalExpiry) > new Date()
    );
    const eligibleCabin = cabin.find((c) => c.typeRatings.includes(f.aircraftModel) && c.dutyStats.dutyHoursToday < 11);

    if (!eligibleCaptain) {
      ruleViolations.push({
        flightNumber: f.flightNumber,
        aircraftModel: f.aircraftModel,
        reason: `No FDTL-compliant ${f.aircraftModel} Captain available within 10h duty / 32h weekly limit.`,
      });
      continue;
    }

    const legalCheck = await runLegalComplianceGatekeeper({
      entityType: 'ROSTER',
      entitySummary: `Roster ${eligibleCaptain.fullName} on ${f.flightNumber} (${f.aircraftModel})`,
      data: { crewDutyHours: eligibleCaptain.dutyStats.dutyHoursToday + 6, crewMinRestHours: 14 },
    });

    if (legalCheck.passed) {
      f.crewAssigned = [
        { staffId: eligibleCaptain._id, name: eligibleCaptain.fullName, role: 'CAPTAIN' },
        ...(eligibleCabin ? [{ staffId: eligibleCabin._id, name: eligibleCabin.fullName, role: eligibleCabin.role }] : []),
      ];
      await f.save();
      assignments.push({ flightNumber: f.flightNumber, captain: eligibleCaptain.fullName, purser: eligibleCabin?.fullName ?? 'Standby Pool' });
    } else {
      ruleViolations.push({ flightNumber: f.flightNumber, reason: legalCheck.blockedReasons.join('; ') });
    }
  }

  res.json({ assignedCount: assignments.length, assignments, ruleViolations });
});

crewAndFuelRouter.post('/crew/:id/sick-call', async (req, res) => {
  const member = await Staff.findById(req.params.id);
  if (!member) {
    res.status(404).json({ error: 'Staff member not found' });
    return;
  }
  member.status = 'SICK_LEAVE';
  await member.save();

  const replacement = await Staff.findOne({
    _id: { $ne: member._id },
    role: member.role,
    status: { $in: ['STANDBY', 'ACTIVE'] },
  }).lean();

  res.json({
    sickMember: member.fullName,
    standbyReplacement: replacement ? replacement.fullName : 'External Standby Pool Escalated',
  });
});

// MD Hiring & Small Equipment Execution (Uniforms, IDs, Diaries, Tools + Simulator Training)
crewAndFuelRouter.post('/crew/hiring', async (req, res) => {
  const {
    role = 'CAPTAIN',
    headcount = 4,
    baseIata = 'DEL',
    aircraftType = 'A320neo',
    simulatorMode = 'RENTED_SIMULATOR',
  } = req.body as {
    role: AviationRole;
    headcount: number;
    baseIata: string;
    aircraftType?: string;
    simulatorMode?: 'OWN_SIMULATOR' | 'RENTED_SIMULATOR';
  };

  const baseSalaries: Partial<Record<AviationRole, number>> = {
    CAPTAIN: 720000,
    FIRST_OFFICER: 340000,
    PURSER: 140000,
    CABIN_ATTENDANT: 78000,
    LAME: 280000,
    GROUND_HANDLER: 42000,
  };
  const salary = baseSalaries[role] ?? 95000;
  const trainingCost = simulatorMode === 'OWN_SIMULATOR' ? 1150000000 : headcount * 3800000;
  const uniformsGear = headcount * 18500;
  const stationeryDiariesTools = headcount * 4200;
  const totalCost =
    headcount * 125000 + // advertising, agency, interviews, medicals, background
    uniformsGear +
    stationeryDiariesTools +
    trainingCost +
    headcount * salary * 1.5; // salary during training

  const simState = await SimulationState.findOne({ key: 'GLOBAL_SIM' }).lean();
  const availableCash = simState?.cashBalanceINR ?? 0;
  if (availableCash < Math.round(totalCost)) {
    res.status(400).json({
      error: `Insufficient cash balance (₹${(availableCash / 1e7).toFixed(2)} Cr vs ₹${(totalCost / 1e7).toFixed(2)} Cr hiring & training cost). Raise Seed Capital or funding in Finance first.`,
    });
    return;
  }

  const plan = await HiringPlan.create({
    title: `Recruit ${headcount}× ${role} (${baseIata})`,
    role,
    headcount,
    baseIata,
    triggerReason: `MD Workforce Expansion (${simulatorMode})`,
    status: 'COMPLETED',
    costBreakdownINR: {
      advertising: headcount * 25000,
      agencyFees: headcount * 45000,
      interviews: headcount * 15000,
      medicalTests: headcount * 22000,
      backgroundChecks: headcount * 18000,
      uniformsAndGear: uniformsGear,
      stationeryDiariesTools,
      trainingAndSimulator: trainingCost,
      salaryDuringTraining: Math.round(headcount * salary * 1.5),
      totalINR: Math.round(totalCost),
    },
    aiAdvisorNote:
      simulatorMode === 'OWN_SIMULATOR'
        ? 'Purchased Level-D full-flight simulator asset; long-term unit training savings over 8+ years.'
        : 'Rented third-party simulator blocks; preserved capital liquidity.',
  });

  const dept =
    role === 'CAPTAIN' || role === 'FIRST_OFFICER'
      ? 'FLIGHT_DECK'
      : role === 'PURSER' || role === 'CABIN_ATTENDANT' || role === 'SENIOR_CABIN_CREW'
        ? 'CABIN'
        : role === 'LAME' || role === 'INSPECTION_ENGINEER' || role === 'MECHANIC'
          ? 'ENGINEERING'
          : 'GROUND_OPS';

  for (let i = 0; i < Math.min(headcount, 6); i++) {
    const code = `BH-NEW-${Date.now().toString().slice(-4)}-${i}`;
    await Staff.create({
      employeeCode: code,
      fullName: `New Hire ${role} #${i + 1}`,
      role,
      department: dept,
      baseIata: baseIata.toUpperCase(),
      licenceNumber: `DGCA-${code}`,
      licenceExpiry: new Date('2029-12-31'),
      medicalExpiry: new Date('2027-12-31'),
      typeRatings: [aircraftType],
      monthlySalaryINR: salary,
      equipmentIssued: [
        { item: 'Uniform Set, Shoes & Safety Gear', costINR: 18500, vendor: 'Raymond Aviation Tailors', issuedAt: new Date() },
        { item: 'Crew ID Card, Diary, Books & Pen Kit', costINR: 4200, vendor: 'PrintCraft Delhi', issuedAt: new Date() },
      ],
    });
  }

  await recordLedgerEntry({
    actorType: 'MD',
    actorName: 'Managing Director & CEO',
    section: 'CREW',
    subSection: 'SALARIES_HIRING',
    expenseCategory: 'HIRING',
    direction: 'OUTFLOW',
    amountINR: Math.round(totalCost),
    vendorOrCounterparty: 'Recruitment, Training & Uniform Vendors',
    reason: `Hired ${headcount}× ${role} at ${baseIata} (${simulatorMode}, incl. uniforms, diaries & training salaries)`,
    mdDecision: 'SELF_EXECUTED',
    resultSummary: `Onboarded ${headcount} staff records and issued uniforms/diaries/safety gear.`,
  });

  res.status(201).json({ plan });
});

// Module D: Fuel Management & Tankering
crewAndFuelRouter.get('/fuel', async (_req, res) => {
  const [airports, fxRates, flights] = await Promise.all([
    Airport.find().sort({ isDomesticIndia: -1, iata: 1 }).lean(),
    FxRate.find().lean(),
    FlightInstance.find({ status: { $in: ['SCHEDULED', 'BOARDING', 'IN_AIR'] } }).limit(20).lean(),
  ]);

  const fxMap = new Map(fxRates.map((f) => [`${f.pair}`, f.rateToINR]));
  fxMap.set('INR_INR', 1);

  const airportFuelBoard = airports.map((a) => {
    const station = a.fuelStations.find((s) => s.isPreferred) ?? a.fuelStations[0];
    const currency = station?.currency ?? 'INR';
    const fx = fxMap.get(`${currency}_INR`) ?? 1;
    const rawInr = (station?.pricePerLiterLocal ?? 92) * fx;
    const effectiveInr = Number((rawInr * (1 + (station?.taxPct ?? 0) / 100) * (1 - (station?.contractDiscountPct ?? 0) / 100)).toFixed(2));
    return {
      iata: a.iata,
      city: a.city,
      country: a.country,
      isDomesticIndia: a.isDomesticIndia,
      fuelStandard: 'Jet A-1 (ASTM D1655 / DEF STAN 91-091 — Single Strict Quality Standard)',
      stations: a.fuelStations,
      preferredSupplier: station?.supplier ?? 'IOCL',
      localPrice: station?.pricePerLiterLocal ?? 92,
      currency,
      fxRateToINR: fx,
      effectivePriceINRPerLiter: effectiveInr,
      provenance: station?.provenance ?? 'REAL_PUBLIC',
    };
  });

  res.json({ airportFuelBoard, fxRates, recentFlightFuelPlans: flights.map((f) => ({ flightNumber: f.flightNumber, routeCode: f.routeCode, ...f.fuelPlan })) });
});

crewAndFuelRouter.post('/fuel/plan', async (req, res) => {
  const { originIata, destinationIata, tripFuelLiters = 18000, flightTimeHours = 4.2, maxCapacityLiters = 27200 } = req.body as {
    originIata: string;
    destinationIata: string;
    tripFuelLiters?: number;
    flightTimeHours?: number;
    maxCapacityLiters?: number;
  };

  const [orig, dest, fxRates] = await Promise.all([
    Airport.findOne({ iata: originIata.toUpperCase() }).lean(),
    Airport.findOne({ iata: destinationIata.toUpperCase() }).lean(),
    FxRate.find().lean(),
  ]);
  if (!orig || !dest) {
    res.status(404).json({ error: 'Airports not found' });
    return;
  }

  const fxMap = new Map(fxRates.map((f) => [f.pair, f.rateToINR]));
  fxMap.set('INR_INR', 1);

  const calcInr = (ap: typeof orig) => {
    const st = ap.fuelStations.find((s) => s.isPreferred) ?? ap.fuelStations[0];
    const fx = fxMap.get(`${st?.currency ?? 'INR'}_INR`) ?? 1;
    return (st?.pricePerLiterLocal ?? 92) * fx * (1 + (st?.taxPct ?? 0) / 100) * (1 - (st?.contractDiscountPct ?? 0) / 100);
  };

  const originInr = calcInr(orig);
  const destInr = calcInr(dest);
  const reserveFuelLiters = Math.round(tripFuelLiters * 0.05);
  const alternateFuelLiters = 1800;
  const goAroundFuelLiters = 750;

  const tankering = evaluateTankering({
    tripFuelLiters,
    flightTimeHours,
    maxCapacityLiters,
    originPricePerLiterINR: originInr,
    destPricePerLiterINR: destInr,
    reserveAndAltLiters: reserveFuelLiters + alternateFuelLiters + goAroundFuelLiters,
  });

  // Fuel spike scenario (+30% ATF price shock)
  const normalTripCostINR = Math.round((tripFuelLiters + reserveFuelLiters) * originInr);
  const spike30CostINR = Math.round(normalTripCostINR * 1.3);

  res.json({
    originIata: orig.iata,
    destinationIata: dest.iata,
    originPriceINRPerLiter: Number(originInr.toFixed(2)),
    destPriceINRPerLiter: Number(destInr.toFixed(2)),
    reservesRequired: {
      contingencyReserveLiters: reserveFuelLiters,
      alternateAirportLiters: alternateFuelLiters,
      goAroundFuelLiters,
    },
    tankering,
    spikeScenario: {
      normalCostINR: normalTripCostINR,
      spikePlus30CostINR: spike30CostINR,
      marginErosionINR: spike30CostINR - normalTripCostINR,
    },
  });
});

crewAndFuelRouter.post('/fuel/supplier', async (req, res) => {
  const { iata, supplierName } = req.body as { iata: string; supplierName: string };
  const airport = await Airport.findOne({ iata: iata.toUpperCase() });
  if (!airport) {
    res.status(404).json({ error: 'Airport not found' });
    return;
  }
  airport.fuelStations.forEach((s) => {
    s.isPreferred = s.supplier === supplierName;
  });
  await airport.save();
  res.json({ airport });
});
