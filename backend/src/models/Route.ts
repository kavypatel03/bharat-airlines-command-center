import mongoose, { Schema, type Document } from 'mongoose';

export interface ICompetitorFlight {
  airline: string;
  flightNumber: string;
  departureTimeLocal: string; // HH:mm
  arrivalTimeLocal: string;
  aircraft: string;
  stops: number;
  fareMinINR: number;
  fareMaxINR: number;
  serviceRating: number; // 1-5
  provenance: 'SIMULATED' | 'REAL_PUBLIC';
}

export interface IRoute extends Document {
  routeCode: string; // e.g. DEL-DXB
  originIata: string;
  destinationIata: string;
  distanceKm: number;
  outboundFlightTimeMin: number;
  inboundFlightTimeMin: number;
  allowedAircraftModels: string[];
  isDomesticFeeder: boolean;
  isInternational: boolean;
  isActive: boolean;
  recommendedHubIata?: string;
  bankWave: 'MORNING_BANK' | 'MIDDAY_BANK' | 'NIGHT_INTL_BANK';
  bilateralWeeklySeatQuota: number;
  baseOverflightChargesINR: number;
  competitors: ICompetitorFlight[];
  partnerInterlineOptions: Array<{
    partnerAirline: string;
    partnerRoute: string;
    connectionHubIata: string;
    partnerAddonFareINR: number;
    minConnectionMin: number;
  }>;
  demandProfile: {
    localDailyDemandPax: number;
    connectingDailyDemandPax: number;
    avgMarketFareINR: number;
    seasonalityPeakMonths: number[];
    provenance: 'REAL_PUBLIC' | 'SIMULATED';
  };
  baseFaresINR: {
    economy: number;
    premiumEconomy: number;
    business: number;
  };
}

const RouteSchema = new Schema<IRoute>(
  {
    routeCode: { type: String, required: true, unique: true, uppercase: true },
    originIata: { type: String, required: true, uppercase: true },
    destinationIata: { type: String, required: true, uppercase: true },
    distanceKm: { type: Number, required: true },
    outboundFlightTimeMin: { type: Number, required: true },
    inboundFlightTimeMin: { type: Number, required: true },
    allowedAircraftModels: { type: [String], default: ['A320neo', 'A321XLR', 'B787-9', 'A350-900'] },
    isDomesticFeeder: { type: Boolean, default: false },
    isInternational: { type: Boolean, default: true },
    isActive: { type: Boolean, default: true },
    recommendedHubIata: { type: String, uppercase: true },
    bankWave: {
      type: String,
      enum: ['MORNING_BANK', 'MIDDAY_BANK', 'NIGHT_INTL_BANK'],
      default: 'NIGHT_INTL_BANK',
    },
    bilateralWeeklySeatQuota: { type: Number, default: 14000 },
    baseOverflightChargesINR: { type: Number, default: 42000 },
    competitors: [
      {
        airline: String,
        flightNumber: String,
        departureTimeLocal: String,
        arrivalTimeLocal: String,
        aircraft: String,
        stops: { type: Number, default: 0 },
        fareMinINR: Number,
        fareMaxINR: Number,
        serviceRating: Number,
        provenance: { type: String, enum: ['SIMULATED', 'REAL_PUBLIC'], default: 'SIMULATED' },
      },
    ],
    partnerInterlineOptions: [
      {
        partnerAirline: String,
        partnerRoute: String,
        connectionHubIata: String,
        partnerAddonFareINR: Number,
        minConnectionMin: Number,
      },
    ],
    demandProfile: {
      localDailyDemandPax: { type: Number, default: 320 },
      connectingDailyDemandPax: { type: Number, default: 145 },
      avgMarketFareINR: { type: Number, default: 28000 },
      seasonalityPeakMonths: { type: [Number], default: [4, 5, 11, 12] },
      provenance: { type: String, enum: ['REAL_PUBLIC', 'SIMULATED'], default: 'SIMULATED' },
    },
    baseFaresINR: {
      economy: { type: Number, required: true },
      premiumEconomy: { type: Number, required: true },
      business: { type: Number, required: true },
    },
  },
  { timestamps: true }
);

export const Route = mongoose.model<IRoute>('Route', RouteSchema);
