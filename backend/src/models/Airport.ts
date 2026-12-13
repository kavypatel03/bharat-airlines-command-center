import mongoose, { Schema, type Document } from 'mongoose';

export interface IAirport extends Document {
  iata: string;
  icao: string;
  name: string;
  city: string;
  country: string;
  countryCode: string;
  lat: number;
  lon: number;
  timezoneOffsetMin: number;
  isHubEligible: boolean;
  isDomesticIndia: boolean;
  maxSlotsPerHour: number;
  usedSlotsPerHour: number;
  curfewStartUtcHour?: number;
  curfewEndUtcHour?: number;
  landingFeeWidebodyINR: number;
  landingFeeNarrowbodyINR: number;
  parkingFeePerHrINR: number;
  overflightFeePerKmINR: number;
  mctMinutes: number;
  transitVisaRules: {
    indianPassportAirsideFree: boolean;
    cityTourVisaFreeOrEvisa: boolean;
    note: string;
  };
  fuelStations: Array<{
    supplier: string;
    pricePerLiterLocal: number;
    currency: string;
    taxPct: number;
    deliveryFeeINR: number;
    contractDiscountPct: number;
    isPreferred: boolean;
    provenance: 'REAL_PUBLIC' | 'SIMULATED';
  }>;
  gseInventory: {
    pushbackTugs: number;
    baggageTrucks: number;
    passengerStairs: number;
    cateringTrucks: number;
    fuelBowsers: number;
  };
  weatherProfile: {
    dominantRisk: 'WINTER_FOG' | 'MONSOON_SQUALL' | 'SANDSTORM_HEAT' | 'CROSSWIND_STORM' | 'CLEAR';
    currentCondition: string;
    visibilityMeters: number;
    windKnots: number;
    tempCelsius: number;
    delayRiskPct: number;
    lastFetchedAt: Date;
    provenance: 'REAL_PUBLIC' | 'OPEN_LIVE' | 'SIMULATED';
  };
}

const AirportSchema = new Schema<IAirport>(
  {
    iata: { type: String, required: true, unique: true, uppercase: true },
    icao: { type: String, required: true, uppercase: true },
    name: { type: String, required: true },
    city: { type: String, required: true },
    country: { type: String, required: true },
    countryCode: { type: String, required: true },
    lat: { type: Number, required: true },
    lon: { type: Number, required: true },
    timezoneOffsetMin: { type: Number, default: 330 },
    isHubEligible: { type: Boolean, default: false },
    isDomesticIndia: { type: Boolean, default: false },
    maxSlotsPerHour: { type: Number, default: 28 },
    usedSlotsPerHour: { type: Number, default: 12 },
    curfewStartUtcHour: Number,
    curfewEndUtcHour: Number,
    landingFeeWidebodyINR: { type: Number, default: 245000 },
    landingFeeNarrowbodyINR: { type: Number, default: 98000 },
    parkingFeePerHrINR: { type: Number, default: 18500 },
    overflightFeePerKmINR: { type: Number, default: 62 },
    mctMinutes: { type: Number, default: 90 },
    transitVisaRules: {
      indianPassportAirsideFree: { type: Boolean, default: true },
      cityTourVisaFreeOrEvisa: { type: Boolean, default: false },
      note: { type: String, default: 'Airside transit allowed up to 24 hours without visa.' },
    },
    fuelStations: [
      {
        supplier: String,
        pricePerLiterLocal: Number,
        currency: String,
        taxPct: Number,
        deliveryFeeINR: Number,
        contractDiscountPct: Number,
        isPreferred: Boolean,
        provenance: { type: String, enum: ['REAL_PUBLIC', 'SIMULATED'], default: 'REAL_PUBLIC' },
      },
    ],
    gseInventory: {
      pushbackTugs: { type: Number, default: 4 },
      baggageTrucks: { type: Number, default: 6 },
      passengerStairs: { type: Number, default: 5 },
      cateringTrucks: { type: Number, default: 3 },
      fuelBowsers: { type: Number, default: 4 },
    },
    weatherProfile: {
      dominantRisk: {
        type: String,
        enum: ['WINTER_FOG', 'MONSOON_SQUALL', 'SANDSTORM_HEAT', 'CROSSWIND_STORM', 'CLEAR'],
        default: 'CLEAR',
      },
      currentCondition: { type: String, default: 'Clear Sky' },
      visibilityMeters: { type: Number, default: 8000 },
      windKnots: { type: Number, default: 9 },
      tempCelsius: { type: Number, default: 26 },
      delayRiskPct: { type: Number, default: 4 },
      lastFetchedAt: { type: Date, default: Date.now },
      provenance: { type: String, enum: ['REAL_PUBLIC', 'OPEN_LIVE', 'SIMULATED'], default: 'SIMULATED' },
    },
  },
  { timestamps: true }
);

export const Airport = mongoose.model<IAirport>('Airport', AirportSchema);
