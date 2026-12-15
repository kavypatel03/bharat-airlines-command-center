import mongoose, { Schema, type Document } from 'mongoose';

export type AircraftModelCode = 'A320neo' | 'A321XLR' | 'B737 MAX 8' | 'B787-9' | 'A350-900';

export interface ICabinSpec {
  seats: number;
  layout: string;
  pitchInches: number;
  widthInches: number;
  reclineInches: number;
  seatBrand: string;
  seatMaterial: string;
  ifeScreenInches: number;
  powerOutlet: string;
  lightingTheme: string;
  galleyTier: string;
}

export interface IAircraft extends Document {
  registration: string;
  modelCode: AircraftModelCode;
  manufacturer: 'Airbus' | 'Boeing';
  category: 'NARROWBODY' | 'WIDEBODY';
  seatLayout: {
    economy: ICabinSpec;
    premiumEconomy: ICabinSpec;
    business: ICabinSpec;
  };
  totalSeats: number;
  mtowKg: number;
  maxRangeKm: number;
  fuelCapacityLiters: number;
  baseFuelBurnLitersPerHr: number;
  currentFuelBurnLitersPerHr: number;
  baseMaintCostPerHrINR: number;
  currentMaintCostPerHrINR: number;
  cruiseSpeedKmh: number;
  engineType: string;
  acquisitionMode: 'PURCHASED' | 'LEASED' | 'USED';
  purchaseDate: Date;
  purchasePriceINR: number;
  currentValuationINR: number;
  monthlyLeaseINR: number;
  currentLocationIata: string;
  status: 'ACTIVE' | 'IN_FLIGHT' | 'MAINTENANCE' | 'GROUNDED_FAULT' | 'RETIRED' | 'CARGO_CONVERTED' | 'LEASED_OUT';
  totalFlightHours: number;
  totalCycles: number;
  ageYears: number;
  retirementAgeYears: number;
  maintenance: {
    lastDailyCheckSimDate: string;
    hoursSinceWeeklyCheck: number;
    weeklyCheckIntervalHours: number;
    hoursSinceACheck: number;
    aCheckIntervalHours: number;
    lastCCheckSimDate: Date;
    cCheckIntervalDays: number;
    lastDCheckSimDate: Date;
    dCheckIntervalYears: number;
    currentCheckType?: 'DAILY' | 'WEEKLY' | 'A_CHECK' | 'C_CHECK' | 'D_CHECK' | 'FAULT_REPAIR';
    groundedUntilSimTime?: Date;
    lostRevenueDuringGroundINR: number;
    openDefects: Array<{
      code: string;
      description: string;
      severity: 'NO_GO' | 'MEL_DEFERRED';
      reportedAt: Date;
      resolved: boolean;
    }>;
    signOffLog: Array<{
      checkType: string;
      engineerName: string;
      inspectorName: string;
      licenceNumber: string;
      costPartsINR: number;
      costLaborINR: number;
      completedAt: Date;
    }>;
  };
  wearHistory: Array<{
    simDate: string;
    hours: number;
    cycles: number;
    fuelBurnLitersPerHr: number;
    maintCostPerHrINR: number;
    valuationINR: number;
  }>;
  invoiceSummary?: {
    vendorName: string;
    baseAircraftINR: number;
    enginesINR: number;
    customizationsINR: number;
    taxesGstINR: number;
    importDutyINR: number;
    deliveryINR: number;
    insuranceINR: number;
    financingCostINR: number;
    totalINR: number;
    aiInvoiceReview?: {
      topCostDrivers: string[];
      cheaperVendorsSuggested: Array<{ item: string; currentVendor: string; suggestedVendor: string; estSavingINR: number }>;
      reviewedBy: string;
    };
  };
}

const CabinSpecSchema = new Schema<ICabinSpec>(
  {
    seats: { type: Number, required: true },
    layout: { type: String, required: true },
    pitchInches: { type: Number, required: true },
    widthInches: { type: Number, required: true },
    reclineInches: { type: Number, required: true },
    seatBrand: { type: String, required: true },
    seatMaterial: { type: String, required: true },
    ifeScreenInches: { type: Number, required: true },
    powerOutlet: { type: String, required: true },
    lightingTheme: { type: String, required: true },
    galleyTier: { type: String, required: true },
  },
  { _id: false }
);

const AircraftSchema = new Schema<IAircraft>(
  {
    registration: { type: String, required: true, unique: true, uppercase: true },
    modelCode: {
      type: String,
      enum: ['A320neo', 'A321XLR', 'B737 MAX 8', 'B787-9', 'A350-900'],
      required: true,
    },
    manufacturer: { type: String, enum: ['Airbus', 'Boeing'], required: true },
    category: { type: String, enum: ['NARROWBODY', 'WIDEBODY'], required: true },
    seatLayout: {
      economy: { type: CabinSpecSchema, required: true },
      premiumEconomy: { type: CabinSpecSchema, required: true },
      business: { type: CabinSpecSchema, required: true },
    },
    totalSeats: { type: Number, required: true },
    mtowKg: { type: Number, required: true },
    maxRangeKm: { type: Number, required: true },
    fuelCapacityLiters: { type: Number, required: true },
    baseFuelBurnLitersPerHr: { type: Number, required: true },
    currentFuelBurnLitersPerHr: { type: Number, required: true },
    baseMaintCostPerHrINR: { type: Number, required: true },
    currentMaintCostPerHrINR: { type: Number, required: true },
    cruiseSpeedKmh: { type: Number, required: true },
    engineType: { type: String, required: true },
    acquisitionMode: { type: String, enum: ['PURCHASED', 'LEASED', 'USED'], required: true },
    purchaseDate: { type: Date, required: true },
    purchasePriceINR: { type: Number, required: true },
    currentValuationINR: { type: Number, required: true },
    monthlyLeaseINR: { type: Number, default: 0 },
    currentLocationIata: { type: String, required: true, uppercase: true },
    status: {
      type: String,
      enum: ['ACTIVE', 'IN_FLIGHT', 'MAINTENANCE', 'GROUNDED_FAULT', 'RETIRED', 'CARGO_CONVERTED', 'LEASED_OUT'],
      default: 'ACTIVE',
    },
    totalFlightHours: { type: Number, default: 0 },
    totalCycles: { type: Number, default: 0 },
    ageYears: { type: Number, default: 0.5 },
    retirementAgeYears: { type: Number, default: 22 },
    maintenance: {
      lastDailyCheckSimDate: { type: String, default: () => new Date().toISOString().slice(0, 10) },
      hoursSinceWeeklyCheck: { type: Number, default: 18 },
      weeklyCheckIntervalHours: { type: Number, default: 75 },
      hoursSinceACheck: { type: Number, default: 120 },
      aCheckIntervalHours: { type: Number, default: 750 },
      lastCCheckSimDate: { type: Date, default: Date.now },
      cCheckIntervalDays: { type: Number, default: 540 },
      lastDCheckSimDate: { type: Date, default: () => new Date('2024-01-01') },
      dCheckIntervalYears: { type: Number, default: 6 },
      currentCheckType: { type: String, enum: ['DAILY', 'WEEKLY', 'A_CHECK', 'C_CHECK', 'D_CHECK', 'FAULT_REPAIR'] },
      groundedUntilSimTime: Date,
      lostRevenueDuringGroundINR: { type: Number, default: 0 },
      openDefects: [
        {
          code: String,
          description: String,
          severity: { type: String, enum: ['NO_GO', 'MEL_DEFERRED'] },
          reportedAt: Date,
          resolved: Boolean,
        },
      ],
      signOffLog: [
        {
          checkType: String,
          engineerName: String,
          inspectorName: String,
          licenceNumber: String,
          costPartsINR: Number,
          costLaborINR: Number,
          completedAt: Date,
        },
      ],
    },
    wearHistory: [
      {
        simDate: String,
        hours: Number,
        cycles: Number,
        fuelBurnLitersPerHr: Number,
        maintCostPerHrINR: Number,
        valuationINR: Number,
      },
    ],
    invoiceSummary: Schema.Types.Mixed,
  },
  { timestamps: true }
);

export const Aircraft = mongoose.model<IAircraft>('Aircraft', AircraftSchema);
