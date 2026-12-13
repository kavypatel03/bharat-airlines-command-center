import mongoose, { Schema, type Document } from 'mongoose';

export type AviationRole =
  | 'CAPTAIN'
  | 'FIRST_OFFICER'
  | 'PURSER'
  | 'SENIOR_CABIN_CREW'
  | 'CABIN_ATTENDANT'
  | 'LAME'
  | 'INSPECTION_ENGINEER'
  | 'MECHANIC'
  | 'GROUND_HANDLER'
  | 'BAGGAGE_STAFF'
  | 'PUSHBACK_TUG_DRIVER'
  | 'DISPATCHER'
  | 'FLIGHT_OPS_OFFICER'
  | 'SECURITY_STAFF'
  | 'CUSTOMER_SERVICE'
  | 'LOUNGE_STAFF'
  | 'CATERING_COORDINATOR'
  | 'FINANCE_LEGAL_IT_ADMIN'
  | 'STATION_MANAGER';

export interface IStaff extends Document {
  employeeCode: string;
  fullName: string;
  role: AviationRole;
  department: 'FLIGHT_DECK' | 'CABIN' | 'ENGINEERING' | 'GROUND_OPS' | 'FLIGHT_OPS' | 'CUSTOMER_SERVICE' | 'CORPORATE_HQ';
  baseIata: string;
  licenceNumber: string;
  licenceExpiry: Date;
  medicalExpiry: Date;
  typeRatings: string[];
  monthlySalaryINR: number;
  joiningDate: Date;
  status: 'ACTIVE' | 'ON_DUTY' | 'RESTING' | 'STANDBY' | 'TRAINING' | 'SICK_LEAVE';
  dutyStats: {
    flightHoursLast7d: number;
    flightHoursLast30d: number;
    flightHoursLast365d: number;
    dutyHoursToday: number;
    lastDutyEndAt?: Date;
    minRestUntil?: Date;
  };
  trainingRecord: Array<{
    course: string;
    aircraftType?: string;
    mode: 'OWN_SIMULATOR' | 'RENTED_SIMULATOR' | 'CLASSROOM';
    completedAt: Date;
    validUntil: Date;
    costINR: number;
  }>;
  equipmentIssued: Array<{
    item: string;
    costINR: number;
    vendor: string;
    issuedAt: Date;
  }>;
  assignedLayoverHotel?: {
    hotelName: string;
    city: string;
    checkIn: Date;
    checkOut: Date;
    fixedBlockContract: boolean;
  };
}

const StaffSchema = new Schema<IStaff>(
  {
    employeeCode: { type: String, required: true, unique: true },
    fullName: { type: String, required: true },
    role: {
      type: String,
      enum: [
        'CAPTAIN',
        'FIRST_OFFICER',
        'PURSER',
        'SENIOR_CABIN_CREW',
        'CABIN_ATTENDANT',
        'LAME',
        'INSPECTION_ENGINEER',
        'MECHANIC',
        'GROUND_HANDLER',
        'BAGGAGE_STAFF',
        'PUSHBACK_TUG_DRIVER',
        'DISPATCHER',
        'FLIGHT_OPS_OFFICER',
        'SECURITY_STAFF',
        'CUSTOMER_SERVICE',
        'LOUNGE_STAFF',
        'CATERING_COORDINATOR',
        'FINANCE_LEGAL_IT_ADMIN',
        'STATION_MANAGER',
      ],
      required: true,
    },
    department: {
      type: String,
      enum: ['FLIGHT_DECK', 'CABIN', 'ENGINEERING', 'GROUND_OPS', 'FLIGHT_OPS', 'CUSTOMER_SERVICE', 'CORPORATE_HQ'],
      required: true,
    },
    baseIata: { type: String, required: true, uppercase: true },
    licenceNumber: { type: String, required: true },
    licenceExpiry: { type: Date, required: true },
    medicalExpiry: { type: Date, required: true },
    typeRatings: { type: [String], default: [] },
    monthlySalaryINR: { type: Number, required: true },
    joiningDate: { type: Date, default: Date.now },
    status: {
      type: String,
      enum: ['ACTIVE', 'ON_DUTY', 'RESTING', 'STANDBY', 'TRAINING', 'SICK_LEAVE'],
      default: 'ACTIVE',
    },
    dutyStats: {
      flightHoursLast7d: { type: Number, default: 14 },
      flightHoursLast30d: { type: Number, default: 52 },
      flightHoursLast365d: { type: Number, default: 610 },
      dutyHoursToday: { type: Number, default: 0 },
      lastDutyEndAt: Date,
      minRestUntil: Date,
    },
    trainingRecord: [
      {
        course: String,
        aircraftType: String,
        mode: { type: String, enum: ['OWN_SIMULATOR', 'RENTED_SIMULATOR', 'CLASSROOM'] },
        completedAt: Date,
        validUntil: Date,
        costINR: Number,
      },
    ],
    equipmentIssued: [
      {
        item: String,
        costINR: Number,
        vendor: String,
        issuedAt: Date,
      },
    ],
    assignedLayoverHotel: {
      hotelName: String,
      city: String,
      checkIn: Date,
      checkOut: Date,
      fixedBlockContract: Boolean,
    },
  },
  { timestamps: true }
);

export const Staff = mongoose.model<IStaff>('Staff', StaffSchema);

export interface IHiringPlan extends Document {
  title: string;
  role: AviationRole;
  headcount: number;
  baseIata: string;
  triggerReason: string;
  status: 'PENDING_MD_APPROVAL' | 'APPROVED' | 'INTERVIEWING' | 'COMPLETED' | 'REJECTED';
  costBreakdownINR: {
    advertising: number;
    agencyFees: number;
    interviews: number;
    medicalTests: number;
    backgroundChecks: number;
    uniformsAndGear: number;
    stationeryDiariesTools: number;
    trainingAndSimulator: number;
    salaryDuringTraining: number;
    totalINR: number;
  };
  candidatesCount: number;
  aiAdvisorNote: string;
}

const HiringPlanSchema = new Schema<IHiringPlan>(
  {
    title: { type: String, required: true },
    role: { type: String, required: true },
    headcount: { type: Number, required: true },
    baseIata: { type: String, required: true },
    triggerReason: { type: String, required: true },
    status: {
      type: String,
      enum: ['PENDING_MD_APPROVAL', 'APPROVED', 'INTERVIEWING', 'COMPLETED', 'REJECTED'],
      default: 'PENDING_MD_APPROVAL',
    },
    costBreakdownINR: {
      advertising: Number,
      agencyFees: Number,
      interviews: Number,
      medicalTests: Number,
      backgroundChecks: Number,
      uniformsAndGear: Number,
      stationeryDiariesTools: Number,
      trainingAndSimulator: Number,
      salaryDuringTraining: Number,
      totalINR: Number,
    },
    candidatesCount: { type: Number, default: 12 },
    aiAdvisorNote: { type: String, default: '' },
  },
  { timestamps: true }
);

export const HiringPlan = mongoose.model<IHiringPlan>('HiringPlan', HiringPlanSchema);
