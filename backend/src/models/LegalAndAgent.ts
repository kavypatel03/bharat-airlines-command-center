import mongoose, { Schema, type Document } from 'mongoose';

export interface ILegalCheckLog extends Document {
  checkCode: string;
  entityType: 'OFFER' | 'FARE' | 'CONTRACT' | 'ROSTER' | 'DISCOUNT' | 'PARTNER_MESSAGE' | 'ADVERTISING';
  entitySummary: string;
  jurisdictions: string[];
  passed: boolean;
  blockedReasons: string[];
  rulesChecked: Array<{
    ruleId: string;
    law: string;
    passed: boolean;
    explanation: string;
  }>;
  checkedAt: Date;
}

const LegalCheckLogSchema = new Schema<ILegalCheckLog>(
  {
    checkCode: { type: String, required: true, unique: true },
    entityType: {
      type: String,
      enum: ['OFFER', 'FARE', 'CONTRACT', 'ROSTER', 'DISCOUNT', 'PARTNER_MESSAGE', 'ADVERTISING'],
      required: true,
    },
    entitySummary: { type: String, required: true },
    jurisdictions: { type: [String], default: ['IN_DGCA', 'IN_CPA_2019', 'IN_DPDP_2023'] },
    passed: { type: Boolean, required: true },
    blockedReasons: { type: [String], default: [] },
    rulesChecked: [
      {
        ruleId: String,
        law: String,
        passed: Boolean,
        explanation: String,
      },
    ],
    checkedAt: { type: Date, default: Date.now },
  },
  { timestamps: true }
);

export const LegalCheckLog = mongoose.model<ILegalCheckLog>('LegalCheckLog', LegalCheckLogSchema);

export interface IAiAgentProfile extends Document {
  agentId: string;
  name: string;
  roleTitle: string;
  tier: 'C_SUITE' | 'SPECIALIST' | 'BANK';
  department: string;
  voiceProfile: {
    pitch: number;
    rate: number;
    personaTone: string;
    gender?: 'M' | 'F';
    lang?: string;
    voiceSlot?: number;
  };
  autonomousLimitKey?: string;
  status: 'ACTIVE' | 'IDLE' | 'MEETING';
  lastActivitySummary: string;
  activityLog: Array<{
    timestamp: Date;
    simDate: Date;
    action: string;
    reason: string;
    autonomousExecuted: boolean;
    amountINR?: number;
  }>;
}

const AiAgentProfileSchema = new Schema<IAiAgentProfile>(
  {
    agentId: { type: String, required: true, unique: true },
    name: { type: String, required: true },
    roleTitle: { type: String, required: true },
    tier: { type: String, enum: ['C_SUITE', 'SPECIALIST', 'BANK'], required: true },
    department: { type: String, required: true },
    voiceProfile: {
      pitch: { type: Number, default: 1.0 },
      rate: { type: Number, default: 1.0 },
      personaTone: { type: String, default: 'Executive Analytical' },
      gender: { type: String, enum: ['M', 'F'], default: 'M' },
      lang: { type: String, default: 'en-IN' },
      voiceSlot: { type: Number, default: 0 },
    },
    autonomousLimitKey: String,
    status: { type: String, enum: ['ACTIVE', 'IDLE', 'MEETING'], default: 'ACTIVE' },
    lastActivitySummary: { type: String, default: 'Monitoring airline KPIs.' },
    activityLog: [
      {
        timestamp: { type: Date, default: Date.now },
        simDate: Date,
        action: String,
        reason: String,
        autonomousExecuted: Boolean,
        amountINR: Number,
      },
    ],
  },
  { timestamps: true }
);

export const AiAgentProfile = mongoose.model<IAiAgentProfile>('AiAgentProfile', AiAgentProfileSchema);

export interface IDecisionInboxItem extends Document {
  inboxCode: string;
  title: string;
  moduleSection: 'FLEET' | 'ROUTES' | 'HUBS' | 'CREW' | 'FUEL' | 'PRICING' | 'FINANCE' | 'HOTELS_PARTNERS' | 'CORPORATE' | 'OPERATIONS' | 'LEGAL';
  urgency: 'CRITICAL' | 'HIGH' | 'MEDIUM' | 'LOW';
  raisedByAgentId: string;
  raisedByAgentName: string;
  summary: string;
  amountINR: number;
  bestCaseINR: number;
  expectedCaseINR: number;
  worstCaseINR: number;
  recommendation: string;
  whatNotToDo: string;
  risks: string[];
  ifWaitConsequence: string;
  actionType: string;
  actionPayload: Record<string, unknown>;
  status: 'PENDING' | 'APPROVED' | 'CHANGED' | 'REJECTED' | 'IGNORED';
  mdResponseNote?: string;
  resolvedAt?: Date;
}

const DecisionInboxItemSchema = new Schema<IDecisionInboxItem>(
  {
    inboxCode: { type: String, required: true, unique: true },
    title: { type: String, required: true },
    moduleSection: { type: String, required: true },
    urgency: { type: String, enum: ['CRITICAL', 'HIGH', 'MEDIUM', 'LOW'], default: 'MEDIUM' },
    raisedByAgentId: { type: String, required: true },
    raisedByAgentName: { type: String, required: true },
    summary: { type: String, required: true },
    amountINR: { type: Number, default: 0 },
    bestCaseINR: { type: Number, default: 0 },
    expectedCaseINR: { type: Number, default: 0 },
    worstCaseINR: { type: Number, default: 0 },
    recommendation: { type: String, required: true },
    whatNotToDo: { type: String, default: 'Avoid over-committing fixed capital before load factor validation.' },
    risks: { type: [String], default: [] },
    ifWaitConsequence: { type: String, required: true },
    actionType: { type: String, required: true },
    actionPayload: { type: Schema.Types.Mixed, default: {} },
    status: { type: String, enum: ['PENDING', 'APPROVED', 'CHANGED', 'REJECTED', 'IGNORED'], default: 'PENDING', index: true },
    mdResponseNote: String,
    resolvedAt: Date,
  },
  { timestamps: true }
);

export const DecisionInboxItem = mongoose.model<IDecisionInboxItem>('DecisionInboxItem', DecisionInboxItemSchema);

export interface IBoardroomMeeting extends Document {
  meetingCode: string;
  title: string;
  agenda: string[];
  attendeeIds: string[];
  transcript: Array<{
    speakerId: string;
    speakerName: string;
    speakerRole: string;
    text: string;
    disagreesWith?: string;
    timestamp: Date;
  }>;
  minutesSummary: string;
  proposedActionItems: Array<{
    description: string;
    ownerAgent: string;
    requiresMdInboxClick: boolean;
    confirmedByMd: boolean;
  }>;
  contextState?: {
    lastTopic?: string;
    pendingProposal?: {
      type: 'NEW_ROUTE' | 'ACQUIRE_FLEET' | 'SEED_CAPITAL' | 'LOAN_APPLICATION' | 'HIRE_CREW' | 'PRICING_STRATEGY';
      summary: string;
      payload: Record<string, unknown>;
    };
    candidatesDiscussed?: Array<Record<string, unknown>>;
    lastExecutedAction?: string;
  };
  status: 'ACTIVE' | 'CONCLUDED';
}

const BoardroomMeetingSchema = new Schema<IBoardroomMeeting>(
  {
    meetingCode: { type: String, required: true, unique: true },
    title: { type: String, required: true },
    agenda: { type: [String], default: [] },
    attendeeIds: { type: [String], required: true },
    transcript: [
      {
        speakerId: String,
        speakerName: String,
        speakerRole: String,
        text: String,
        disagreesWith: String,
        timestamp: { type: Date, default: Date.now },
      },
    ],
    minutesSummary: { type: String, default: '' },
    proposedActionItems: [
      {
        description: String,
        ownerAgent: String,
        requiresMdInboxClick: Boolean,
        confirmedByMd: Boolean,
      },
    ],
    contextState: { type: Schema.Types.Mixed, default: {} },
    status: { type: String, enum: ['ACTIVE', 'CONCLUDED'], default: 'ACTIVE' },
  },
  { timestamps: true }
);

export const BoardroomMeeting = mongoose.model<IBoardroomMeeting>('BoardroomMeeting', BoardroomMeetingSchema);
