import mongoose, { Schema, type Document } from 'mongoose';

export type LedgerSection =
  | 'FINANCE'
  | 'FLEET'
  | 'CREW'
  | 'ROUTES'
  | 'CONTRACTS'
  | 'PRICING'
  | 'OPERATIONS'
  | 'LEGAL'
  | 'AI_MEETING';

export type LedgerSubSection =
  | 'LOANS'
  | 'LEASES'
  | 'AIRCRAFT_PURCHASES'
  | 'INVESTOR_SHARES'
  | 'OPERATING_EXPENSES'
  | 'SALARIES_HIRING'
  | 'MD_COMPENSATION'
  | 'MD_PERSONAL_DRAWS'
  | 'FOUNDER_CONTRIBUTIONS'
  | 'FUEL_PAYMENTS'
  | 'HOTEL_TAXI_BUS'
  | 'TAXES_DUTIES'
  | 'AUDIT_NOTES'
  | 'TICKET_REVENUE'
  | 'FLEET_DECISION'
  | 'ROUTE_SCHEDULE'
  | 'ROSTER_HR'
  | 'CONTRACT_DEAL'
  | 'MEETING_MINUTES'
  | 'COMPLIANCE_CHECK';

export interface IAuditLedger extends Document {
  entryNumber: number;
  simDate: Date;
  wallTimestamp: Date;
  actorType: 'MD' | 'AI_AGENT' | 'CUSTOMER' | 'CORPORATE' | 'SYSTEM';
  actorName: string;
  section: LedgerSection;
  subSection: LedgerSubSection;
  expenseCategory?: string;
  direction: 'INFLOW' | 'OUTFLOW' | 'INFO';
  amountINR: number;
  taxINR: number;
  gstSacCode?: string;
  vendorOrCounterparty: string;
  reason: string;
  aiAdviceShown?: {
    agentName: string;
    recommendation: string;
    bestCaseINR?: number;
    worstCaseINR?: number;
    riskNote?: string;
  };
  mdDecision: 'APPROVED' | 'CHANGED' | 'IGNORED' | 'REJECTED' | 'SELF_EXECUTED' | 'AUTO_WITHIN_LIMIT';
  approverLevel: 'MD_CEO' | 'C_SUITE_AUTO' | 'CUSTOMER_CHECKOUT' | 'SYSTEM';
  resultSummary: string;
  correctionOfId?: mongoose.Types.ObjectId;
  referenceModel?: string;
  referenceId?: string;
  provenance: 'REAL_PUBLIC' | 'SIMULATED' | 'OPEN_LIVE';
}

const AuditLedgerSchema = new Schema<IAuditLedger>(
  {
    entryNumber: { type: Number, required: true, unique: true },
    simDate: { type: Date, required: true, index: true },
    wallTimestamp: { type: Date, default: Date.now, immutable: true },
    actorType: {
      type: String,
      enum: ['MD', 'AI_AGENT', 'CUSTOMER', 'CORPORATE', 'SYSTEM'],
      required: true,
    },
    actorName: { type: String, required: true },
    section: {
      type: String,
      enum: ['FINANCE', 'FLEET', 'CREW', 'ROUTES', 'CONTRACTS', 'PRICING', 'OPERATIONS', 'LEGAL', 'AI_MEETING'],
      required: true,
      index: true,
    },
    subSection: {
      type: String,
      enum: [
        'LOANS',
        'LEASES',
        'AIRCRAFT_PURCHASES',
        'INVESTOR_SHARES',
        'OPERATING_EXPENSES',
        'SALARIES_HIRING',
        'MD_COMPENSATION',
        'MD_PERSONAL_DRAWS',
        'FOUNDER_CONTRIBUTIONS',
        'FUEL_PAYMENTS',
        'HOTEL_TAXI_BUS',
        'TAXES_DUTIES',
        'AUDIT_NOTES',
        'TICKET_REVENUE',
        'FLEET_DECISION',
        'ROUTE_SCHEDULE',
        'ROSTER_HR',
        'CONTRACT_DEAL',
        'MEETING_MINUTES',
        'COMPLIANCE_CHECK',
      ],
      required: true,
      index: true,
    },
    expenseCategory: { type: String },
    direction: { type: String, enum: ['INFLOW', 'OUTFLOW', 'INFO'], default: 'INFO' },
    amountINR: { type: Number, default: 0 },
    taxINR: { type: Number, default: 0 },
    gstSacCode: { type: String },
    vendorOrCounterparty: { type: String, default: 'Internal' },
    reason: { type: String, required: true },
    aiAdviceShown: {
      agentName: String,
      recommendation: String,
      bestCaseINR: Number,
      worstCaseINR: Number,
      riskNote: String,
    },
    mdDecision: {
      type: String,
      enum: ['APPROVED', 'CHANGED', 'IGNORED', 'REJECTED', 'SELF_EXECUTED', 'AUTO_WITHIN_LIMIT'],
      required: true,
    },
    approverLevel: {
      type: String,
      enum: ['MD_CEO', 'C_SUITE_AUTO', 'CUSTOMER_CHECKOUT', 'SYSTEM'],
      default: 'MD_CEO',
    },
    resultSummary: { type: String, required: true },
    correctionOfId: { type: Schema.Types.ObjectId, ref: 'AuditLedger' },
    referenceModel: { type: String },
    referenceId: { type: String },
    provenance: { type: String, enum: ['REAL_PUBLIC', 'SIMULATED', 'OPEN_LIVE'], default: 'SIMULATED' },
  },
  { timestamps: false }
);

// Enforce true accounting immutability: records cannot be mutated or deleted, only corrected by a new entry.
const blockMutation = function (this: unknown) {
  throw new Error('AuditLedger entries are immutable. Create a new entry with correctionOfId instead.');
};

AuditLedgerSchema.pre('updateOne', blockMutation);
AuditLedgerSchema.pre('updateMany', blockMutation);
AuditLedgerSchema.pre('findOneAndUpdate', blockMutation);
AuditLedgerSchema.pre('deleteOne', blockMutation);
AuditLedgerSchema.pre('deleteMany', blockMutation);
AuditLedgerSchema.pre('findOneAndDelete', blockMutation);

export const AuditLedger = mongoose.model<IAuditLedger>('AuditLedger', AuditLedgerSchema);
