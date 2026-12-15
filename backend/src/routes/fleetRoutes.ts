import { Router } from 'express';
import { Aircraft } from '../models/Aircraft.js';
import { Staff } from '../models/Staff.js';
import { DecisionInboxItem } from '../models/LegalAndAgent.js';
import { SafetyLog } from '../models/Operations.js';
import { SimulationState } from '../models/SimulationState.js';
import { AIRCRAFT_CATALOG, computeWearMetrics } from '../engines/aviationMath.js';
import { createAircraftDeploymentPlans } from '../engines/fleetDeploymentEngine.js';
import { recordLedgerEntry } from '../engines/ledgerEngine.js';
import { sseBus } from '../utils/sseBus.js';

export const fleetRouter = Router();

fleetRouter.get('/', async (_req, res) => {
  const fleet = await Aircraft.find().sort({ ageYears: 1 }).lean();
  res.json({
    fleet,
    catalog: AIRCRAFT_CATALOG,
    vendorBenchmarks: {
      evidenceStatus: 'UNVERIFIED_SCENARIO_ASSUMPTIONS',
      note: 'These are internal comparison assumptions, not verified vendor bids, product endorsements, or measured passenger results.',
      seatVendors: [
        { name: 'Recaro / Safran reference tier', multiplier: 1.0, note: 'Reference label only; no supplier quote is connected' },
        { name: 'Acro / Jamco reference tier', multiplier: 0.72, note: 'Internal scenario factor only; not a validated saving or comfort score' },
      ],
      ifeVendors: [
        { name: 'Panasonic eX3 reference tier', multiplier: 1.0 },
        { name: 'Safran RAVE / Thales AVANT reference tier', multiplier: 0.68 },
      ],
      financingSources: [
        { name: 'Export credit / IFSC planning assumption', ratePct: 6.8 },
        { name: 'Domestic aviation term-loan planning assumption', ratePct: 10.4 },
      ],
    },
  });
});

fleetRouter.get('/deployment-plans', async (_req, res) => {
  const proposals = await DecisionInboxItem.find({ actionType: 'AIRCRAFT_DEPLOYMENT_PLAN' })
    .sort({ createdAt: -1 })
    .limit(25)
    .lean();
  res.json({ proposals });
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

// Planning estimate only; no supplier quote, purchase order, or real transaction is created here.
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
  const scenarioCashRequirementINR = subtotalBeforeTaxes + taxesGstINR + importDutyINR + deliveryINR + insuranceINR + financingCostINR;

  const needsTypeRating = ratedCaptains < 2 || ratedLames < 1;
  const simulatorBuyINR = 1150000000;
  const simulatorRentPerCohortINR = 48000000;

  res.json({
    modelCode,
    quantity,
    acquisitionMode,
    pricingDisclosure: {
      estimateOnly: true,
      evidenceStatus: 'INTERNAL_SCENARIO_ASSUMPTIONS',
      supplierQuoteAvailable: false,
      currentMarketPriceVerified: false,
      statement:
        'Amounts are generated from internal planning assumptions. This is not an OEM/lessor quote, invoice, offer, or current market valuation. Obtain dated written supplier, tax, financing, and delivery quotes before making a procurement decision.',
    },
    aiFleetAdvisor: {
      recommendedMode: cashBalance < scenarioCashRequirementINR * 2.5 ? 'LEASED' : 'PURCHASED',
      reasoning:
        cashBalance < scenarioCashRequirementINR * 2.5
          ? 'Under this scenario estimate, leasing preserves more modeled cash. This is not a financing recommendation; compare current written offers and a cash-flow forecast.'
          : 'Under this scenario estimate, modeled cash exceeds the purchase threshold. This is not a financing recommendation; compare current written offers and a cash-flow forecast.',
      bestCase12MoProfitINR: Math.round((spec.category === 'WIDEBODY' ? 420000000 : 190000000) * quantity),
      worstCase12MoProfitINR: Math.round((spec.category === 'WIDEBODY' ? -240000000 : -95000000) * quantity),
      forecastBasis: 'INTERNAL_SCENARIO_NOT_A_MARKET_FORECAST',
    },
    aiInteriorAdvisor: {
      benchmark: 'Supplier product references only; no operator specification or test result is connected',
      suggestion:
        'Compare cabin layouts and equipment using current written supplier bids, aircraft compatibility approvals, certification costs, and independently measured passenger requirements. No quote, validated saving, or comfort score is available in this estimate.',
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
    planningEstimate: {
      baseAircraftINR: acquisitionMode === 'LEASED' ? spec.monthlyLeaseINR * 3 * quantity : airframeBaseINR,
      enginesINR: acquisitionMode === 'LEASED' ? 0 : enginesINR,
      seatsAndCoversINR: seatsCustomINR,
      lightingIfeGalleyINR,
      taxesGstINR,
      importDutyINR,
      deliveryINR,
      insuranceINR,
      financingCostINR,
      scenarioCashRequirementINR,
      monthlyLeaseOngoingINR: acquisitionMode === 'LEASED' ? spec.monthlyLeaseINR * quantity : 0,
    },
    scenarioCostReview: {
      evidenceStatus: 'UNVERIFIED_SCENARIO_COMPARISON',
      topCostDrivers: [
        acquisitionMode === 'LEASED' ? 'Cabin customization and IFE planning assumptions' : 'Aircraft and engine planning assumptions',
        'Unverified tax, delivery, insurance, and financing assumptions',
      ],
      cheaperVendorAlternatives: [
        {
          item: 'Cabin Seats & Covers',
          currentVendor: 'Unspecified internal assumption',
          suggestedVendor: 'Unverified alternative scenario; obtain supplier bids',
          estSavingINR: Math.round(seatsCustomINR * 0.24),
        },
        {
          item: 'IFE & Cabin Mood Lighting',
          currentVendor: 'Unspecified internal assumption',
          suggestedVendor: 'Unverified alternative scenario; obtain supplier bids',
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
        vendorName: 'No supplier selected - internal scenario record only',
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
            { item: 'Seats & Lighting', currentVendor: 'Internal scenario assumption', suggestedVendor: 'Unverified alternative scenario', estSavingINR: Math.round(customizationsPerPlane * 0.22) },
          ],
          reviewedBy: 'AI scenario analysis; not a procurement or invoice review',
        },
      },
    });
    acquiredPlanes.push(ac);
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
    vendorOrCounterparty: 'Internal scenario ledger - no external supplier',
    reason: `Scenario record for ${quantity}× ${modelCode} (${acquisitionMode}) at ${hubIata}; no aircraft order or payment was made`,
    aiAdviceShown: {
      agentName: 'Devendra Rao (AI Fleet Advisor)',
      recommendation: `Internal scenario comparison (${useCheaperVendors ? 'alternate factor applied' : 'base factor applied'}); no vendor selected`,
    },
    mdDecision: aiAdviceFollowed ? 'APPROVED' : 'CHANGED',
    resultSummary: `Added scenario aircraft ${acquiredPlanes.map((p) => p.registration).join(', ')}; no aircraft was ordered, delivered, or entered into a real fleet.`,
  });

  const deploymentPlans = await createAircraftDeploymentPlans(
    acquiredPlanes,
    hubIata,
    simState?.simTime ?? new Date()
  );
  res.status(201).json({
    acquiredPlanes,
    deploymentPlans,
    totalOutflowINR,
    executionMode: 'SCENARIO_ONLY',
    realPurchaseExecuted: false,
    statement: 'This action changes only this application’s scenario records and simulated ledger; it does not place an order or move real money.',
  });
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
  const lostRevenueEst = groundDays * 2800000;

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
    engineerName: engineerName?.trim() || 'Scenario-only record; no engineer sign-off',
    inspectorName: inspectorName?.trim() || 'Scenario-only record; no inspector sign-off',
    licenceNumber: 'NOT_A_REAL_LICENCE',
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
    description: `${checkType} scenario event recorded. No actual maintenance, inspection, or airworthiness certification was performed.`,
    signedOffBy: engineerName?.trim() || 'Scenario-only record; no engineer sign-off',
    inspectorLicence: 'NOT_A_REAL_LICENCE',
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
    vendorOrCounterparty: 'Internal scenario ledger - no MRO supplier',
    reason: `${checkType} maintenance scenario event for ${aircraft.registration} (modelled ground opportunity loss ₹${(lostRevenueEst / 1e5).toFixed(1)}L)`,
    mdDecision: 'SELF_EXECUTED',
    resultSummary: `${aircraft.registration} scenario status was updated; no real airworthiness certification or return-to-service release was issued.`,
  });

  sseBus.emit('flight.updated', { aircraftRegistration: aircraft.registration, status: aircraft.status });
  res.json({
    aircraft,
    lostRevenueEstINR: lostRevenueEst,
    executionMode: 'SCENARIO_ONLY',
    realMaintenancePerformed: false,
    airworthinessCertificationIssued: false,
  });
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
    proceedsINR = Math.round(aircraft.currentValuationINR * 0.08);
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
    vendorOrCounterparty: 'Internal scenario ledger - no external buyer or provider',
    reason: `Scenario disposition for ${aircraft.registration} (${aircraft.ageYears} yrs): ${action}; no sale, lease, or conversion occurred`,
    mdDecision: 'SELF_EXECUTED',
    resultSummary: `Scenario status updated to ${newStatus}; no real sale, lease, conversion, invoice, or payment occurred.`,
  });

  res.json({
    aircraft,
    proceedsINR,
    action,
    executionMode: 'SCENARIO_ONLY',
    realTransactionExecuted: false,
  });
});
