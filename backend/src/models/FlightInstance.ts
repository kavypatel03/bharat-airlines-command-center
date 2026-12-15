import mongoose, { Schema, type Document } from 'mongoose';

export type FlightStatus =
  | 'SCHEDULED'
  | 'BOARDING'
  | 'DEPARTED'
  | 'IN_AIR'
  | 'LANDED'
  | 'DELAYED'
  | 'DIVERTED'
  | 'CANCELLED';

export type TurnaroundStepName =
  | 'CHOCKS_ON'
  | 'DEPLANING'
  | 'CLEANING'
  | 'CATERING_LOAD'
  | 'FUELING'
  | 'BAGGAGE_TRANSFER'
  | 'CREW_CHANGE'
  | 'BOARDING'
  | 'DOOR_CLOSE'
  | 'PUSHBACK';

export interface IFareBucket {
  code: string; // e.g. Y1, Y2, Y3, W1, W2, J1, J2
  cabin: 'ECONOMY' | 'PREMIUM_ECONOMY' | 'BUSINESS';
  allocatedSeats: number;
  soldSeats: number;
  basePriceINR: number;
  currentPriceINR: number;
}

export interface IFlightInstance extends Document {
  flightNumber: string; // e.g. BH101
  routeId: mongoose.Types.ObjectId;
  routeCode: string;
  originIata: string;
  destinationIata: string;
  aircraftId: mongoose.Types.ObjectId;
  aircraftRegistration: string;
  aircraftModel: string;
  scheduledDeparture: Date;
  scheduledArrival: Date;
  estimatedDeparture: Date;
  estimatedArrival: Date;
  dayOfWeek: number; // 0-6
  bankWave: 'MORNING_BANK' | 'MIDDAY_BANK' | 'NIGHT_INTL_BANK';
  status: FlightStatus;
  delayMinutes: number;
  delayReason?: string;
  cancelReason?: string;
  delayChainParentFlightId?: mongoose.Types.ObjectId;
  progressPct: number;
  currentLat?: number;
  currentLon?: number;
  altitudeFt?: number;
  seatCapacity: {
    economy: number;
    premiumEconomy: number;
    business: number;
  };
  seatsSold: {
    economy: number;
    premiumEconomy: number;
    business: number;
  };
  seatsHeld: {
    economy: number;
    premiumEconomy: number;
    business: number;
  };
  occupiedSeatNumbers: string[];
  fareBuckets: IFareBucket[];
  crewAssigned: Array<{
    staffId: mongoose.Types.ObjectId;
    name: string;
    role: string;
  }>;
  fuelPlan: {
    tripFuelLiters: number;
    reserveFuelLiters: number;
    alternateFuelLiters: number;
    goAroundFuelLiters: number;
    tankeredExtraLiters: number;
    refuelAirportIata: string;
    supplier: string;
    fxRateToINR: number;
    totalFuelCostINR: number;
    tankeringNetSavingINR: number;
  };
  turnaround: {
    gate: string;
    currentStepIndex: number;
    totalMinutesElapsed: number;
    targetTurnaroundMin: number;
    steps: Array<{
      name: TurnaroundStepName;
      status: 'PENDING' | 'IN_PROGRESS' | 'DONE' | 'DELAYED';
      durationMin: number;
      equipmentRequired?: string;
    }>;
  };
  catering: {
    catererName: string;
    qualityTier: 'VALUE_BISTRO' | 'REGIONAL_ROYAL' | 'EXECUTIVE_DINING';
    mealsOrdered: number;
    specialMeals: number;
    celebrationCakesLoaded: number;
    celebrationBouquetsLoaded: number;
    costINR: number;
    delayedCatering: boolean;
  };
  events: Array<{
    type:
      | 'GO_AROUND'
      | 'BIRD_STRIKE'
      | 'MEDICAL_EMERGENCY'
      | 'TECH_FAULT'
      | 'ATC_HOLD'
      | 'RUNWAY_CLOSURE'
      | 'SECURITY_ALERT'
      | 'LOST_BAGGAGE'
      | 'WEATHER_DELAY';
    description: string;
    delayAddedMin: number;
    costINR: number;
    handlingSteps: string[];
    occurredAt: Date;
  }>;
  financials: {
    revenueINR: number;
    operatingCostINR: number;
    profitINR: number;
  };
}

const FlightInstanceSchema = new Schema<IFlightInstance>(
  {
    flightNumber: { type: String, required: true, index: true },
    routeId: { type: Schema.Types.ObjectId, ref: 'Route', required: true },
    routeCode: { type: String, required: true },
    originIata: { type: String, required: true, uppercase: true, index: true },
    destinationIata: { type: String, required: true, uppercase: true, index: true },
    aircraftId: { type: Schema.Types.ObjectId, ref: 'Aircraft', required: true },
    aircraftRegistration: { type: String, required: true },
    aircraftModel: { type: String, required: true },
    scheduledDeparture: { type: Date, required: true, index: true },
    scheduledArrival: { type: Date, required: true },
    estimatedDeparture: { type: Date, required: true },
    estimatedArrival: { type: Date, required: true },
    dayOfWeek: { type: Number, default: 1 },
    bankWave: {
      type: String,
      enum: ['MORNING_BANK', 'MIDDAY_BANK', 'NIGHT_INTL_BANK'],
      default: 'NIGHT_INTL_BANK',
    },
    status: {
      type: String,
      enum: ['SCHEDULED', 'BOARDING', 'DEPARTED', 'IN_AIR', 'LANDED', 'DELAYED', 'DIVERTED', 'CANCELLED'],
      default: 'SCHEDULED',
      index: true,
    },
    delayMinutes: { type: Number, default: 0 },
    delayReason: String,
    cancelReason: String,
    delayChainParentFlightId: { type: Schema.Types.ObjectId, ref: 'FlightInstance' },
    progressPct: { type: Number, default: 0 },
    currentLat: Number,
    currentLon: Number,
    altitudeFt: Number,
    seatCapacity: {
      economy: { type: Number, required: true },
      premiumEconomy: { type: Number, required: true },
      business: { type: Number, required: true },
    },
    seatsSold: {
      economy: { type: Number, default: 0 },
      premiumEconomy: { type: Number, default: 0 },
      business: { type: Number, default: 0 },
    },
    seatsHeld: {
      economy: { type: Number, default: 0 },
      premiumEconomy: { type: Number, default: 0 },
      business: { type: Number, default: 0 },
    },
    occupiedSeatNumbers: { type: [String], default: [] },
    fareBuckets: [
      {
        code: String,
        cabin: { type: String, enum: ['ECONOMY', 'PREMIUM_ECONOMY', 'BUSINESS'] },
        allocatedSeats: Number,
        soldSeats: { type: Number, default: 0 },
        basePriceINR: Number,
        currentPriceINR: Number,
      },
    ],
    crewAssigned: [
      {
        staffId: { type: Schema.Types.ObjectId, ref: 'Staff' },
        name: String,
        role: String,
      },
    ],
    fuelPlan: {
      tripFuelLiters: { type: Number, default: 12000 },
      reserveFuelLiters: { type: Number, default: 1200 },
      alternateFuelLiters: { type: Number, default: 1500 },
      goAroundFuelLiters: { type: Number, default: 600 },
      tankeredExtraLiters: { type: Number, default: 0 },
      refuelAirportIata: { type: String, default: 'DEL' },
      supplier: { type: String, default: 'IndianOil Aviation' },
      fxRateToINR: { type: Number, default: 1 },
      totalFuelCostINR: { type: Number, default: 1180000 },
      tankeringNetSavingINR: { type: Number, default: 0 },
    },
    turnaround: {
      gate: { type: String, default: 'T3-G14' },
      currentStepIndex: { type: Number, default: 0 },
      totalMinutesElapsed: { type: Number, default: 0 },
      targetTurnaroundMin: { type: Number, default: 65 },
      steps: [
        {
          name: String,
          status: { type: String, enum: ['PENDING', 'IN_PROGRESS', 'DONE', 'DELAYED'], default: 'PENDING' },
          durationMin: Number,
          equipmentRequired: String,
        },
      ],
    },
    catering: {
      catererName: { type: String, default: 'TajSATS Air Catering' },
      qualityTier: {
        type: String,
        enum: ['VALUE_BISTRO', 'REGIONAL_ROYAL', 'EXECUTIVE_DINING'],
        default: 'REGIONAL_ROYAL',
      },
      mealsOrdered: { type: Number, default: 180 },
      specialMeals: { type: Number, default: 18 },
      celebrationCakesLoaded: { type: Number, default: 0 },
      celebrationBouquetsLoaded: { type: Number, default: 0 },
      costINR: { type: Number, default: 112000 },
      delayedCatering: { type: Boolean, default: false },
    },
    events: [
      {
        type: { type: String },
        description: String,
        delayAddedMin: Number,
        costINR: Number,
        handlingSteps: [String],
        occurredAt: Date,
      },
    ],
    financials: {
      revenueINR: { type: Number, default: 0 },
      operatingCostINR: { type: Number, default: 0 },
      profitINR: { type: Number, default: 0 },
    },
  },
  { timestamps: true }
);

export const FlightInstance = mongoose.model<IFlightInstance>('FlightInstance', FlightInstanceSchema);
