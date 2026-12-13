import mongoose, { Schema, type Document } from 'mongoose';

export interface IFxRate extends Document {
  pair: string; // e.g. AED_INR, USD_INR, EUR_INR, GBP_INR, SGD_INR
  rateToINR: number;
  source: string;
  provenance: 'REAL_PUBLIC' | 'OPEN_LIVE' | 'SIMULATED';
  updatedAt: Date;
}

const FxRateSchema = new Schema<IFxRate>(
  {
    pair: { type: String, required: true, unique: true, uppercase: true },
    rateToINR: { type: Number, required: true },
    source: { type: String, default: 'RBI / Open Exchange Reference' },
    provenance: { type: String, enum: ['REAL_PUBLIC', 'OPEN_LIVE', 'SIMULATED'], default: 'REAL_PUBLIC' },
  },
  { timestamps: true }
);

export const FxRate = mongoose.model<IFxRate>('FxRate', FxRateSchema);
