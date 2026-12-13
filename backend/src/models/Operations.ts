import mongoose, { Schema, type Document } from 'mongoose';

export interface ICaterer extends Document {
  name: string;
  hubIata: string;
  qualityTier: 'VALUE_BISTRO' | 'REGIONAL_ROYAL' | 'EXECUTIVE_DINING';
  costPerMealINR: number;
  foodSafetyRating: number; // 1-100
  passengerFeedbackScore: number; // 1-5
  specialDietsSupported: string[];
  sampleMenus: Array<{
    routeBand: 'SHORT_HAUL' | 'MEDIUM_HAUL' | 'LONG_HAUL';
    title: string;
    items: string[];
  }>;
  onTimeDeliveryPct: number;
}

const CatererSchema = new Schema<ICaterer>(
  {
    name: { type: String, required: true },
    hubIata: { type: String, required: true, uppercase: true },
    qualityTier: {
      type: String,
      enum: ['VALUE_BISTRO', 'REGIONAL_ROYAL', 'EXECUTIVE_DINING'],
      required: true,
    },
    costPerMealINR: { type: Number, required: true },
    foodSafetyRating: { type: Number, default: 97 },
    passengerFeedbackScore: { type: Number, default: 4.5 },
    specialDietsSupported: { type: [String], default: ['VEG_INDIAN', 'JAIN', 'DIABETIC', 'CHILD_MEAL'] },
    sampleMenus: [
      {
        routeBand: { type: String, enum: ['SHORT_HAUL', 'MEDIUM_HAUL', 'LONG_HAUL'] },
        title: String,
        items: [String],
      },
    ],
    onTimeDeliveryPct: { type: Number, default: 98.2 },
  },
  { timestamps: true }
);

export const Caterer = mongoose.model<ICaterer>('Caterer', CatererSchema);

export interface IPassengerCareCase extends Document {
  caseCode: string;
  pnr: string;
  flightNumber: string;
  passengerName: string;
  issueType: 'DELAY' | 'CANCELLATION' | 'DENIED_BOARDING' | 'LOST_BAGGAGE' | 'COMPLAINT';
  applicableLaw: 'DGCA_CAR' | 'EU261' | 'UK261' | 'MONTREAL_CONVENTION';
  delayHours: number;
  compensationINR: number;
  mealsProvided: boolean;
  hotelProvided: boolean;
  rebookedFlightNumber?: string;
  status: 'OPEN' | 'RESOLVED' | 'COMPENSATED';
  notes: string;
}

const PassengerCareCaseSchema = new Schema<IPassengerCareCase>(
  {
    caseCode: { type: String, required: true, unique: true },
    pnr: { type: String, required: true },
    flightNumber: { type: String, required: true },
    passengerName: { type: String, required: true },
    issueType: {
      type: String,
      enum: ['DELAY', 'CANCELLATION', 'DENIED_BOARDING', 'LOST_BAGGAGE', 'COMPLAINT'],
      required: true,
    },
    applicableLaw: {
      type: String,
      enum: ['DGCA_CAR', 'EU261', 'UK261', 'MONTREAL_CONVENTION'],
      default: 'DGCA_CAR',
    },
    delayHours: { type: Number, default: 0 },
    compensationINR: { type: Number, default: 0 },
    mealsProvided: { type: Boolean, default: false },
    hotelProvided: { type: Boolean, default: false },
    rebookedFlightNumber: String,
    status: { type: String, enum: ['OPEN', 'RESOLVED', 'COMPENSATED'], default: 'OPEN' },
    notes: { type: String, default: '' },
  },
  { timestamps: true }
);

export const PassengerCareCase = mongoose.model<IPassengerCareCase>('PassengerCareCase', PassengerCareCaseSchema);

export interface ISafetyLog extends Document {
  eventCode: string;
  aircraftRegistration: string;
  flightNumber?: string;
  category: 'CHECK_SIGNOFF' | 'DEFECT_REPORT' | 'INCIDENT' | 'SAFETY_BLOCK' | 'AUDIT';
  severity: 'INFO' | 'WARNING' | 'CRITICAL_NO_GO';
  description: string;
  signedOffBy?: string;
  inspectorLicence?: string;
  blockedDispatch: boolean;
  occurredAt: Date;
}

const SafetyLogSchema = new Schema<ISafetyLog>(
  {
    eventCode: { type: String, required: true, unique: true },
    aircraftRegistration: { type: String, required: true },
    flightNumber: String,
    category: {
      type: String,
      enum: ['CHECK_SIGNOFF', 'DEFECT_REPORT', 'INCIDENT', 'SAFETY_BLOCK', 'AUDIT'],
      required: true,
    },
    severity: { type: String, enum: ['INFO', 'WARNING', 'CRITICAL_NO_GO'], default: 'INFO' },
    description: { type: String, required: true },
    signedOffBy: String,
    inspectorLicence: String,
    blockedDispatch: { type: Boolean, default: false },
    occurredAt: { type: Date, default: Date.now },
  },
  { timestamps: true }
);

export const SafetyLog = mongoose.model<ISafetyLog>('SafetyLog', SafetyLogSchema);
