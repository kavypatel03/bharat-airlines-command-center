import bcrypt from 'bcryptjs';
import { Airport } from '../models/Airport.js';
import { Aircraft } from '../models/Aircraft.js';
import { Route } from '../models/Route.js';
import { FlightInstance } from '../models/FlightInstance.js';
import { Staff } from '../models/Staff.js';
import { FxRate } from '../models/FuelContract.js';
import { HotelContract, PartnerChannel, CorporateAccount, SharedBusBatch } from '../models/HotelAndPartner.js';
import { Caterer } from '../models/Operations.js';
import { AiAgentProfile, DecisionInboxItem } from '../models/LegalAndAgent.js';
import { SimulationState } from '../models/SimulationState.js';
import { User } from '../models/User.js';
import { AuditLedger } from '../models/AuditLedger.js';
import { Booking } from '../models/Booking.js';
import { LoanApplication, ExpenseRecord, EquityOrIpo } from '../models/Finance.js';
import { HiringPlan } from '../models/Staff.js';
import { SafetyLog, PassengerCareCase } from '../models/Operations.js';
import { LegalCheckLog, BoardroomMeeting } from '../models/LegalAndAgent.js';
import { AIRCRAFT_CATALOG, greatCircleKm, computeBlockTimeMin, computeWearMetrics } from '../engines/aviationMath.js';
import { AGENT_SEED_ROSTER } from '../engines/aiOrchestratorEngine.js';
import { env, logger } from '../config/env.js';

export type SimulationSeedMode = 'SCRATCH' | 'BENCHMARK';

const DEVELOPMENT_MD_PASSWORD = 'Bharat@2026';
const MD_EMAIL = 'md@bharatairlines.in';

function getProductionInitialMdPassword(): string {
  const password = env.initialMdPassword;
  if (!password || password.length < 16) {
    throw new Error('Set MD_INITIAL_PASSWORD to a unique password of at least 16 characters before production initialization.');
  }
  return password;
}

async function ensureManagingDirectorAccount() {
  const user = await User.findOne({ role: 'MD' });
  if (user) {
    if (env.nodeEnv === 'production' && (await bcrypt.compare(DEVELOPMENT_MD_PASSWORD, user.passwordHash))) {
      user.passwordHash = await bcrypt.hash(getProductionInitialMdPassword(), 12);
      await user.save();
      logger.warn('Replaced the known development MD password with MD_INITIAL_PASSWORD.');
    }
    return;
  }

  const password = env.nodeEnv === 'production' ? getProductionInitialMdPassword() : DEVELOPMENT_MD_PASSWORD;
  await User.create({
    email: MD_EMAIL,
    passwordHash: await bcrypt.hash(password, env.nodeEnv === 'production' ? 12 : 10),
    fullName: 'Managing Director & CEO',
    role: 'MD',
    preferredLanguage: 'en',
    homeCity: 'Delhi',
  });
}

export async function seedDatabaseIfEmpty(force = false, mode: SimulationSeedMode = 'SCRATCH') {
  const [existingState, latestLedgerEntry] = await Promise.all([
    SimulationState.findOne({ key: 'GLOBAL_SIM' }),
    AuditLedger.findOne().sort({ entryNumber: -1 }).select('entryNumber').lean(),
  ]);
  if (existingState && !force) {
    await ensureManagingDirectorAccount();
    await Promise.all(
      AGENT_SEED_ROSTER.map((agent) =>
        AiAgentProfile.updateOne(
          { agentId: agent.agentId },
          {
            $setOnInsert: {
              ...agent,
              status: 'ACTIVE',
              lastActivitySummary: 'Monitoring airline KPIs.',
              activityLog: [],
            },
          },
          { upsert: true }
        )
      )
    );
    return { seeded: false, message: 'Database already initialized' };
  }

  const isScratch = mode === 'SCRATCH';

  if (force) {
    await Promise.all([
      Airport.deleteMany({}),
      Aircraft.deleteMany({}),
      Route.deleteMany({}),
      FlightInstance.deleteMany({}),
      Staff.deleteMany({}),
      FxRate.deleteMany({}),
      HotelContract.deleteMany({}),
      PartnerChannel.deleteMany({}),
      CorporateAccount.deleteMany({}),
      SharedBusBatch.deleteMany({}),
      Caterer.deleteMany({}),
      AiAgentProfile.deleteMany({}),
      DecisionInboxItem.deleteMany({}),
      SimulationState.deleteMany({}),
      User.deleteMany({}),
      Booking.deleteMany({}),
      LoanApplication.deleteMany({}),
      ExpenseRecord.deleteMany({}),
      EquityOrIpo.deleteMany({}),
      HiringPlan.deleteMany({}),
      SafetyLog.deleteMany({}),
      PassengerCareCase.deleteMany({}),
      LegalCheckLog.deleteMany({}),
      BoardroomMeeting.deleteMany({}),
    ]);
  }

  const baseSimTime = new Date();
  const baseSimDate = baseSimTime.toISOString().slice(0, 10);
  const baseSimMonth = baseSimDate.slice(0, 7);
  const futureTravelDate = new Date(baseSimTime.getTime() + 2 * 24 * 60 * 60 * 1000)
    .toISOString()
    .slice(0, 10);
  const previousInvoiceMonth = new Date(Date.UTC(baseSimTime.getUTCFullYear(), baseSimTime.getUTCMonth() - 1, 1))
    .toISOString()
    .slice(0, 7);
  const wearHistoryStart = new Date(Date.UTC(baseSimTime.getUTCFullYear(), baseSimTime.getUTCMonth() - 6, 1))
    .toISOString()
    .slice(0, 10);

  await SimulationState.create({
    key: 'GLOBAL_SIM',
    simTime: baseSimTime,
    speedMode: 'REALTIME',
    tickCount: 1,
    startingCapitalINR: isScratch ? 0 : 25000000000,
    companyFoundedAt: existingState?.companyFoundedAt ?? baseSimTime,
    mdMonthlySalaryINR: existingState?.mdMonthlySalaryINR ?? 0,
    lastPayrollMonth: baseSimMonth,
    ledgerStartEntryNumber: latestLedgerEntry?.entryNumber ?? existingState?.ledgerStartEntryNumber ?? 0,
    cashBalanceINR: isScratch ? 0 : 18450000000,
    totalRevenueINR: isScratch ? 0 : 482000000,
    totalExpenseINR: isScratch ? 0 : 391000000,
    minimumCashWarningINR: isScratch ? 0 : 1500000000,
    activeHubs: isScratch ? [] : ['DEL', 'BOM', 'BLR'],
    hubChangesThisYear: 0,
    lastHubChangeYear: baseSimTime.getUTCFullYear(),
    lastDailyTickDate: baseSimDate,
    lastMonthlyTickMonth: baseSimMonth,
    autopilotEnabled: isScratch,
  });

  // 1. FX Rates
  await FxRate.insertMany([
    { pair: 'AED_INR', rateToINR: 23.15, source: 'RBI Reference Rate', provenance: 'REAL_PUBLIC' },
    { pair: 'USD_INR', rateToINR: 84.95, source: 'RBI Reference Rate', provenance: 'REAL_PUBLIC' },
    { pair: 'EUR_INR', rateToINR: 89.4, source: 'ECB / RBI Reference', provenance: 'REAL_PUBLIC' },
    { pair: 'GBP_INR', rateToINR: 107.6, source: 'BOE / RBI Reference', provenance: 'REAL_PUBLIC' },
    { pair: 'SGD_INR', rateToINR: 63.2, source: 'MAS Reference', provenance: 'REAL_PUBLIC' },
    { pair: 'AUD_INR', rateToINR: 54.8, source: 'RBA Reference', provenance: 'REAL_PUBLIC' },
  ]);

  // 2. Airports (Hubs + Feeders + Key International Stations)
  const airportSeeds = [
    {
      iata: 'DEL',
      icao: 'VIDP',
      name: 'Indira Gandhi International Airport',
      city: 'Delhi',
      country: 'India',
      countryCode: 'IN',
      lat: 28.5562,
      lon: 77.1,
      isHubEligible: true,
      isDomesticIndia: true,
      maxSlotsPerHour: 36,
      usedSlotsPerHour: 24,
      landingFeeWidebodyINR: 265000,
      landingFeeNarrowbodyINR: 105000,
      mctMinutes: 90,
      transitVisaRules: { indianPassportAirsideFree: true, cityTourVisaFreeOrEvisa: true, note: 'Domestic hub — full city access.' },
      fuelStations: [
        { supplier: 'IndianOil Aviation (IOCL)', pricePerLiterLocal: 94.1, currency: 'INR', taxPct: 11, deliveryFeeINR: 12000, contractDiscountPct: 2.5, isPreferred: true, provenance: 'REAL_PUBLIC' },
        { supplier: 'Bharat Petroleum Aviation (BPCL)', pricePerLiterLocal: 94.8, currency: 'INR', taxPct: 11, deliveryFeeINR: 13500, contractDiscountPct: 1.5, isPreferred: false, provenance: 'REAL_PUBLIC' },
      ],
      gseInventory: { pushbackTugs: 7, baggageTrucks: 12, passengerStairs: 8, cateringTrucks: 6, fuelBowsers: 7 },
      weatherProfile: { dominantRisk: 'WINTER_FOG', currentCondition: 'Shallow Winter Fog (CAT-III Ops)', visibilityMeters: 950, windKnots: 6, tempCelsius: 11, delayRiskPct: 28, provenance: 'REAL_PUBLIC' },
    },
    {
      iata: 'BOM',
      icao: 'VABB',
      name: 'Chhatrapati Shivaji Maharaj International Airport',
      city: 'Mumbai',
      country: 'India',
      countryCode: 'IN',
      lat: 19.0896,
      lon: 72.8656,
      isHubEligible: true,
      isDomesticIndia: true,
      maxSlotsPerHour: 32,
      usedSlotsPerHour: 26,
      landingFeeWidebodyINR: 278000,
      landingFeeNarrowbodyINR: 112000,
      mctMinutes: 90,
      transitVisaRules: { indianPassportAirsideFree: true, cityTourVisaFreeOrEvisa: true, note: 'Domestic hub — full city access.' },
      fuelStations: [
        { supplier: 'Hindustan Petroleum (HPCL)', pricePerLiterLocal: 88.9, currency: 'INR', taxPct: 11, deliveryFeeINR: 11500, contractDiscountPct: 2.8, isPreferred: true, provenance: 'REAL_PUBLIC' },
        { supplier: 'IndianOil Aviation (IOCL)', pricePerLiterLocal: 89.4, currency: 'INR', taxPct: 11, deliveryFeeINR: 12000, contractDiscountPct: 2.0, isPreferred: false, provenance: 'REAL_PUBLIC' },
      ],
      gseInventory: { pushbackTugs: 6, baggageTrucks: 10, passengerStairs: 7, cateringTrucks: 5, fuelBowsers: 6 },
      weatherProfile: { dominantRisk: 'MONSOON_SQUALL', currentCondition: 'Coastal Haze / Clear', visibilityMeters: 6000, windKnots: 12, tempCelsius: 28, delayRiskPct: 8, provenance: 'REAL_PUBLIC' },
    },
    {
      iata: 'BLR',
      icao: 'VOBL',
      name: 'Kempegowda International Airport',
      city: 'Bengaluru',
      country: 'India',
      countryCode: 'IN',
      lat: 13.1986,
      lon: 77.7066,
      isHubEligible: true,
      isDomesticIndia: true,
      maxSlotsPerHour: 28,
      usedSlotsPerHour: 15,
      landingFeeWidebodyINR: 235000,
      landingFeeNarrowbodyINR: 92000,
      mctMinutes: 75,
      transitVisaRules: { indianPassportAirsideFree: true, cityTourVisaFreeOrEvisa: true, note: 'Tech hub T2 seamless connections.' },
      fuelStations: [
        { supplier: 'Bharat Petroleum Aviation (BPCL)', pricePerLiterLocal: 91.2, currency: 'INR', taxPct: 11, deliveryFeeINR: 10500, contractDiscountPct: 2.2, isPreferred: true, provenance: 'REAL_PUBLIC' },
      ],
      gseInventory: { pushbackTugs: 5, baggageTrucks: 8, passengerStairs: 6, cateringTrucks: 4, fuelBowsers: 5 },
      weatherProfile: { dominantRisk: 'CLEAR', currentCondition: 'Pleasant Clear Sky', visibilityMeters: 9000, windKnots: 8, tempCelsius: 23, delayRiskPct: 3, provenance: 'REAL_PUBLIC' },
    },
    {
      iata: 'HYD',
      icao: 'VOHS',
      name: 'Rajiv Gandhi International Airport',
      city: 'Hyderabad',
      country: 'India',
      countryCode: 'IN',
      lat: 17.2403,
      lon: 78.4294,
      isHubEligible: true,
      isDomesticIndia: true,
      maxSlotsPerHour: 26,
      usedSlotsPerHour: 11,
      landingFeeWidebodyINR: 225000,
      landingFeeNarrowbodyINR: 89000,
      mctMinutes: 75,
      fuelStations: [
        { supplier: 'IndianOil Aviation (IOCL)', pricePerLiterLocal: 96.4, currency: 'INR', taxPct: 11, deliveryFeeINR: 10500, contractDiscountPct: 2.0, isPreferred: true, provenance: 'REAL_PUBLIC' },
      ],
      weatherProfile: { dominantRisk: 'CLEAR', currentCondition: 'Clear Visibility', visibilityMeters: 9500, windKnots: 7, tempCelsius: 25, delayRiskPct: 2, provenance: 'REAL_PUBLIC' },
    },
    {
      iata: 'AMD',
      icao: 'VAAH',
      name: 'Sardar Vallabhbhai Patel International Airport',
      city: 'Ahmedabad',
      country: 'India',
      countryCode: 'IN',
      lat: 23.0734,
      lon: 72.6266,
      isHubEligible: false,
      isDomesticIndia: true,
      maxSlotsPerHour: 22,
      usedSlotsPerHour: 13,
      landingFeeWidebodyINR: 215000,
      landingFeeNarrowbodyINR: 86000,
      mctMinutes: 65,
      fuelStations: [
        { supplier: 'IndianOil Aviation (IOCL)', pricePerLiterLocal: 92.6, currency: 'INR', taxPct: 11, deliveryFeeINR: 9500, contractDiscountPct: 2.0, isPreferred: true, provenance: 'REAL_PUBLIC' },
      ],
      weatherProfile: { dominantRisk: 'CLEAR', currentCondition: 'Crisp Gujarat Morning', visibilityMeters: 8500, windKnots: 7, tempCelsius: 22, delayRiskPct: 3, provenance: 'REAL_PUBLIC' },
    },
    {
      iata: 'DXB',
      icao: 'OMDB',
      name: 'Dubai International Airport',
      city: 'Dubai',
      country: 'United Arab Emirates',
      countryCode: 'AE',
      lat: 25.2532,
      lon: 55.3657,
      timezoneOffsetMin: 240,
      isHubEligible: false,
      isDomesticIndia: false,
      maxSlotsPerHour: 34,
      usedSlotsPerHour: 29,
      landingFeeWidebodyINR: 310000,
      landingFeeNarrowbodyINR: 132000,
      mctMinutes: 90,
      transitVisaRules: { indianPassportAirsideFree: true, cityTourVisaFreeOrEvisa: true, note: 'Dubai 48h/96h transit visa & e-visa on arrival for eligible passports.' },
      fuelStations: [
        { supplier: 'ENOC Aviation Jet A-1', pricePerLiterLocal: 2.74, currency: 'AED', taxPct: 0, deliveryFeeINR: 8000, contractDiscountPct: 3.0, isPreferred: true, provenance: 'SIMULATED' },
      ],
      weatherProfile: { dominantRisk: 'SANDSTORM_HEAT', currentCondition: 'Dry Desert Clear', visibilityMeters: 9000, windKnots: 11, tempCelsius: 26, delayRiskPct: 6, provenance: 'SIMULATED' },
    },
    {
      iata: 'SIN',
      icao: 'WSSS',
      name: 'Singapore Changi Airport',
      city: 'Singapore',
      country: 'Singapore',
      countryCode: 'SG',
      lat: 1.3644,
      lon: 103.9915,
      timezoneOffsetMin: 480,
      isHubEligible: false,
      isDomesticIndia: false,
      maxSlotsPerHour: 36,
      usedSlotsPerHour: 24,
      landingFeeWidebodyINR: 325000,
      landingFeeNarrowbodyINR: 138000,
      mctMinutes: 60,
      transitVisaRules: { indianPassportAirsideFree: true, cityTourVisaFreeOrEvisa: true, note: 'Free Singapore City Tour available if e-Visa / VFTF criteria met.' },
      fuelStations: [
        { supplier: 'Shell Aviation Changi', pricePerLiterLocal: 1.19, currency: 'SGD', taxPct: 0, deliveryFeeINR: 9000, contractDiscountPct: 2.2, isPreferred: true, provenance: 'SIMULATED' },
      ],
      weatherProfile: { dominantRisk: 'CROSSWIND_STORM', currentCondition: 'Tropical Passing Showers', visibilityMeters: 7500, windKnots: 10, tempCelsius: 29, delayRiskPct: 7, provenance: 'SIMULATED' },
    },
    {
      iata: 'LHR',
      icao: 'EGLL',
      name: 'London Heathrow Airport',
      city: 'London',
      country: 'United Kingdom',
      countryCode: 'GB',
      lat: 51.47,
      lon: -0.4543,
      timezoneOffsetMin: 0,
      curfewStartUtcHour: 23,
      curfewEndUtcHour: 5,
      isHubEligible: false,
      isDomesticIndia: false,
      maxSlotsPerHour: 42,
      usedSlotsPerHour: 40,
      landingFeeWidebodyINR: 540000,
      landingFeeNarrowbodyINR: 290000,
      mctMinutes: 90,
      transitVisaRules: { indianPassportAirsideFree: false, cityTourVisaFreeOrEvisa: false, note: 'UK Direct Airside Transit Visa (DATV) rules apply unless holding valid UK/US/Schengen visa.' },
      fuelStations: [
        { supplier: 'Air BP Heathrow', pricePerLiterLocal: 0.78, currency: 'GBP', taxPct: 0, deliveryFeeINR: 15000, contractDiscountPct: 1.5, isPreferred: true, provenance: 'SIMULATED' },
      ],
      weatherProfile: { dominantRisk: 'CROSSWIND_STORM', currentCondition: 'Overcast Brisk Crosswind', visibilityMeters: 4800, windKnots: 19, tempCelsius: 7, delayRiskPct: 14, provenance: 'SIMULATED' },
    },
    {
      iata: 'FRA',
      icao: 'EDDF',
      name: 'Frankfurt Airport',
      city: 'Frankfurt',
      country: 'Germany',
      countryCode: 'DE',
      lat: 50.0379,
      lon: 8.5622,
      timezoneOffsetMin: 60,
      curfewStartUtcHour: 22,
      curfewEndUtcHour: 4,
      isHubEligible: false,
      isDomesticIndia: false,
      maxSlotsPerHour: 38,
      usedSlotsPerHour: 31,
      landingFeeWidebodyINR: 470000,
      landingFeeNarrowbodyINR: 240000,
      mctMinutes: 75,
      transitVisaRules: { indianPassportAirsideFree: true, cityTourVisaFreeOrEvisa: false, note: 'Airside sterile transit without Schengen visa with valid onward UK/US/CA/JP visa or airport transit check.' },
      fuelStations: [
        { supplier: 'TotalEnergies Aviation FRA', pricePerLiterLocal: 0.89, currency: 'EUR', taxPct: 0, deliveryFeeINR: 14000, contractDiscountPct: 1.8, isPreferred: true, provenance: 'SIMULATED' },
      ],
      weatherProfile: { dominantRisk: 'CROSSWIND_STORM', currentCondition: 'Cold Winter Mist', visibilityMeters: 3800, windKnots: 14, tempCelsius: 4, delayRiskPct: 12, provenance: 'SIMULATED' },
    },
    {
      iata: 'SYD',
      icao: 'YSSY',
      name: 'Sydney Kingsford Smith Airport',
      city: 'Sydney',
      country: 'Australia',
      countryCode: 'AU',
      lat: -33.9399,
      lon: 151.1753,
      timezoneOffsetMin: 660,
      curfewStartUtcHour: 12,
      curfewEndUtcHour: 19,
      isHubEligible: false,
      isDomesticIndia: false,
      maxSlotsPerHour: 30,
      usedSlotsPerHour: 22,
      landingFeeWidebodyINR: 420000,
      landingFeeNarrowbodyINR: 210000,
      mctMinutes: 90,
      transitVisaRules: { indianPassportAirsideFree: true, cityTourVisaFreeOrEvisa: false, note: 'Airside transit up to 8h; Australian ETA/visa needed to exit terminal.' },
      fuelStations: [
        { supplier: 'Ampol Aviation Sydney', pricePerLiterLocal: 1.38, currency: 'AUD', taxPct: 0, deliveryFeeINR: 13000, contractDiscountPct: 1.5, isPreferred: true, provenance: 'SIMULATED' },
      ],
      weatherProfile: { dominantRisk: 'CLEAR', currentCondition: 'Coastal Breeze Clear', visibilityMeters: 10000, windKnots: 13, tempCelsius: 24, delayRiskPct: 4, provenance: 'SIMULATED' },
    },
    {
      iata: 'MAA',
      icao: 'VOMM',
      name: 'Chennai International Airport',
      city: 'Chennai',
      country: 'India',
      countryCode: 'IN',
      lat: 12.9941,
      lon: 80.1709,
      isHubEligible: false,
      isDomesticIndia: true,
      maxSlotsPerHour: 24,
      usedSlotsPerHour: 14,
      landingFeeWidebodyINR: 220000,
      landingFeeNarrowbodyINR: 88000,
      mctMinutes: 75,
      fuelStations: [
        { supplier: 'IndianOil Aviation (IOCL)', pricePerLiterLocal: 93.4, currency: 'INR', taxPct: 11, deliveryFeeINR: 10000, contractDiscountPct: 2.0, isPreferred: true, provenance: 'REAL_PUBLIC' },
      ],
      weatherProfile: { dominantRisk: 'CROSSWIND_STORM', currentCondition: 'Coastal Humid Breeze', visibilityMeters: 8500, windKnots: 11, tempCelsius: 30, delayRiskPct: 5, provenance: 'REAL_PUBLIC' },
    },
    {
      iata: 'CCU',
      icao: 'VECC',
      name: 'Netaji Subhas Chandra Bose International Airport',
      city: 'Kolkata',
      country: 'India',
      countryCode: 'IN',
      lat: 22.6547,
      lon: 88.4467,
      isHubEligible: false,
      isDomesticIndia: true,
      maxSlotsPerHour: 24,
      usedSlotsPerHour: 13,
      landingFeeWidebodyINR: 218000,
      landingFeeNarrowbodyINR: 87000,
      mctMinutes: 75,
      fuelStations: [
        { supplier: 'Bharat Petroleum Aviation (BPCL)', pricePerLiterLocal: 95.1, currency: 'INR', taxPct: 11, deliveryFeeINR: 10500, contractDiscountPct: 1.8, isPreferred: true, provenance: 'REAL_PUBLIC' },
      ],
      weatherProfile: { dominantRisk: 'MONSOON_SQUALL', currentCondition: 'Light River Haze', visibilityMeters: 7000, windKnots: 8, tempCelsius: 26, delayRiskPct: 7, provenance: 'REAL_PUBLIC' },
    },
    {
      iata: 'DOH',
      icao: 'OTHH',
      name: 'Hamad International Airport',
      city: 'Doha',
      country: 'Qatar',
      countryCode: 'QA',
      lat: 25.2731,
      lon: 51.6081,
      timezoneOffsetMin: 180,
      isHubEligible: false,
      isDomesticIndia: false,
      maxSlotsPerHour: 34,
      usedSlotsPerHour: 24,
      landingFeeWidebodyINR: 295000,
      landingFeeNarrowbodyINR: 128000,
      mctMinutes: 75,
      fuelStations: [
        { supplier: 'QJet Aviation Fuel', pricePerLiterLocal: 0.72, currency: 'USD', taxPct: 0, deliveryFeeINR: 8500, contractDiscountPct: 2.5, isPreferred: true, provenance: 'SIMULATED' },
      ],
      weatherProfile: { dominantRisk: 'SANDSTORM_HEAT', currentCondition: 'Clear Desert Sky', visibilityMeters: 9500, windKnots: 10, tempCelsius: 25, delayRiskPct: 4, provenance: 'SIMULATED' },
    },
    {
      iata: 'BKK',
      icao: 'VTBS',
      name: 'Suvarnabhumi Airport',
      city: 'Bangkok',
      country: 'Thailand',
      countryCode: 'TH',
      lat: 13.69,
      lon: 100.7501,
      timezoneOffsetMin: 420,
      isHubEligible: false,
      isDomesticIndia: false,
      maxSlotsPerHour: 36,
      usedSlotsPerHour: 26,
      landingFeeWidebodyINR: 268000,
      landingFeeNarrowbodyINR: 118000,
      mctMinutes: 75,
      fuelStations: [
        { supplier: 'PTT Aviation BKK', pricePerLiterLocal: 0.79, currency: 'USD', taxPct: 0, deliveryFeeINR: 9500, contractDiscountPct: 2.0, isPreferred: true, provenance: 'SIMULATED' },
      ],
      weatherProfile: { dominantRisk: 'CLEAR', currentCondition: 'Warm Tropical Clear', visibilityMeters: 9000, windKnots: 9, tempCelsius: 31, delayRiskPct: 5, provenance: 'SIMULATED' },
    },
  ];
  const createdAirports = await Airport.insertMany(airportSeeds);
  const airportByIata = new Map(createdAirports.map((a) => [a.iata, a]));

  // 3. Fleet (0 planes on SCRATCH Day-0 start; 6 starter planes only in BENCHMARK mode)
  const fleetSpecs: Array<{
    reg: string;
    model: keyof typeof AIRCRAFT_CATALOG;
    mode: 'PURCHASED' | 'LEASED' | 'USED';
    loc: string;
    age: number;
    hours: number;
    cycles: number;
  }> = isScratch
    ? []
    : [
        { reg: 'VT-BHA', model: 'B787-9', mode: 'LEASED', loc: 'DEL', age: 1.8, hours: 6850, cycles: 1120 },
        { reg: 'VT-BHB', model: 'A350-900', mode: 'LEASED', loc: 'BOM', age: 0.9, hours: 3200, cycles: 480 },
        { reg: 'VT-BHC', model: 'A321XLR', mode: 'PURCHASED', loc: 'BLR', age: 1.2, hours: 4100, cycles: 1450 },
        { reg: 'VT-BHD', model: 'A320neo', mode: 'LEASED', loc: 'AMD', age: 3.1, hours: 10900, cycles: 5400 },
        { reg: 'VT-BHE', model: 'B737 MAX 8', mode: 'LEASED', loc: 'DEL', age: 2.5, hours: 8400, cycles: 3900 },
        { reg: 'VT-BHF', model: 'A320neo', mode: 'USED', loc: 'BOM', age: 20.4, hours: 54200, cycles: 28900 },
      ];

  const createdFleet = [];
  for (const item of fleetSpecs) {
    const spec = AIRCRAFT_CATALOG[item.model];
    const totalSeats = spec.defaultLayout.economy.seats + spec.defaultLayout.premiumEconomy.seats + spec.defaultLayout.business.seats;
    const wear = computeWearMetrics({
      baseFuelBurnLitersPerHr: spec.baseFuelBurnLitersPerHr,
      baseMaintCostPerHrINR: spec.baseMaintCostPerHrINR,
      purchasePriceINR: spec.listPriceINR,
      ageYears: item.age,
      totalFlightHours: item.hours,
      totalCycles: item.cycles,
      category: spec.category,
    });

    const ac = await Aircraft.create({
      registration: item.reg,
      modelCode: spec.modelCode,
      manufacturer: spec.manufacturer,
      category: spec.category,
      seatLayout: spec.defaultLayout,
      totalSeats,
      mtowKg: spec.mtowKg,
      maxRangeKm: spec.maxRangeKm,
      fuelCapacityLiters: spec.fuelCapacityLiters,
      baseFuelBurnLitersPerHr: spec.baseFuelBurnLitersPerHr,
      currentFuelBurnLitersPerHr: wear.currentFuelBurnLitersPerHr,
      baseMaintCostPerHrINR: spec.baseMaintCostPerHrINR,
      currentMaintCostPerHrINR: wear.currentMaintCostPerHrINR,
      cruiseSpeedKmh: spec.cruiseSpeedKmh,
      engineType: spec.engineType,
      acquisitionMode: item.mode,
      purchaseDate: new Date(Date.now() - item.age * 365.25 * 86400000),
      purchasePriceINR: item.mode === 'USED' ? Math.round(spec.listPriceINR * 0.28) : spec.listPriceINR,
      currentValuationINR: wear.currentValuationINR,
      monthlyLeaseINR: item.mode === 'LEASED' ? spec.monthlyLeaseINR : 0,
      currentLocationIata: item.loc,
      status: 'ACTIVE',
      totalFlightHours: item.hours,
      totalCycles: item.cycles,
      ageYears: item.age,
      retirementAgeYears: 20,
      wearHistory: [
        { simDate: wearHistoryStart, hours: Math.max(0, item.hours - 1200), cycles: Math.max(0, item.cycles - 400), fuelBurnLitersPerHr: spec.baseFuelBurnLitersPerHr, maintCostPerHrINR: spec.baseMaintCostPerHrINR, valuationINR: Math.round(wear.currentValuationINR * 1.05) },
        { simDate: baseSimDate, hours: item.hours, cycles: item.cycles, fuelBurnLitersPerHr: wear.currentFuelBurnLitersPerHr, maintCostPerHrINR: wear.currentMaintCostPerHrINR, valuationINR: wear.currentValuationINR },
      ],
    });
    createdFleet.push(ac);
  }

  // 4. Routes (including Emirates 3:45 AM vs Bharat 4:00 AM AMD-DXB competitor benchmark!)
  const routeConfigs = [
    {
      origin: 'AMD',
      dest: 'DXB',
      models: ['A320neo', 'B737 MAX 8', 'A321XLR'],
      isDomestic: false,
      bank: 'NIGHT_INTL_BANK' as const,
      eco: 13800,
      pe: 24500,
      biz: 54000,
      localPax: 410,
      connPax: 140,
      competitors: [
        { airline: 'Emirates', flightNumber: 'EK541', departureTimeLocal: '03:45', arrivalTimeLocal: '05:35', aircraft: 'B777-300ER', stops: 0, fareMinINR: 15900, fareMaxINR: 23500, serviceRating: 4.8, provenance: 'SIMULATED' as const },
        { airline: 'IndiGo', flightNumber: '6E1475', departureTimeLocal: '02:15', arrivalTimeLocal: '04:05', aircraft: 'A320neo', stops: 0, fareMinINR: 12900, fareMaxINR: 18400, serviceRating: 4.0, provenance: 'SIMULATED' as const },
      ],
      partners: [{ partnerAirline: 'IndiGo Interline', partnerRoute: 'RJA-AMD / BHJ-AMD', connectionHubIata: 'AMD', partnerAddonFareINR: 2800, minConnectionMin: 75 }],
    },
    {
      origin: 'DEL',
      dest: 'LHR',
      models: ['B787-9', 'A350-900'],
      isDomestic: false,
      bank: 'NIGHT_INTL_BANK' as const,
      eco: 34500,
      pe: 68000,
      biz: 148000,
      localPax: 620,
      connPax: 290,
      competitors: [
        { airline: 'British Airways', flightNumber: 'BA256', departureTimeLocal: '01:55', arrivalTimeLocal: '06:35', aircraft: 'A350-1000', stops: 0, fareMinINR: 38900, fareMaxINR: 56000, serviceRating: 4.4, provenance: 'SIMULATED' as const },
        { airline: 'Air India', flightNumber: 'AI161', departureTimeLocal: '02:45', arrivalTimeLocal: '07:20', aircraft: 'A350-900', stops: 0, fareMinINR: 35800, fareMaxINR: 52000, serviceRating: 4.2, provenance: 'SIMULATED' as const },
      ],
      partners: [{ partnerAirline: 'Akasa Interline', partnerRoute: 'JAI-DEL / LKO-DEL', connectionHubIata: 'DEL', partnerAddonFareINR: 3200, minConnectionMin: 90 }],
    },
    {
      origin: 'BOM',
      dest: 'FRA',
      models: ['A350-900', 'B787-9'],
      isDomestic: false,
      bank: 'NIGHT_INTL_BANK' as const,
      eco: 33200,
      pe: 64500,
      biz: 142000,
      localPax: 460,
      connPax: 310,
      competitors: [
        { airline: 'Lufthansa', flightNumber: 'LH757', departureTimeLocal: '02:50', arrivalTimeLocal: '07:35', aircraft: 'B747-8', stops: 0, fareMinINR: 37500, fareMaxINR: 55000, serviceRating: 4.5, provenance: 'SIMULATED' as const },
      ],
      partners: [{ partnerAirline: 'IndiGo Interline', partnerRoute: 'PNQ-BOM / GOI-BOM', connectionHubIata: 'BOM', partnerAddonFareINR: 2600, minConnectionMin: 90 }],
    },
    {
      origin: 'DEL',
      dest: 'SIN',
      models: ['A321XLR', 'B787-9', 'A350-900'],
      isDomestic: false,
      bank: 'NIGHT_INTL_BANK' as const,
      eco: 19800,
      pe: 38500,
      biz: 86000,
      localPax: 510,
      connPax: 260,
      competitors: [
        { airline: 'Singapore Airlines', flightNumber: 'SQ403', departureTimeLocal: '21:50', arrivalTimeLocal: '06:00', aircraft: 'A350-900', stops: 0, fareMinINR: 23400, fareMaxINR: 35000, serviceRating: 4.9, provenance: 'SIMULATED' as const },
      ],
      partners: [{ partnerAirline: 'Akasa Interline', partnerRoute: 'ATQ-DEL', connectionHubIata: 'DEL', partnerAddonFareINR: 3100, minConnectionMin: 90 }],
    },
    {
      origin: 'BLR',
      dest: 'SIN',
      models: ['A321XLR', 'A320neo', 'B787-9'],
      isDomestic: false,
      bank: 'MORNING_BANK' as const,
      eco: 16800,
      pe: 32000,
      biz: 72000,
      localPax: 440,
      connPax: 185,
      competitors: [
        { airline: 'Singapore Airlines', flightNumber: 'SQ509', departureTimeLocal: '23:10', arrivalTimeLocal: '06:15', aircraft: 'B787-10', stops: 0, fareMinINR: 19500, fareMaxINR: 29000, serviceRating: 4.9, provenance: 'SIMULATED' as const },
      ],
      partners: [{ partnerAirline: 'IndiGo Interline', partnerRoute: 'COK-BLR / HYD-BLR', connectionHubIata: 'BLR', partnerAddonFareINR: 2900, minConnectionMin: 75 }],
    },
    {
      origin: 'BOM',
      dest: 'DXB',
      models: ['A320neo', 'B737 MAX 8', 'B787-9'],
      isDomestic: false,
      bank: 'MIDDAY_BANK' as const,
      eco: 12400,
      pe: 22900,
      biz: 51000,
      localPax: 680,
      connPax: 210,
      competitors: [
        { airline: 'Emirates', flightNumber: 'EK501', departureTimeLocal: '04:30', arrivalTimeLocal: '06:15', aircraft: 'A380-800', stops: 0, fareMinINR: 14800, fareMaxINR: 21900, serviceRating: 4.8, provenance: 'SIMULATED' as const },
      ],
      partners: [],
    },
    {
      origin: 'DEL',
      dest: 'SYD',
      models: ['B787-9', 'A350-900'],
      isDomestic: false,
      bank: 'NIGHT_INTL_BANK' as const,
      eco: 44800,
      pe: 86000,
      biz: 188000,
      localPax: 295,
      connPax: 245,
      competitors: [
        { airline: 'Qantas', flightNumber: 'QF70', departureTimeLocal: '19:45', arrivalTimeLocal: '12:55', aircraft: 'A330-300', stops: 0, fareMinINR: 49500, fareMaxINR: 72000, serviceRating: 4.5, provenance: 'SIMULATED' as const },
      ],
      partners: [],
    },
    {
      origin: 'AMD',
      dest: 'DEL',
      models: ['A320neo', 'B737 MAX 8'],
      isDomestic: true,
      bank: 'MORNING_BANK' as const,
      eco: 4600,
      pe: 8400,
      biz: 18500,
      localPax: 520,
      connPax: 280,
      competitors: [
        { airline: 'IndiGo', flightNumber: '6E2108', departureTimeLocal: '07:10', arrivalTimeLocal: '08:55', aircraft: 'A321neo', stops: 0, fareMinINR: 4950, fareMaxINR: 7800, serviceRating: 4.1, provenance: 'SIMULATED' as const },
      ],
      partners: [],
    },
    {
      origin: 'DEL',
      dest: 'BOM',
      models: ['A320neo', 'B737 MAX 8', 'A321XLR'],
      isDomestic: true,
      bank: 'MIDDAY_BANK' as const,
      eco: 5400,
      pe: 9800,
      biz: 21500,
      localPax: 890,
      connPax: 310,
      competitors: [
        { airline: 'Air India', flightNumber: 'AI887', departureTimeLocal: '08:00', arrivalTimeLocal: '10:15', aircraft: 'A320neo', stops: 0, fareMinINR: 5800, fareMaxINR: 9400, serviceRating: 4.2, provenance: 'SIMULATED' as const },
      ],
      partners: [],
    },
    {
      origin: 'BOM',
      dest: 'DEL',
      models: ['A320neo', 'B737 MAX 8', 'A321XLR'],
      isDomestic: true,
      bank: 'MORNING_BANK' as const,
      eco: 5500,
      pe: 9900,
      biz: 21800,
      localPax: 920,
      connPax: 340,
      competitors: [
        { airline: 'IndiGo', flightNumber: '6E651', departureTimeLocal: '07:30', arrivalTimeLocal: '09:45', aircraft: 'A321neo', stops: 0, fareMinINR: 5750, fareMaxINR: 9200, serviceRating: 4.1, provenance: 'SIMULATED' as const },
      ],
      partners: [],
    },
    {
      origin: 'HYD',
      dest: 'DXB',
      models: ['A320neo', 'A321XLR', 'B737 MAX 8'],
      isDomestic: false,
      bank: 'NIGHT_INTL_BANK' as const,
      eco: 14200,
      pe: 25500,
      biz: 56000,
      localPax: 480,
      connPax: 160,
      competitors: [
        { airline: 'Emirates', flightNumber: 'EK527', departureTimeLocal: '04:15', arrivalTimeLocal: '06:30', aircraft: 'B777-300ER', stops: 0, fareMinINR: 16200, fareMaxINR: 24500, serviceRating: 4.8, provenance: 'SIMULATED' as const },
      ],
      partners: [],
    },
    {
      origin: 'MAA',
      dest: 'SIN',
      models: ['A320neo', 'A321XLR'],
      isDomestic: false,
      bank: 'NIGHT_INTL_BANK' as const,
      eco: 15800,
      pe: 29500,
      biz: 66000,
      localPax: 430,
      connPax: 150,
      competitors: [
        { airline: 'Singapore Airlines', flightNumber: 'SQ529', departureTimeLocal: '23:15', arrivalTimeLocal: '06:00', aircraft: 'A350-900', stops: 0, fareMinINR: 18500, fareMaxINR: 27900, serviceRating: 4.9, provenance: 'SIMULATED' as const },
      ],
      partners: [],
    },
  ];

  const createdRoutes = [];
  for (const rc of routeConfigs) {
    const orig = airportByIata.get(rc.origin)!;
    const dest = airportByIata.get(rc.dest)!;
    const dist = greatCircleKm(orig.lat, orig.lon, dest.lat, dest.lon);
    const outMin = computeBlockTimeMin(dist, 860, orig.lon, dest.lon);
    const inMin = computeBlockTimeMin(dist, 860, dest.lon, orig.lon);
    const route = await Route.create({
      routeCode: `${rc.origin}-${rc.dest}`,
      originIata: rc.origin,
      destinationIata: rc.dest,
      distanceKm: dist,
      outboundFlightTimeMin: outMin,
      inboundFlightTimeMin: inMin,
      allowedAircraftModels: rc.models,
      isDomesticFeeder: rc.isDomestic,
      isInternational: !rc.isDomestic,
      isActive: !isScratch,
      recommendedHubIata: ['DEL', 'BOM', 'BLR'].includes(rc.origin) ? rc.origin : 'DEL',
      bankWave: rc.bank,
      competitors: rc.competitors,
      partnerInterlineOptions: rc.partners,
      demandProfile: {
        localDailyDemandPax: rc.localPax,
        connectingDailyDemandPax: rc.connPax,
        avgMarketFareINR: rc.eco * 1.15,
        seasonalityPeakMonths: [4, 5, 11, 12],
        provenance: 'SIMULATED',
      },
      baseFaresINR: { economy: rc.eco, premiumEconomy: rc.pe, business: rc.biz },
    });
    createdRoutes.push(route);
  }

  // 5. Workforce across ALL real aviation roles
  const staffSeeds = [
    { code: 'BH-PLT-001', name: 'Capt. Vikramaditya Rathore', role: 'CAPTAIN', dept: 'FLIGHT_DECK', base: 'DEL', ratings: ['B787-9', 'A350-900'], salary: 740000 },
    { code: 'BH-PLT-002', name: 'Capt. Sneha Deshpande', role: 'CAPTAIN', dept: 'FLIGHT_DECK', base: 'BOM', ratings: ['A350-900', 'A320neo'], salary: 720000 },
    { code: 'BH-PLT-003', name: 'Capt. Harshvardhan Jadeja', role: 'CAPTAIN', dept: 'FLIGHT_DECK', base: 'AMD', ratings: ['A320neo', 'A321XLR', 'B737 MAX 8'], salary: 610000 },
    { code: 'BH-FO-004', name: 'FO Aarav Mehta', role: 'FIRST_OFFICER', dept: 'FLIGHT_DECK', base: 'DEL', ratings: ['B787-9', 'A320neo'], salary: 340000 },
    { code: 'BH-FO-005', name: 'FO Zoya Khan', role: 'FIRST_OFFICER', dept: 'FLIGHT_DECK', base: 'BLR', ratings: ['A321XLR', 'A320neo'], salary: 335000 },
    { code: 'BH-CAB-006', name: 'Neha Kulkarni', role: 'PURSER', dept: 'CABIN', base: 'DEL', ratings: ['B787-9', 'A350-900', 'A320neo'], salary: 145000 },
    { code: 'BH-CAB-007', name: 'Riya Patel', role: 'SENIOR_CABIN_CREW', dept: 'CABIN', base: 'AMD', ratings: ['A320neo', 'B737 MAX 8'], salary: 105000 },
    { code: 'BH-CAB-008', name: 'Anjali Menon', role: 'CABIN_ATTENDANT', dept: 'CABIN', base: 'BLR', ratings: ['A321XLR', 'A320neo'], salary: 78000 },
    { code: 'BH-ENG-009', name: 'Er. Rajeshwar Rao', role: 'LAME', dept: 'ENGINEERING', base: 'DEL', ratings: ['B787-9', 'A350-900', 'A320neo'], salary: 285000 },
    { code: 'BH-ENG-010', name: 'Er. Kunal Verma', role: 'INSPECTION_ENGINEER', dept: 'ENGINEERING', base: 'BOM', ratings: ['A350-900', 'B787-9'], salary: 295000 },
    { code: 'BH-ENG-011', name: 'Sandeep Solanki', role: 'MECHANIC', dept: 'ENGINEERING', base: 'AMD', ratings: ['A320neo', 'B737 MAX 8'], salary: 85000 },
    { code: 'BH-GND-012', name: 'Prakash Chauhan', role: 'GROUND_HANDLER', dept: 'GROUND_OPS', base: 'DEL', ratings: [], salary: 42000 },
    { code: 'BH-GND-013', name: 'Mahesh Parmar', role: 'BAGGAGE_STAFF', dept: 'GROUND_OPS', base: 'BOM', ratings: [], salary: 36000 },
    { code: 'BH-GND-014', name: 'Suresh Tiwari', role: 'PUSHBACK_TUG_DRIVER', dept: 'GROUND_OPS', base: 'DEL', ratings: [], salary: 48000 },
    { code: 'BH-OPS-015', name: 'Nikhil Sharma', role: 'DISPATCHER', dept: 'FLIGHT_OPS', base: 'DEL', ratings: ['B787-9', 'A320neo'], salary: 165000 },
    { code: 'BH-OPS-016', name: 'Pooja Nair', role: 'FLIGHT_OPS_OFFICER', dept: 'FLIGHT_OPS', base: 'BOM', ratings: [], salary: 135000 },
    { code: 'BH-SEC-017', name: 'Col. Devraj Singh', role: 'SECURITY_STAFF', dept: 'GROUND_OPS', base: 'DEL', ratings: [], salary: 92000 },
    { code: 'BH-CS-018', name: 'Meenakshi Iyer', role: 'CUSTOMER_SERVICE', dept: 'CUSTOMER_SERVICE', base: 'AMD', ratings: [], salary: 52000 },
    { code: 'BH-CS-019', name: 'Divya Joshi', role: 'LOUNGE_STAFF', dept: 'CUSTOMER_SERVICE', base: 'DEL', ratings: [], salary: 55000 },
    { code: 'BH-CAT-020', name: 'Chef Tarun Kapoor', role: 'CATERING_COORDINATOR', dept: 'CUSTOMER_SERVICE', base: 'BOM', ratings: [], salary: 98000 },
    { code: 'BH-HQ-021', name: 'CA Vivek Bansal', role: 'FINANCE_LEGAL_IT_ADMIN', dept: 'CORPORATE_HQ', base: 'DEL', ratings: [], salary: 185000 },
    { code: 'BH-STN-022', name: 'Amitabh Chatterjee', role: 'STATION_MANAGER', dept: 'GROUND_OPS', base: 'DEL', ratings: [], salary: 215000 },
  ] as const;

  // 5. Workforce (0 staff in SCRATCH Day-0 start; full roster only in BENCHMARK mode)
  const createdStaff = isScratch
    ? []
    : await Staff.insertMany(
        staffSeeds.map((s) => ({
          employeeCode: s.code,
          fullName: s.name,
          role: s.role,
          department: s.dept,
          baseIata: s.base,
          licenceNumber: `DGCA-${s.code}`,
          licenceExpiry: new Date('2028-11-30'),
          medicalExpiry: new Date('2027-06-30'),
          typeRatings: [...s.ratings],
          monthlySalaryINR: s.salary,
          joiningDate: new Date('2025-09-01'),
          status: 'ACTIVE',
          equipmentIssued: [
            { item: 'Bharat Royal Purple & Gold Uniform Set', costINR: 14500, vendor: 'Raymond Aviation Tailors', issuedAt: new Date('2025-09-05') },
            { item: 'RFID Crew ID + Aviation Diary & Pen Set', costINR: 1200, vendor: 'PrintCraft Delhi', issuedAt: new Date('2025-09-05') },
          ],
        }))
      );

  // 6. Scheduled & Live Flights across next 7 days (including AMD-DXB at 04:00 AM vs Emirates 03:45 AM!)
  const flightSeeds = [];
  const fleetMap = new Map(createdFleet.map((a) => [a.registration, a]));
  const captainSample = createdStaff.filter((s) => s.role === 'CAPTAIN');

  const routeFlightSchedule = [
    { flightNo: 'BH402', routeCode: 'AMD-DXB', reg: 'VT-BHD', depOffsetHrs: -1.2, status: 'IN_AIR' as const },
    { flightNo: 'BH101', routeCode: 'DEL-LHR', reg: 'VT-BHA', depOffsetHrs: -3.5, status: 'IN_AIR' as const },
    { flightNo: 'BH204', routeCode: 'BOM-FRA', reg: 'VT-BHB', depOffsetHrs: 0.8, status: 'BOARDING' as const },
    { flightNo: 'BH302', routeCode: 'BLR-SIN', reg: 'VT-BHC', depOffsetHrs: 3.5, status: 'SCHEDULED' as const },
    { flightNo: 'BH501', routeCode: 'DEL-SIN', reg: 'VT-BHA', depOffsetHrs: 14.0, status: 'SCHEDULED' as const },
    { flightNo: 'BH601', routeCode: 'BOM-DXB', reg: 'VT-BHF', depOffsetHrs: 6.0, status: 'SCHEDULED' as const },
    { flightNo: 'BH701', routeCode: 'DEL-SYD', reg: 'VT-BHB', depOffsetHrs: 28.0, status: 'SCHEDULED' as const },
    { flightNo: 'BH801', routeCode: 'AMD-DEL', reg: 'VT-BHE', depOffsetHrs: 2.0, status: 'SCHEDULED' as const },
    { flightNo: 'BH901', routeCode: 'DEL-BOM', reg: 'VT-BHE', depOffsetHrs: 5.5, status: 'SCHEDULED' as const },
    { flightNo: 'BH902', routeCode: 'BOM-DEL', reg: 'VT-BHF', depOffsetHrs: 0.4, status: 'BOARDING' as const },
    { flightNo: 'BH611', routeCode: 'HYD-DXB', reg: 'VT-BHD', depOffsetHrs: 8.5, status: 'SCHEDULED' as const },
    { flightNo: 'BH315', routeCode: 'MAA-SIN', reg: 'VT-BHC', depOffsetHrs: 11.0, status: 'SCHEDULED' as const },
  ];

  // 6. Flights (0 scheduled flights in SCRATCH Day-0 start)
  if (!isScratch) {
    for (let dayOffset = 0; dayOffset < 5; dayOffset++) {
    for (let idx = 0; idx < routeFlightSchedule.length; idx++) {
      const cfg = routeFlightSchedule[idx];
      const route = createdRoutes.find((r) => r.routeCode === cfg.routeCode);
      const plane = fleetMap.get(cfg.reg);
      if (!route || !plane) continue;

      const dep = new Date(baseSimTime.getTime() + (dayOffset * 24 + cfg.depOffsetHrs) * 3600000);
      const arr = new Date(dep.getTime() + route.outboundFlightTimeMin * 60000);
      const status = dayOffset === 0 ? cfg.status : 'SCHEDULED';
      const orig = airportByIata.get(route.originIata)!;
      const dest = airportByIata.get(route.destinationIata)!;
      const progressPct = status === 'IN_AIR' ? 42 : 0;

      const ecoCap = plane.seatLayout.economy.seats;
      const peCap = plane.seatLayout.premiumEconomy.seats;
      const bizCap = plane.seatLayout.business.seats;

      const ecoSold = dayOffset === 0 ? Math.round(ecoCap * 0.68) : Math.round(ecoCap * (0.28 + idx * 0.04));
      const peSold = dayOffset === 0 ? Math.round(peCap * 0.55) : Math.round(peCap * 0.25);
      const bizSold = dayOffset === 0 ? Math.round(bizCap * 0.6) : Math.round(bizCap * 0.22);

      const estRev = ecoSold * route.baseFaresINR.economy + peSold * route.baseFaresINR.premiumEconomy + bizSold * route.baseFaresINR.business;
      const tripFuelLiters = Math.round((route.outboundFlightTimeMin / 60) * plane.currentFuelBurnLitersPerHr);
      const estCost = Math.round(tripFuelLiters * 92 + (route.outboundFlightTimeMin / 60) * plane.currentMaintCostPerHrINR + orig.landingFeeNarrowbodyINR * 2);

      flightSeeds.push({
        flightNumber: dayOffset === 0 ? cfg.flightNo : `${cfg.flightNo}`,
        routeId: route._id,
        routeCode: route.routeCode,
        originIata: route.originIata,
        destinationIata: route.destinationIata,
        aircraftId: plane._id,
        aircraftRegistration: plane.registration,
        aircraftModel: plane.modelCode,
        scheduledDeparture: dep,
        scheduledArrival: arr,
        estimatedDeparture: dep,
        estimatedArrival: arr,
        dayOfWeek: dep.getUTCDay(),
        bankWave: route.bankWave,
        status,
        progressPct,
        currentLat: status === 'IN_AIR' ? Number(((orig.lat + dest.lat) / 2).toFixed(4)) : orig.lat,
        currentLon: status === 'IN_AIR' ? Number(((orig.lon + dest.lon) / 2).toFixed(4)) : orig.lon,
        altitudeFt: status === 'IN_AIR' ? 37000 : 0,
        seatCapacity: { economy: ecoCap, premiumEconomy: peCap, business: bizCap },
        seatsSold: { economy: ecoSold, premiumEconomy: peSold, business: bizSold },
        occupiedSeatNumbers: ['12A', '12B', '14C', '16F', '1A', '2D'],
        fareBuckets: [
          { code: 'Y1', cabin: 'ECONOMY', allocatedSeats: Math.round(ecoCap * 0.35), soldSeats: Math.min(ecoSold, Math.round(ecoCap * 0.35)), basePriceINR: route.baseFaresINR.economy, currentPriceINR: route.baseFaresINR.economy },
          { code: 'Y2', cabin: 'ECONOMY', allocatedSeats: Math.round(ecoCap * 0.4), soldSeats: Math.max(0, ecoSold - Math.round(ecoCap * 0.35)), basePriceINR: Math.round(route.baseFaresINR.economy * 1.22), currentPriceINR: Math.round(route.baseFaresINR.economy * 1.22) },
          { code: 'Y3', cabin: 'ECONOMY', allocatedSeats: ecoCap - Math.round(ecoCap * 0.75), soldSeats: 0, basePriceINR: Math.round(route.baseFaresINR.economy * 1.52), currentPriceINR: Math.round(route.baseFaresINR.economy * 1.52) },
          { code: 'W1', cabin: 'PREMIUM_ECONOMY', allocatedSeats: Math.round(peCap * 0.6), soldSeats: Math.min(peSold, Math.round(peCap * 0.6)), basePriceINR: route.baseFaresINR.premiumEconomy, currentPriceINR: route.baseFaresINR.premiumEconomy },
          { code: 'W2', cabin: 'PREMIUM_ECONOMY', allocatedSeats: peCap - Math.round(peCap * 0.6), soldSeats: 0, basePriceINR: Math.round(route.baseFaresINR.premiumEconomy * 1.28), currentPriceINR: Math.round(route.baseFaresINR.premiumEconomy * 1.28) },
          { code: 'J1', cabin: 'BUSINESS', allocatedSeats: Math.round(bizCap * 0.5), soldSeats: Math.min(bizSold, Math.round(bizCap * 0.5)), basePriceINR: route.baseFaresINR.business, currentPriceINR: route.baseFaresINR.business },
          { code: 'J2', cabin: 'BUSINESS', allocatedSeats: bizCap - Math.round(bizCap * 0.5), soldSeats: 0, basePriceINR: Math.round(route.baseFaresINR.business * 1.32), currentPriceINR: Math.round(route.baseFaresINR.business * 1.32) },
        ],
        crewAssigned: captainSample[idx % captainSample.length]
          ? [{ staffId: captainSample[idx % captainSample.length]._id, name: captainSample[idx % captainSample.length].fullName, role: 'CAPTAIN' }]
          : [],
        fuelPlan: {
          tripFuelLiters,
          reserveFuelLiters: Math.round(tripFuelLiters * 0.05),
          alternateFuelLiters: 1800,
          goAroundFuelLiters: 750,
          tankeredExtraLiters: route.destinationIata === 'LHR' || route.destinationIata === 'DXB' ? 0 : 1200,
          refuelAirportIata: route.originIata,
          supplier: orig.fuelStations[0]?.supplier ?? 'IOCL',
          fxRateToINR: 1,
          totalFuelCostINR: Math.round(tripFuelLiters * 92),
          tankeringNetSavingINR: 0,
        },
        catering: {
          catererName: 'TajSATS Air Catering',
          qualityTier: 'REGIONAL_ROYAL',
          mealsOrdered: ecoSold + peSold + bizSold,
          specialMeals: 14,
          celebrationCakesLoaded: dayOffset === 0 && idx === 0 ? 1 : 0,
          celebrationBouquetsLoaded: dayOffset === 0 && idx === 0 ? 1 : 0,
          costINR: (ecoSold + peSold + bizSold) * 420,
          delayedCatering: false,
        },
        financials: {
          revenueINR: estRev,
          operatingCostINR: estCost,
          profitINR: estRev - estCost,
        },
      });
    }
    }
  }
  if (flightSeeds.length > 0) {
    await FlightInstance.insertMany(flightSeeds);
  }

  // 7. Hotels (Customer Guarantee Contracts w/ Backup Hotel + Separate Fixed Crew Layover Blocks; 0 rooms booked at Day-0)
  await HotelContract.insertMany([
    {
      city: 'Dubai',
      airportIata: 'DXB',
      hotelName: 'Al Khoory Courtyard Hotel Dubai',
      rating: 4.4,
      isCrewOnlyBlock: false,
      guaranteedRoomLimit: 20,
      roomsBooked: isScratch ? 0 : 7,
      ourRatePerNightINR: 4800,
      realWebsitePriceINR: 6750,
      releaseHoursBefore: 72,
      penaltyPerRoomINR: 600,
      backupHotelName: 'Holiday Inn Express Dubai Airport',
      backupHotelRateINR: 5150,
      backupHotelWebsitePriceINR: 6900,
      mlSuggestedLimit: 22,
      mlAdjustmentReason: 'Consistent winter Gulf demand above 75% occupancy (+2 rooms recommended).',
      provenance: 'SIMULATED',
    },
    {
      city: 'Singapore',
      airportIata: 'SIN',
      hotelName: 'Village Hotel Changi by Far East',
      rating: 4.5,
      isCrewOnlyBlock: false,
      guaranteedRoomLimit: 18,
      roomsBooked: isScratch ? 0 : 6,
      ourRatePerNightINR: 7200,
      realWebsitePriceINR: 9800,
      releaseHoursBefore: 72,
      penaltyPerRoomINR: 850,
      backupHotelName: 'Dorsett Changi City Singapore',
      backupHotelRateINR: 7650,
      backupHotelWebsitePriceINR: 10200,
      mlSuggestedLimit: 18,
      mlAdjustmentReason: 'Balanced seasonal utilization (33-65%). Hold current limit.',
      provenance: 'SIMULATED',
    },
    {
      city: 'London',
      airportIata: 'LHR',
      hotelName: 'Hilton Garden Inn London Heathrow',
      rating: 4.3,
      isCrewOnlyBlock: false,
      guaranteedRoomLimit: 16,
      roomsBooked: isScratch ? 0 : 16, // Full! Demonstrates automatic Backup Hotel switch!
      ourRatePerNightINR: 9400,
      realWebsitePriceINR: 12900,
      releaseHoursBefore: 72,
      penaltyPerRoomINR: 1200,
      backupHotelName: 'Courtyard by Marriott Heathrow Airport',
      backupHotelRateINR: 9850,
      backupHotelWebsitePriceINR: 13400,
      mlSuggestedLimit: 19,
      mlAdjustmentReason: 'Repeated 100% guarantee hits across Dec/Jan peak (+3 rooms recommended at renewal).',
      provenance: 'SIMULATED',
    },
    {
      city: 'Delhi',
      airportIata: 'DEL',
      hotelName: 'Pride Plaza Hotel Aerocity New Delhi',
      rating: 4.5,
      isCrewOnlyBlock: false,
      guaranteedRoomLimit: 20,
      roomsBooked: isScratch ? 0 : 5,
      ourRatePerNightINR: 5200,
      realWebsitePriceINR: 7400,
      releaseHoursBefore: 72,
      penaltyPerRoomINR: 500,
      backupHotelName: 'Lemon Tree Premier Aerocity Delhi',
      backupHotelRateINR: 5400,
      backupHotelWebsitePriceINR: 7600,
      mlSuggestedLimit: 20,
      mlAdjustmentReason: 'Stable transit & domestic feeder usage.',
      provenance: 'SIMULATED',
    },
    {
      city: 'Dubai Crew Rest',
      airportIata: 'DXB',
      hotelName: 'Crowne Plaza Deira (Dedicated Quiet Crew Block)',
      rating: 4.7,
      isCrewOnlyBlock: true,
      guaranteedRoomLimit: 12,
      roomsBooked: isScratch ? 0 : 4,
      ourRatePerNightINR: 6200,
      realWebsitePriceINR: 8900,
      releaseHoursBefore: 24,
      penaltyPerRoomINR: 0,
      backupHotelName: 'Radisson Blu Dubai Deira Creek',
      backupHotelRateINR: 6500,
      backupHotelWebsitePriceINR: 9200,
      mlSuggestedLimit: 12,
      mlAdjustmentReason: 'Fixed DGCA rest compliance block — isolated from customer sales.',
      provenance: 'SIMULATED',
    },
  ]);

  await SharedBusBatch.insertMany([
    { originCity: 'Rajkot', hubIata: 'AMD', travelDate: baseSimDate, bookedPassengers: 11, minThreshold: 10, maxCapacity: 15, pricePerSeatINR: 550, privateTaxiPriceINR: 2850, status: 'CONFIRMED_BUS' },
    { originCity: 'Bhavnagar', hubIata: 'AMD', travelDate: baseSimDate, bookedPassengers: 7, minThreshold: 10, maxCapacity: 15, pricePerSeatINR: 520, privateTaxiPriceINR: 2700, status: 'FILLING' },
    { originCity: 'Surat', hubIata: 'BOM', travelDate: baseSimDate, bookedPassengers: 12, minThreshold: 10, maxCapacity: 15, pricePerSeatINR: 650, privateTaxiPriceINR: 3400, status: 'CONFIRMED_BUS' },
  ]);

  // 8. Partner Channels & Corporate Account
  await PartnerChannel.insertMany([
    { partnerName: 'MakeMyTrip', commissionPct: 6.5, conversionRatePct: 16.4, consentedUserPoolCount: 8450, cancelledSeatsSoldCount: isScratch ? 0 : 44, revenueGeneratedINR: isScratch ? 0 : 1840000, commissionPaidINR: isScratch ? 0 : 119600 },
    { partnerName: 'Ixigo', commissionPct: 5.8, conversionRatePct: 14.9, consentedUserPoolCount: 6120, cancelledSeatsSoldCount: isScratch ? 0 : 31, revenueGeneratedINR: isScratch ? 0 : 1120000, commissionPaidINR: isScratch ? 0 : 64960 },
    { partnerName: 'Paytm', commissionPct: 6.0, conversionRatePct: 12.8, consentedUserPoolCount: 5340, cancelledSeatsSoldCount: isScratch ? 0 : 27, revenueGeneratedINR: isScratch ? 0 : 940000, commissionPaidINR: isScratch ? 0 : 56400 },
  ]);

  const corp = await CorporateAccount.create({
    companyName: 'Sahyadri Infosystems Pvt. Ltd.',
    gstin: '27AABCS1429B1Z5',
    contractType: 'FIVE_YEAR_EXCLUSIVE',
    exclusiveDiscountPct: 12,
    contractYears: 5,
    annualContractValueINR: isScratch ? 0 : 24000000,
    spentToDateINR: isScratch ? 0 : 6420000,
    status: 'ACTIVE',
    travelPolicy: {
      requireManagerApproval: true,
      allowedCabins: ['ECONOMY', 'PREMIUM_ECONOMY'],
      maxHotelPerNightINR: { DEL: 8500, BOM: 9500, DXB: 15000, LHR: 22000, SIN: 14000 },
      includeFullDoorToDoorPackage: true,
    },
    employees: [
      { fullName: 'Rajesh Deshpande', email: 'corp-admin@sahyadri.in', department: 'Executive Travel', role: 'MANAGER' },
      { fullName: 'Aditi Kulkarni', email: 'aditi.k@sahyadri.in', department: 'Global Delivery', role: 'TRAVELER' },
      { fullName: 'Pranav Joshi', email: 'pranav.j@sahyadri.in', department: 'Cloud Architecture', role: 'TRAVELER' },
    ],
    approvalRequests: [
      {
        requestId: 'CRQ-901',
        employeeEmail: 'aditi.k@sahyadri.in',
        employeeName: 'Aditi Kulkarni',
        routeCode: 'DEL-LHR',
        travelDate: futureTravelDate,
        cabin: 'PREMIUM_ECONOMY',
        estimatedTotalINR: 76500,
        hotelCity: 'London',
        hotelNightRateINR: 9850,
        policyCompliant: true,
        policyNotes: 'Within ₹22,000/night London cap & approved cabin tier.',
        status: 'PENDING_MANAGER',
        createdAt: new Date(),
      },
    ],
    monthlyInvoices: [
      { invoiceNo: `INV-CORP-${previousInvoiceMonth}`, billingMonth: previousInvoiceMonth, subtotalINR: 1850000, gstINR: 148000, totalINR: 1998000, bookingsCount: 38, generatedAt: new Date(`${previousInvoiceMonth}-01T00:00:00.000Z`) },
    ],
  });

  // 9. Caterers
  await Caterer.insertMany([
    {
      name: 'TajSATS Air Catering',
      hubIata: 'DEL',
      qualityTier: 'REGIONAL_ROYAL',
      costPerMealINR: 420,
      foodSafetyRating: 99,
      passengerFeedbackScore: 4.7,
      sampleMenus: [
        { routeBand: 'SHORT_HAUL', title: 'Royal Kathiyawadi & Delhi Street Light Box', items: ['Masala Poha / Methi Thepla', 'Kesar Cardamom Chai', 'Roasted Makhana'] },
        { routeBand: 'LONG_HAUL', title: 'Sovereign Heritage Thali & Continental', items: ['Paneer Lababdar & Dal Tadka', 'Saffron Pulao', 'Mango Shrikhand'] },
      ],
    },
    {
      name: 'Ambassador Sky Chef',
      hubIata: 'BOM',
      qualityTier: 'VALUE_BISTRO',
      costPerMealINR: 265,
      foodSafetyRating: 96,
      passengerFeedbackScore: 4.3,
      sampleMenus: [
        { routeBand: 'SHORT_HAUL', title: 'Mumbai Express Tiffin', items: ['Sabudana Khichdi / Paneer Kathi Roll', 'Filter Coffee'] },
      ],
    },
    {
      name: 'Oberoi Flight Services',
      hubIata: 'DEL',
      qualityTier: 'EXECUTIVE_DINING',
      costPerMealINR: 890,
      foodSafetyRating: 99.5,
      passengerFeedbackScore: 4.9,
      sampleMenus: [
        { routeBand: 'LONG_HAUL', title: 'Maharaja Business Tasting Menu', items: ['Awadhi Dum Biryani', 'Pistachio Gulab Jamun', 'Cold-Pressed Pomegranate Elixir'] },
      ],
    },
  ]);

  // 10. All 26 Autonomous AI Agents
  await AiAgentProfile.insertMany(
    AGENT_SEED_ROSTER.map((a) => ({
      ...a,
      status: 'ACTIVE',
      lastActivitySummary: `${a.roleTitle} initialized and monitoring live simulator telemetry.`,
      activityLog: [
        {
          timestamp: new Date(),
          simDate: baseSimTime,
          action: 'Agent booted in Command Center',
          reason: 'Initial baseline diagnostic run',
          autonomousExecuted: true,
        },
      ],
    }))
  );

  // 11. Initial MD Decision Inbox Cards
  await DecisionInboxItem.insertMany(
    isScratch
      ? [
          {
            inboxCode: 'INB-001',
            title: 'Day-0 Incorporation: Inject Founder Seed Capital (Currently ₹0)',
            moduleSection: 'FINANCE',
            urgency: 'CRITICAL',
            raisedByAgentId: 'csuite-cfo',
            raisedByAgentName: 'Meera Deshmukh (CFO)',
            summary: 'Bharat Airlines incorporates at ₹0 cash, 0 aircraft, and 0 staff. Inject initial Promoter Seed Capital or Private Equity before leasing aircraft or hiring crew.',
            amountINR: 2500000000,
            bestCaseINR: 5000000000,
            expectedCaseINR: 2500000000,
            worstCaseINR: 1000000000,
            recommendation: 'Open Finance -> Seed Equity or click "Inject ₹250 Cr Promoter Seed Capital" on the Day-0 Launchpad.',
            whatNotToDo: 'Do not apply to the AI Bank before equity exists; RBI prudential norms require promoter skin-in-the-game.',
            risks: ['Zero liquidity blocks aircraft lease deposits and DGCA AOC hiring'],
            ifWaitConsequence: 'Aircraft vendors and recruitment pipelines remain paused.',
            actionType: 'DAY0_SEED_CAPITAL',
            actionPayload: { recommendedEquityINR: 2500000000 },
            status: 'PENDING',
          },
          {
            inboxCode: 'INB-002',
            title: 'Starter Fleet Strategy: Lease 1× A320neo (~₹41 Cr Upfront Deposit)',
            moduleSection: 'FLEET',
            urgency: 'HIGH',
            raisedByAgentId: 'agent-fleet',
            raisedByAgentName: 'Devendra Rao (AI Fleet Advisor)',
            summary: 'Once seed equity is injected, launch operations with a fuel-efficient operating-leased A320neo instead of tying up ₹920 Cr on an outright airframe purchase.',
            amountINR: 410000000,
            bestCaseINR: 190000000,
            expectedCaseINR: 85000000,
            worstCaseINR: -95000000,
            recommendation: 'Visit Fleet -> Buy / Lease Wizard after funding, inspect the real A320neo spec & invoice, and confirm lease order.',
            whatNotToDo: 'Do not buy widebodies outright on Day 0 before hub feeder demand exists.',
            risks: ['Needs minimum 2 rated Captains and 1 CAR-145 LAME Engineer before first flight dispatch'],
            ifWaitConsequence: 'Customer Website cannot sell tickets until at least 1 aircraft is delivered and scheduled.',
            actionType: 'DAY0_FIRST_AIRCRAFT',
            actionPayload: { suggestedModel: 'A320neo', mode: 'LEASED' },
            status: 'PENDING',
          },
          {
            inboxCode: 'INB-003',
            title: 'Hire Launch Crew: Captains, First Officers, Cabin Crew & LAME',
            moduleSection: 'CREW',
            urgency: 'MEDIUM',
            raisedByAgentId: 'agent-hr',
            raisedByAgentName: 'Priya Banerjee (AI Recruitment Agent)',
            summary: 'With 0 staff currently employed, hire rated Captains, First Officers, Cabin Attendants & CAR-145 LAME engineers matching your chosen launch aircraft model.',
            amountINR: 35000000,
            bestCaseINR: 45000000,
            expectedCaseINR: 35000000,
            worstCaseINR: 52000000,
            recommendation: 'Use rented Level-D simulator slots initially via Crew & HR after ordering Aircraft #1.',
            whatNotToDo: 'Do not spend ₹115 Cr buying your own flight simulator until fleet reaches 6+ aircraft.',
            risks: ['Route scheduler enforces strict DGCA FDTL checks and blocks dispatch if 0 Captains hold type ratings'],
            ifWaitConsequence: 'First route schedule cannot pass Safety & Roster gatekeeper.',
            actionType: 'DAY0_HIRE_CREW',
            actionPayload: { recommendedCaptains: 2 },
            status: 'PENDING',
          },
        ]
      : [
          {
            inboxCode: 'INB-101',
            title: 'Retire or Lease-Out 20.4-Year-Old A320neo (VT-BHF)',
            moduleSection: 'FLEET',
            urgency: 'HIGH',
            raisedByAgentId: 'agent-fleet',
            raisedByAgentName: 'Devendra Rao (AI Fleet Advisor)',
            summary: 'Aircraft VT-BHF has reached 20.4 years (54,200 hours, 28,900 cycles). Fuel burn is +14.8% above base and upcoming C-Check costs ₹4.8 Cr.',
            amountINR: 1850000000,
            bestCaseINR: 2150000000,
            expectedCaseINR: 1850000000,
            worstCaseINR: 1420000000,
            recommendation: 'Sell VT-BHF outright (est. ₹185 Cr return) or convert to regional cargo instead of paying heavy C-check.',
            whatNotToDo: 'Do not send VT-BHF into a heavy D-check without a 4-year utilization contract.',
            risks: ['Temporary loss of 180 narrowbody seats on BOM-DXB until replacement delivery'],
            ifWaitConsequence: 'Each month of operation adds ₹1.9 Cr in excess fuel + rising maintenance escalation.',
            actionType: 'FLEET_RETIREMENT_PROMPT',
            actionPayload: { registration: 'VT-BHF', suggestedOption: 'SELL' },
            status: 'PENDING',
          },
          {
            inboxCode: 'INB-102',
            title: 'Route Opportunity: London -> Delhi -> Sydney One-Stop Hub Bank',
            moduleSection: 'ROUTES',
            urgency: 'MEDIUM',
            raisedByAgentId: 'agent-route',
            raisedByAgentName: 'Nandini Joshi (AI Route & Hub Strategist)',
            summary: 'O&D analysis shows 410 daily LHR-SYD travelers paying ₹1.12L+ via Gulf/SE Asia. Routing via DEL adds only 6.4% detour and combines DEL-SYD local demand.',
            amountINR: 42000000,
            bestCaseINR: 98000000,
            expectedCaseINR: 61000000,
            worstCaseINR: -18000000,
            recommendation: 'Align BH101 (LHR->DEL) and BH701 (DEL->SYD) inside the Night Hub Bank with a 110-minute MCT connection.',
            whatNotToDo: 'Avoid routing LHR-SYD through BOM due to peak curfew slot congestion.',
            risks: ['DEL winter fog delays could trigger EU261 connection misconnect claims (~₹54,000/pax)'],
            ifWaitConsequence: 'Gulf carriers lock in Q1 corporate contracts for Australia traffic.',
            actionType: 'ROUTE_BANK_ALIGN',
            actionPayload: { hub: 'DEL', pair: 'LHR-SYD' },
            status: 'PENDING',
          },
          {
            inboxCode: 'INB-103',
            title: 'Renew London Heathrow Hotel Guarantee (+3 Rooms to 19 Rooms)',
            moduleSection: 'HOTELS_PARTNERS',
            urgency: 'MEDIUM',
            raisedByAgentId: 'agent-hotel',
            raisedByAgentName: 'Sneha Patel (Hotel & Partner Agent)',
            summary: 'Hilton Garden Inn LHR hit 100% guarantee (16/16 rooms) across recent weeks, pushing overflow to ₹9,850 backup hotel.',
            amountINR: 1780000,
            bestCaseINR: 2450000,
            expectedCaseINR: 1620000,
            worstCaseINR: -340000,
            recommendation: 'Approve ML-recommended +3 room guarantee expansion at ₹9,400/night (vs real website ₹12,900/night).',
            whatNotToDo: 'Do not switch to pre-paid room blocks; keep pay-only-when-booked guarantee terms.',
            risks: ['₹1,200/room release penalty if winter fog cancels inbound flights inside 72h window'],
            ifWaitConsequence: 'Door-to-door LHR bookings continue showing backup hotel notices.',
            actionType: 'HOTEL_LIMIT_RENEW',
            actionPayload: { city: 'London', newLimit: 19 },
            status: 'PENDING',
          },
        ]
  );

  // 12. Users (production seeds only the MD account; demo accounts are local/test only)
  await ensureManagingDirectorAccount();
  if (env.nodeEnv !== 'production') {
    const passwordHash = await bcrypt.hash(DEVELOPMENT_MD_PASSWORD, 10);
    await User.insertMany([
      {
        email: 'aarav.demo@bharatairlines.in',
        passwordHash,
        fullName: 'Aarav Patel',
        role: 'CUSTOMER',
        phone: '+91 98250 11223',
        preferredLanguage: 'en',
        dateOfBirth: `1995${baseSimDate.slice(4)}`,
        anniversaryDate: `2022${baseSimDate.slice(4)}`,
        passportNumberDemo: 'Z4928172 (DEMO)',
        passportDob: '1995-12-14',
        homeCity: 'Rajkot',
        segmentTag: 'FAMILY',
        loyaltyTier: 'SWARNA',
        loyaltyMiles: 24500,
        consent: { partnerOffers: true, marketingEmails: true, birthdayAlerts: true, dataProcessingAccepted: true, consentedAt: new Date() },
        isDemoAccount: true,
      },
      {
        email: 'corp-admin@sahyadri.in',
        passwordHash,
        fullName: 'Rajesh Deshpande',
        role: 'CORPORATE_ADMIN',
        preferredLanguage: 'en',
        corporateAccountId: corp._id,
        homeCity: 'Pune',
        segmentTag: 'CORPORATE',
        consent: { partnerOffers: false, marketingEmails: true, birthdayAlerts: true, dataProcessingAccepted: true, consentedAt: new Date() },
      },
    ]);
  }

  // 13. Initial / Reset Immutable Ledger Entry
  const lastLedger = await AuditLedger.findOne().sort({ entryNumber: -1 }).lean();
  const nextEntryNo = (lastLedger?.entryNumber ?? 0) + 1;
  await AuditLedger.create({
    entryNumber: nextEntryNo,
    simDate: baseSimTime,
    actorType: 'MD',
    actorName: 'Managing Director & CEO',
    section: 'FINANCE',
    subSection: 'INVESTOR_SHARES',
    direction: isScratch ? 'INFO' : 'INFLOW',
    amountINR: isScratch ? 0 : 25000000000,
    taxINR: 0,
    vendorOrCounterparty: isScratch ? 'Day-0 Incorporation' : 'Founding Equity Capital',
    reason: isScratch
      ? 'Bharat Airlines Fresh Startup Incorporation (₹0 Cash · 0 Planes · 0 Staff)'
      : 'Bharat Airlines Initial Promoter & Founding Equity Injection',
    mdDecision: 'SELF_EXECUTED',
    approverLevel: 'MD_CEO',
    resultSummary: isScratch
      ? 'Command Center initialized from absolute zero: ₹0 balance, 0 aircraft, 0 staff.'
      : 'Command Center initialized with ₹2,500 Cr founding capital and 6 starting aircraft.',
    provenance: 'SIMULATED',
  });

  logger.info(`Seeded Bharat Airlines research simulator MongoDB (${mode}) successfully.`);
  return { seeded: true, mode, message: `Seeded aviation simulator (${mode}) successfully` };
}
