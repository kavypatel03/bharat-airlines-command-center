import mongoose, { Schema, type Document } from 'mongoose';

export interface ILoanApplication extends Document {
  loanCode: string;
  bankName: string;
  requestedAmountINR: number;
  approvedAmountINR: number;
  tenureMonths: number;
  interestRatePct: number;
  monthlyEmiINR: number;
  remainingPrincipalINR: number;
  purpose: string;
  collateralOffered: string;
  mdPitchExplanation: string;
  status: 'IN_BANK_REVIEW' | 'NEEDS_MD_MEETING' | 'APPROVED' | 'APPROVED_HIGHER_RATE' | 'REJECTED' | 'ACTIVE_REPAYING' | 'PAID_OFF';
  bankEvaluation: {
    dscrRatio: number;
    debtToEquityRatio: number;
    collateralCoveragePct: number;
    rbiNormStatus: 'COMPLIANT' | 'BORDERLINE' | 'NON_COMPLIANT';
    hardQuestions: string[];
    decisionReason: string;
    operatingIncome90dINR?: number;
    operatingCashFlow90dINR?: number;
    eligibleCollateralINR?: number;
    existingDebtINR?: number;
  };
  aiAdviceSnapshot?: {
    agentName: string;
    suggestedAmountINR: number;
    riskNote: string;
  };
  repaymentsPaidCount: number;
  appliedAt: Date;
}

const LoanApplicationSchema = new Schema<ILoanApplication>(
  {
    loanCode: { type: String, required: true, unique: true },
    bankName: { type: String, default: 'Bharat Rashtriya Aviation Bank (Independent AI Credit Committee)' },
    requestedAmountINR: { type: Number, required: true },
    approvedAmountINR: { type: Number, default: 0 },
    tenureMonths: { type: Number, required: true },
    interestRatePct: { type: Number, default: 10.5 },
    monthlyEmiINR: { type: Number, default: 0 },
    remainingPrincipalINR: { type: Number, default: 0 },
    purpose: { type: String, required: true },
    collateralOffered: { type: String, required: true },
    mdPitchExplanation: { type: String, default: '' },
    status: {
      type: String,
      enum: ['IN_BANK_REVIEW', 'NEEDS_MD_MEETING', 'APPROVED', 'APPROVED_HIGHER_RATE', 'REJECTED', 'ACTIVE_REPAYING', 'PAID_OFF'],
      default: 'IN_BANK_REVIEW',
    },
    bankEvaluation: {
      dscrRatio: Number,
      debtToEquityRatio: Number,
      collateralCoveragePct: Number,
      rbiNormStatus: { type: String, enum: ['COMPLIANT', 'BORDERLINE', 'NON_COMPLIANT'] },
      hardQuestions: [String],
      decisionReason: String,
      operatingIncome90dINR: Number,
      operatingCashFlow90dINR: Number,
      eligibleCollateralINR: Number,
      existingDebtINR: Number,
    },
    aiAdviceSnapshot: {
      agentName: String,
      suggestedAmountINR: Number,
      riskNote: String,
    },
    repaymentsPaidCount: { type: Number, default: 0 },
    appliedAt: { type: Date, default: Date.now },
  },
  { timestamps: true }
);

export const LoanApplication = mongoose.model<ILoanApplication>('LoanApplication', LoanApplicationSchema);

export type ExpenseCategory =
  | 'AIRCRAFT_PURCHASE_LEASE'
  | 'ENGINES_SPARES'
  | 'FUEL'
  | 'CREW_STAFF_PAY'
  | 'HIRING'
  | 'TRAINING_SIMULATOR'
  | 'UNIFORMS_GEAR'
  | 'STATIONERY_DIARIES_PENS'
  | 'SOFTWARE_IT'
  | 'ELECTRICITY_UTILITIES'
  | 'GROUND_EQUIPMENT'
  | 'CATERING'
  | 'AIRPORT_CHARGES'
  | 'HOTELS_CREW_CUSTOMER'
  | 'TAXIS_BUSES'
  | 'MARKETING'
  | 'INSURANCE'
  | 'LEGAL_COMPLIANCE'
  | 'GST_TAX'
  | 'CUSTOMS_DUTY'
  | 'AUDIT_FEES';

export interface IExpenseRecord extends Document {
  expenseCode: string;
  category: ExpenseCategory;
  description: string;
  vendor: string;
  amountINR: number;
  taxINR: number;
  totalINR: number;
  approverLevel: 'MD_CEO' | 'CFO_AUTO' | 'DEPT_HEAD_AUTO';
  approvedBy: string;
  status: 'PENDING_MD_APPROVAL' | 'APPROVED' | 'REJECTED';
  simDate: Date;
  auditFlag?: string;
}

const ExpenseRecordSchema = new Schema<IExpenseRecord>(
  {
    expenseCode: { type: String, required: true, unique: true },
    category: { type: String, required: true },
    description: { type: String, required: true },
    vendor: { type: String, required: true },
    amountINR: { type: Number, required: true },
    taxINR: { type: Number, default: 0 },
    totalINR: { type: Number, required: true },
    approverLevel: { type: String, enum: ['MD_CEO', 'CFO_AUTO', 'DEPT_HEAD_AUTO'], default: 'MD_CEO' },
    approvedBy: { type: String, default: 'Pending' },
    status: { type: String, enum: ['PENDING_MD_APPROVAL', 'APPROVED', 'REJECTED'], default: 'PENDING_MD_APPROVAL' },
    simDate: { type: Date, default: Date.now },
    auditFlag: String,
  },
  { timestamps: true }
);

export const ExpenseRecord = mongoose.model<IExpenseRecord>('ExpenseRecord', ExpenseRecordSchema);

export interface IEquityOrIpo extends Document {
  roundName: string;
  instrument: 'SEED_CAPITAL' | 'PRIVATE_EQUITY' | 'IPO';
  investorName: string;
  amountRaisedINR: number;
  equityDilutedPct: number;
  impliedValuationINR: number;
  status: 'PENDING_MD_APPROVAL' | 'COMPLETED' | 'REJECTED';
  investorAgentAssessment: string;
  date: Date;
}

const EquityOrIpoSchema = new Schema<IEquityOrIpo>(
  {
    roundName: { type: String, required: true },
    instrument: { type: String, enum: ['SEED_CAPITAL', 'PRIVATE_EQUITY', 'IPO'], required: true },
    investorName: { type: String, required: true },
    amountRaisedINR: { type: Number, required: true },
    equityDilutedPct: { type: Number, required: true },
    impliedValuationINR: { type: Number, required: true },
    status: { type: String, enum: ['PENDING_MD_APPROVAL', 'COMPLETED', 'REJECTED'], default: 'PENDING_MD_APPROVAL' },
    investorAgentAssessment: { type: String, default: '' },
    date: { type: Date, default: Date.now },
  },
  { timestamps: true }
);

export const EquityOrIpo = mongoose.model<IEquityOrIpo>('EquityOrIpo', EquityOrIpoSchema);
