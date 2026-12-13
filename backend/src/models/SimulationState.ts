import mongoose, { Schema, type Document } from 'mongoose';

export type SimSpeedMode = 'PAUSED' | 'REALTIME' | 'HOUR_PER_TICK' | 'DAY_PER_TICK' | 'WEEK_PER_TICK' | 'MONTH_PER_TICK';

export interface ISnapshot {
  name: string;
  notes: string;
  simTime: Date;
  cashBalanceINR: number;
  fleetCount: number;
  activeHubs: string[];
  monthlyProfitINR: number;
  loadFactorPct: number;
  onTimePct: number;
  createdAt: Date;
}

export interface ISimulationState extends Document {
  key: string;
  simTime: Date;
  speedMode: SimSpeedMode;
  tickCount: number;
  startingCapitalINR: number;
  cashBalanceINR: number;
  totalRevenueINR: number;
  totalExpenseINR: number;
  minimumCashWarningINR: number;
  activeHubs: string[];
  hubChangesThisYear: number;
  lastHubChangeYear: number;
  lastDailyTickDate: string; // YYYY-MM-DD
  lastMonthlyTickMonth: string; // YYYY-MM
  lastWallTickAt: Date;
  agentSpendingLimits: {
    cateringOrderMaxINR: number;
    routineMaintenanceMaxINR: number;
    passengerCareMaxINR: number;
    hrSmallPurchaseMaxINR: number;
    fuelSpotAdjustmentMaxINR: number;
    marketingOfferMaxINR: number;
  };
  aiEngineMode: 'OLLAMA_AUTO' | 'HYBRID_ML_RULES';
  tutorialCompleted: boolean;
  snapshots: ISnapshot[];
  updatedAt: Date;
}

const SimulationStateSchema = new Schema<ISimulationState>(
  {
    key: { type: String, required: true, unique: true, default: 'GLOBAL_SIM' },
    simTime: { type: Date, required: true, default: () => new Date('2026-12-14T06:00:00.000Z') },
    speedMode: {
      type: String,
      enum: ['PAUSED', 'REALTIME', 'HOUR_PER_TICK', 'DAY_PER_TICK', 'WEEK_PER_TICK', 'MONTH_PER_TICK'],
      default: 'REALTIME',
    },
    tickCount: { type: Number, default: 0 },
    startingCapitalINR: { type: Number, default: 25000000000 }, // ₹2,500 Cr starting equity capital
    cashBalanceINR: { type: Number, default: 18500000000 },
    totalRevenueINR: { type: Number, default: 0 },
    totalExpenseINR: { type: Number, default: 0 },
    minimumCashWarningINR: { type: Number, default: 1500000000 }, // ₹150 Cr runway alert threshold
    activeHubs: { type: [String], default: ['DEL', 'BOM', 'BLR'] },
    hubChangesThisYear: { type: Number, default: 0 },
    lastHubChangeYear: { type: Number, default: 2026 },
    lastDailyTickDate: { type: String, default: '2026-12-14' },
    lastMonthlyTickMonth: { type: String, default: '2026-12' },
    lastWallTickAt: { type: Date, default: Date.now },
    agentSpendingLimits: {
      cateringOrderMaxINR: { type: Number, default: 500000 },
      routineMaintenanceMaxINR: { type: Number, default: 1200000 },
      passengerCareMaxINR: { type: Number, default: 300000 },
      hrSmallPurchaseMaxINR: { type: Number, default: 250000 },
      fuelSpotAdjustmentMaxINR: { type: Number, default: 800000 },
      marketingOfferMaxINR: { type: Number, default: 400000 },
    },
    aiEngineMode: { type: String, enum: ['OLLAMA_AUTO', 'HYBRID_ML_RULES'], default: 'OLLAMA_AUTO' },
    tutorialCompleted: { type: Boolean, default: false },
    snapshots: [
      {
        name: String,
        notes: String,
        simTime: Date,
        cashBalanceINR: Number,
        fleetCount: Number,
        activeHubs: [String],
        monthlyProfitINR: Number,
        loadFactorPct: Number,
        onTimePct: Number,
        createdAt: { type: Date, default: Date.now },
      },
    ],
  },
  { timestamps: true }
);

export const SimulationState = mongoose.model<ISimulationState>('SimulationState', SimulationStateSchema);
