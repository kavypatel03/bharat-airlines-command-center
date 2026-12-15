import mongoose, { Schema, type Document } from 'mongoose';

export type AssistantCommandIntent =
  | 'PAUSE_AUTOPILOT'
  | 'RESUME_AUTOPILOT'
  | 'START_ROUTE_SERVICE'
  | 'START_INTERNATIONAL_SERVICE'
  | 'CANCEL_SCHEDULED_FLIGHTS'
  | 'APPLY_FOR_LOAN';

export interface IAssistantCommand extends Document {
  commandCode: string;
  actorUserId: string;
  intent: AssistantCommandIntent;
  commandText: string;
  summary: string;
  payload: Record<string, unknown>;
  status: 'PREVIEWED' | 'EXECUTING' | 'EXECUTED' | 'FAILED' | 'EXPIRED';
  expiresAt: Date;
  resultSummary?: string;
  executedAt?: Date;
}

const AssistantCommandSchema = new Schema<IAssistantCommand>(
  {
    commandCode: { type: String, required: true, unique: true },
    actorUserId: { type: String, required: true, index: true },
    intent: {
      type: String,
      enum: ['PAUSE_AUTOPILOT', 'RESUME_AUTOPILOT', 'START_ROUTE_SERVICE', 'START_INTERNATIONAL_SERVICE', 'CANCEL_SCHEDULED_FLIGHTS', 'APPLY_FOR_LOAN'],
      required: true,
    },
    commandText: { type: String, required: true, maxlength: 500 },
    summary: { type: String, required: true },
    payload: { type: Schema.Types.Mixed, default: {} },
    status: {
      type: String,
      enum: ['PREVIEWED', 'EXECUTING', 'EXECUTED', 'FAILED', 'EXPIRED'],
      default: 'PREVIEWED',
      index: true,
    },
    expiresAt: { type: Date, required: true, index: { expires: 0 } },
    resultSummary: String,
    executedAt: Date,
  },
  { timestamps: true }
);

export const AssistantCommand = mongoose.model<IAssistantCommand>('AssistantCommand', AssistantCommandSchema);
