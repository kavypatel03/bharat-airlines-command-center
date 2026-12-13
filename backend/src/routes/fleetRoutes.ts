import { Router } from 'express';
import { Aircraft } from '../models/Aircraft.js';
import { Staff, HiringPlan } from '../models/Staff.js';
import { SafetyLog } from '../models/Operations.js';
import { SimulationState } from '../models/SimulationState.js';
import { AIRCRAFT_CATALOG, computeWearMetrics } from '../engines/aviationMath.js';
import { recordLedgerEntry } from '../engines/ledgerEngine.js';
import { sseBus } from '../utils/sseBus.js';

export const fleetRouter = Router();

fleetRouter.get('/', async (_req, res) => {
  const fleet = await Aircraft.find().sort({ ageYears: 1 }).lean();
  res.json({
    fleet,
    catalog: AIRCRAFT_CATALOG,
    vendorBenchmarks: {
      seatVendors: [
        { name: 'Recaro / Safran Flagship (Emirates/SIA Tier)', multiplier: 1.0, note: 'Benchmark cabin prestige' },
        { name: 'Acro / Jamco Value Ergonomic (AI Interior Recommended)', multiplier: 0.72, note: '93% passenger comfort score at 28% lower CapEx' },
      ],
      ifeVendors: [
        { name: 'Panasonic eX3 Flagship', multiplier: 1.0 },
        { name: 'Safran RAVE / Thales AVANT Lite (AI Recommended)', multiplier: 0.68 },
      ],
      financingSources: [
        { name: 'Export Credit / GIFT City IFSC Lease', ratePct: 6.8 },
        { name: 'Standard Domestic Aviation Term Loan', ratePct: 10.4 },
      ],
    },
  });
});

fleetRouter.get('/:id', async (req, res) => {
  const aircraft = await Aircraft.findById(req.params.id).lean();
  if (!aircraft) {
    res.status(404).json({ error: 'Aircraft not found' });
    return;
  }
  const safetyLogs = await SafetyLog.find({ aircraftRegistration: aircraft.registration }).sort({ occurredAt: -1 }).limit(20).lean();
  res.json({ aircraft, safetyLogs });
});

// AI Fleet Advisor + Emirates/SIA Interior Advisor + Type Rating Check + Itemized Invoice Preview
fleetRouter.post('/advisor-quote', async (req, res) => {
  const {
    modelCode,
    quantity = 1,
    acquisitionMode = 'LEASED',
    interiorTier = 'BHARAT_BENCHMARK',
    useCheaperVendors = false,
  } = req.body as {
    modelCode: keyof typeof AIRCRAFT_CATALOG;
    quantity?: number;
    acquisitionMode?: 'PURCHASED' | 'LEASED' | 'USED';
    interiorTier?: 'EMIRATES_SIA_BENCHMARK' | 'BHARAT_BENCHMARK' | 'VALUE_ECONOMY';
    useCheaperVendors?: boolean;
  };

  const spec = AIRCRAFT_CATALOG[modelCode];
  if (!spec) {
    res.status(400).json({ error: 'Unknown aircraft model' });
    return;
  }

  const [simState, ratedCaptains, ratedLames] = await Promise.all([
    SimulationState.findOne({ key: 'GLOBAL_SIM' }).lean(),
    Staff.countDocuments({ role: 'CAPTAIN', typeRatings: modelCode }),
    Staff.countDocuments({ role: 'LAME', typeRatings: modelCode }),
  ]);

  const cashBalance = simState?.cashBalanceINR ?? 0;
  const baseUnitPrice = acquisitionMode === 'USED' ? Math.round(spec.listPriceINR * 0.42) : spec.listPriceINR;
  const enginesINR = Math.round(baseUnitPrice * 0.19) * quantity;
  const airframeBaseINR = Math.round(baseUnitPrice * 0.81) * quantity;

  const interiorMultiplier =
    interiorTier === 'EMIRATES_SIA_BENCHMARK' ? 1.0 : interiorTier === 'BHARAT_BENCHMARK' ? 0.78 : 0.62;
  const vendorDiscount = useCheaperVendors ? 0.82 : 1.0;

  const seatsCustomINR = Math.round((spec.category === 'WIDEBODY' ? 680000000 : 210000000) * interiorMultiplier * vendorDiscount) * quantity;
  const lightingIfeGalleyINR = Math.round((spec.category === 'WIDEBODY' ? 420000000 : 125000000) * interiorMultiplier * vendorDiscount) * quantity;
  const customizationsINR = seatsCustomINR + lightingIfeGalleyINR;

  const subtotalBeforeTaxes = acquisitionMode === 'LEASED' ? spec.monthlyLeaseINR * 3 * quantity + customizationsINR : airframeBaseINR + enginesINR + customizationsINR;
  const taxesGstINR = Math.round(subtotalBeforeTaxes * 0.05);
  const importDutyINR = acquisitionMode === 'LEASED' ? 0 : Math.round(subtotalBeforeTaxes * 0.025);
  const deliveryINR = 28000000 * quantity;
  const insuranceINR = Math.round(subtotalBeforeTaxes * 0.012);
  const financingCostINR = acquisitionMode === 'PURCHASED' ? Math.round(subtotalBeforeTaxes * 0.065) : 18000000 * quantity;
  const totalInvoiceINR = subtotalBeforeTaxes + taxesGstINR + importDutyINR + deliveryINR + insuranceINR + financingCostINR;

  const needsTypeRating = ratedCaptains < 2 || ratedLames < 1;
  const simulatorBuyINR = 1150000000; // ₹115 Cr Level-D full-flight simulator
  const simulatorRentPerCohortINR = 48000000; // ₹4.8 Cr rented sim blocks

  res.json({
    modelCode,
    quantity,
    acquisitionMode,
    aiFleetAdvisor: {
      recommendedMode: cashBalance < totalInvoiceINR * 2.5 ? 'LEASED' : 'LEASED',
      reasoning:
        cashBalance < totalInvoiceINR * 2.5
          ? `Leasing preserves ₹${((airframeBaseINR + enginesINR) / 1e7).toFixed(0)} Cr cash liquidity; real international startup carriers lease 75-85% of widebodies.`
          : 'Cash reserves can fund outright purchase, though operating lease protects balance sheet against demand shocks.',
      bestCase12MoProfitINR: Math.round((spec.category === 'WIDEBODY' ? 420000000 : 190000000) * quantity),
      worstCase12MoProfitINR: Math.round((spec.category === 'WIDEBODY' ? -240000000 : -95000000) * quantity),
    },
    aiInteriorAdvisor: {
      benchmark: 'Emirates B777/A380 & Singapore Airlines A350',
      suggestion: `Use Acro/Recaro lightweight seats + Safran RAVE wireless/seatback IFE + warm ivory leatherette with gold stitching. Saves ₹${Math.round((seatsCustomINR + lightingIfeGalleyINR) * 0.22 / 1e7)} Cr per order while retaining >92% comfort rating.`,
    },
    typeRatingAssessment: {
      needsTypeRating,
      ratedCaptainsInFleet: ratedCaptains,
      ratedEngineersInFleet: ratedLames,
      simulatorBuyVsRent: {
        buySimulatorINR: simulatorBuyINR,
        rentSimulatorINR: simulatorRentPerCohortINR,
        trainingSalariesDuring45DaysINR: 18500000,
        recommendation: quantity >= 6 ? 'BUY_OR_GIFT_CITY_JV' : 'RENT_SIMULATOR_TIME',
      },
    },
    invoicePreview: {
      baseAircraftINR: acquisitionMode === 'LEASED' ? spec.monthlyLeaseINR * 3 * quantity : airframeBaseINR,
      enginesINR: acquisitionMode === 'LEASED' ? 0 : enginesINR,
      seatsAndCoversINR: seatsCustomINR,
      lightingIfeGalleyINR,
      taxesGstINR,
      importDutyINR,
      deliveryINR,
      insuranceINR,
      financingCostINR,
      totalInvoiceINR,
      monthlyLeaseOngoingINR: acquisitionMode === 'LEASED' ? spec.monthlyLeaseINR * quantity : 0,
    },
    aiInvoiceReviewer: {
      topCostDrivers: [
        acquisitionMode === 'LEASED' ? 'Cabin Customizations & IFE Integration (61% of upfront cash)' : 'Airframe + Engines (74% of invoice)',
        'Taxes, Import Duty & Delivery Financing (9-14%)',
      ],
      cheaperVendorAlternatives: [
        {
          item: 'Cabin Seats & Covers',
          currentVendor: 'Flagship OEM Direct',
          suggestedVendor: 'Acro / Expliseat + Indian Aviation Upholstery Partner',
          estSavingINR: Math.round(seatsCustomINR * 0.24),
        },
        {
          item: 'IFE & Cabin Mood Lighting',
          currentVendor: 'Legacy Tier-1 IFE',
          suggestedVendor: 'GIFT City Modular IFE + LED Retrofit',
          estSavingINR: Math.round(lightingIfeGalleyINR * 0.28),
        },
      ],
    },
  });
});

// MD Executes Buy/Lease/Used Acquisition (MD decides, AI only advised!)
fleetRouter.post('/acquire', async (req, res) => {
  const {
    modelCode,
    quantity = 1,
    acquisitionMode = 'LEASED',
    hubIata = 'DEL',
    customLayout,
    useCheaperVendors = false,
    aiAdviceFollowed = true,
  } = req.body as {
    modelCode: keyof typeof AIRCRAFT_CATALOG;
    quantity?: number;
    acquisitionMode?: 'PURCHASED' | 'LEASED' | 'USED';
    hubIata?: string;
    customLayout?: Record<string, unknown>;
    useCheaperVendors?: boolean;
    aiAdviceFollowed?: boolean;
  };

  const spec = AIRCRAFT_CATALOG[modelCode];
  if (!spec) {
    res.status(400).json({ error: 'Invalid aircraft model' });
    return;
  }

  const baseUnitPrice = acquisitionMode === 'USED' ? Math.round(spec.listPriceINR * 0.42) : spec.listPriceINR;
  const vendorFactor = useCheaperVendors ? 0.82 : 1.0;
  const customizationsPerPlane = Math.round((spec.category === 'WIDEBODY' ? 920000000 : 285000000) * vendorFactor);
  const upfrontPerPlane =
    acquisitionMode === 'LEASED'
      ? spec.monthlyLeaseINR * 3 + customizationsPerPlane + 28000000
      : Math.round(baseUnitPrice * 1.075) + customizationsPerPlane + 28000000;
  const totalOutflowINR = upfrontPerPlane * quantity;

  const simState = await SimulationState.findOne({ key: 'GLOBAL_SIM' }).lean();
  const currentCash = simState?.cashBalanceINR ?? 0;
  if (currentCash < totalOutflowINR) {
    res.status(400).json({
      error: `Insufficient cash balance (₹${(currentCash / 1e7).toFixed(2)} Cr available vs ₹${(totalOutflowINR / 1e7).toFixed(2)} Cr required). Raise Seed Capital or apply for an AI Bank Loan in Finance first.`,
    });
    return;
  }

  const existingCount = await Aircraft.countDocuments();
  const acquiredPlanes = [];

  for (let i = 0; i < quantity; i++) {
    const suffix = String.fromCharCode(65 + ((existingCount + i) % 26)) + String.fromCharCode(72 + ((existingCount + i) % 15));
    const registration = `VT-B${suffix}`;
    const layout = (customLayout as typeof spec.defaultLayout) ?? spec.defaultLayout;
    const totalSeats = layout.economy.seats + layout.premiumEconomy.seats + layout.business.seats;
    const age = acquisitionMode === 'USED' ? 8.5 : 0.1;

    const ac = await Aircraft.create({
      registration,
      modelCode: spec.modelCode,
      manufacturer: spec.manufacturer,
      category: spec.category,
      seatLayout: layout,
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
      currentLocationIata: hubIata.toUpperCase(),
      status: 'ACTIVE',
      ageYears: age,
      invoiceSummary: {
        vendorName: useCheaperVendors ? `${spec.manufacturer} + Value Tier-2 Cabin Vendors` : `${spec.manufacturer} + Flagship Cabin Vendors`,
        baseAircraftINR: acquisitionMode === 'LEASED' ? spec.monthlyLeaseINR * 3 : Math.round(baseUnitPrice * 0.81),
        enginesINR: acquisitionMode === 'LEASED' ? 0 : Math.round(baseUnitPrice * 0.19),
        customizationsINR: customizationsPerPlane,
        taxesGstINR: Math.round(upfrontPerPlane * 0.05),
        importDutyINR: acquisitionMode === 'LEASED' ? 0 : Math.round(upfrontPerPlane * 0.025),
        deliveryINR: 28000000,
        insuranceINR: Math.round(upfrontPerPlane * 0.012),
        financingCostINR: 18000000,
        totalINR: upfrontPerPlane,
        aiInvoiceReview: {
          topCostDrivers: ['Airframe/Lease Deposit', 'Custom 3-Class Cabin & IFE'],
          cheaperVendorsSuggested: [
            { item: 'Seats & Lighting', currentVendor: 'Flagship OEM', suggestedVendor: 'Acro + GIFT City Modular IFE', estSavingINR: Math.round(customizationsPerPlane * 0.22) },
          ],
          reviewedBy: 'Tanvi Gokhale (AI Invoice Reviewer)',
        },
      },
    });
    acquiredPlanes.push(ac);
  }

  // Check if type rating training is needed for new fleet type
  const ratedCaptains = await Staff.countDocuments({ role: 'CAPTAIN', typeRatings: modelCode });
  let hiringPlanTriggered = null;
  if (ratedCaptains < 2) {
    hiringPlanTriggered = await HiringPlan.create({
      title: `${modelCode} Type-Rating Training & Crew Cover Plan`,
      role: 'CAPTAIN',
      headcount: 4 * quantity,
      baseIata: hubIata,
      triggerReason: `New ${modelCode} acquisition (${acquiredPlanes.map((p) => p.registration).join(', ')}) requires rated flight crew & LAME certification.`,
      status: 'PENDING_MD_APPROVAL',
      costBreakdownINR: {
        advertising: 250000,
        agencyFees: 600000,
        interviews: 150000,
        medicalTests: 180000,
        backgroundChecks: 120000,
        uniformsAndGear: 240000,
        stationeryDiariesTools: 45000,
        trainingAndSimulator: 48000000,
        salaryDuringTraining: 18500000,
        totalINR: 68085000,
      },
      aiAdvisorNote: 'Renting Level-D simulator slots saves ₹110 Cr upfront compared to buying a simulator outright for small sub-fleets.',
    });
  }

  await recordLedgerEntry({
    actorType: 'MD',
    actorName: 'Managing Director & CEO',
    section: 'FLEET',
    subSection: acquisitionMode === 'LEASED' ? 'LEASES' : 'AIRCRAFT_PURCHASES',
    expenseCategory: 'AIRCRAFT_PURCHASE_LEASE',
    direction: 'OUTFLOW',
    amountINR: totalOutflowINR,
    taxINR: Math.round(totalOutflowINR * 0.05),
    vendorOrCounterparty: `${spec.manufacturer} Commercial Aviation`,
    reason: `MD acquired ${quantity}× ${modelCode} (${acquisitionMode}) stationed at ${hubIata}`,
    aiAdviceShown: {
      agentName: 'Devendra Rao (AI Fleet Advisor)',
      recommendation: `Lease or optimize vendor package (${useCheaperVendors ? 'Value Vendors Applied' : 'Standard OEM'})`,
    },
    mdDecision: aiAdviceFollowed ? 'APPROVED' : 'CHANGED',
    resultSummary: `Added ${acquiredPlanes.map((p) => p.registration).join(', ')} to active fleet.`,
  });

  res.status(201).json({ acquiredPlanes, hiringPlanTriggered, totalOutflowINR });
});

// Schedule / Perform Maintenance Check (Daily, Weekly, A, C, D, or Fault Clear)
fleetRouter.post('/:id/check', async (req, res) => {
  const { checkType, engineerName, inspectorName, partsCostINR = 180000, laborCostINR = 95000 } = req.body as {
    checkType: 'DAILY' | 'WEEKLY' | 'A_CHECK' | 'C_CHECK' | 'D_CHECK' | 'FAULT_REPAIR';
    engineerName?: string;
    inspectorName?: string;
    partsCostINR?: number;
    laborCostINR?: number;
  };
  const aircraft = await Aircraft.findById(req.params.id);
  if (!aircraft) {
    res.status(404).json({ error: 'Aircraft not found' });
    return;
  }

  const simState = await SimulationState.findOne({ key: 'GLOBAL_SIM' }).lean();
  const simTime = simState?.simTime ?? new Date();
  const groundDays = checkType === 'D_CHECK' ? 32 : checkType === 'C_CHECK' ? 16 : checkType === 'A_CHECK' ? 1 : 0;
  const lostRevenueEst = groundDays * 2800000; // Realistic lost widebody/narrowbody revenue while grounded

  if (checkType === 'DAILY') aircraft.maintenance.lastDailyCheckSimDate = simTime.toISOString().slice(0, 10);
  if (checkType === 'WEEKLY') aircraft.maintenance.hoursSinceWeeklyCheck = 0;
  if (checkType === 'A_CHECK') aircraft.maintenance.hoursSinceACheck = 0;
  if (checkType === 'C_CHECK') aircraft.maintenance.lastCCheckSimDate = simTime;
  if (checkType === 'D_CHECK') aircraft.maintenance.lastDCheckSimDate = simTime;
  if (checkType === 'FAULT_REPAIR') {
    aircraft.maintenance.openDefects.forEach((d) => {
      d.resolved = true;
    });
  }

  aircraft.status = 'ACTIVE';
  aircraft.maintenance.lostRevenueDuringGroundINR += lostRevenueEst;
  aircraft.maintenance.signOffLog.push({
    checkType,
    engineerName: engineerName ?? 'Er. Rajeshwar Rao (LAME)',
    inspectorName: inspectorName ?? 'Er. Kunal Verma (DGCA CAR-145 Inspector)',
    licenceNumber: 'DGCA-AME-88412',
    costPartsINR: partsCostINR,
    costLaborINR: laborCostINR,
    completedAt: simTime,
  });

  // Wear reset partially on heavy checks
  const wear = computeWearMetrics({
    baseFuelBurnLitersPerHr: aircraft.baseFuelBurnLitersPerHr,
    baseMaintCostPerHrINR: aircraft.baseMaintCostPerHrINR,
    purchasePriceINR: aircraft.purchasePriceINR,
    ageYears: aircraft.ageYears,
    totalFlightHours: aircraft.totalFlightHours,
    totalCycles: aircraft.totalCycles,
    category: aircraft.category,
  });
  aircraft.currentFuelBurnLitersPerHr = wear.currentFuelBurnLitersPerHr;
  await aircraft.save();

  await SafetyLog.create({
    eventCode: `SAF-CHK-${Date.now()}`,
    aircraftRegistration: aircraft.registration,
    category: 'CHECK_SIGNOFF',
    severity: 'INFO',
    description: `${checkType} completed and certified airworthy under DGCA CAR-145.`,
    signedOffBy: engineerName ?? 'Er. Rajeshwar Rao',
    inspectorLicence: 'DGCA-AME-88412',
    blockedDispatch: false,
    occurredAt: simTime,
  });

  const totalCost = partsCostINR + laborCostINR;
  await recordLedgerEntry({
    actorType: 'MD',
    actorName: 'Managing Director & CEO',
    section: 'FLEET',
    subSection: 'OPERATING_EXPENSES',
    expenseCategory: 'ENGINES_SPARES',
    direction: 'OUTFLOW',
    amountINR: totalCost,
    vendorOrCounterparty: 'Bharat Airlines MRO Hangar',
    reason: `${checkType} maintenance sign-off for ${aircraft.registration} (Est. ground opportunity loss ₹${(lostRevenueEst / 1e5).toFixed(1)}L)`,
    mdDecision: 'SELF_EXECUTED',
    resultSummary: `${aircraft.registration} certified airworthy and returned to ACTIVE status.`,
  });

  sseBus.emit('flight.updated', { aircraftRegistration: aircraft.registration, status: aircraft.status });
  res.json({ aircraft, lostRevenueEstINR: lostRevenueEst });
});

// Retirement / Resale / Cargo Conversion / Lease-Out (DGCA aging rule)
fleetRouter.post('/:id/retire', async (req, res) => {
  const { action } = req.body as { action: 'SELL' | 'LEASE_OUT' | 'CARGO_CONVERT' | 'RETIRE_PARTS' };
  const aircraft = await Aircraft.findById(req.params.id);
  if (!aircraft) {
    res.status(404).json({ error: 'Aircraft not found' });
    return;
  }

  let proceedsINR = 0;
  let newStatus: typeof aircraft.status = 'RETIRED';
  if (action === 'SELL') {
    proceedsINR = aircraft.currentValuationINR;
    newStatus = 'RETIRED';
  } else if (action === 'RETIRE_PARTS') {
    proceedsINR = Math.round(aircraft.currentValuationINR * 0.45);
    newStatus = 'RETIRED';
  } else if (action === 'LEASE_OUT') {
    proceedsINR = Math.round(aircraft.currentValuationINR * 0.08); // Upfront lease security deposit
    newStatus = 'LEASED_OUT';
  } else if (action === 'CARGO_CONVERT') {
    proceedsINR = 0;
    newStatus = 'CARGO_CONVERTED';
  }

  aircraft.status = newStatus;
  await aircraft.save();

  await recordLedgerEntry({
    actorType: 'MD',
    actorName: 'Managing Director & CEO',
    section: 'FLEET',
    subSection: 'FLEET_DECISION',
    direction: proceedsINR > 0 ? 'INFLOW' : 'OUTFLOW',
    amountINR: proceedsINR > 0 ? proceedsINR : 450000000,
    vendorOrCounterparty: action === 'CARGO_CONVERT' ? 'P2F Freighter Conversion Facility' : 'Global Secondary Aviation Market',
    reason: `Aircraft ${aircraft.registration} (${aircraft.ageYears} yrs) end-of-life decision: ${action}`,
    mdDecision: 'SELF_EXECUTED',
    resultSummary: `Sale/disposition invoice processed: ${action} (${newStatus}).`,
  });

  res.json({ aircraft, proceedsINR, action });
});
