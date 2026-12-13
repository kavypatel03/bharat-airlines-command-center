import mongoose, { Schema, type Document } from 'mongoose';

export type UserRole = 'MD' | 'CUSTOMER' | 'CORPORATE_ADMIN' | 'CORPORATE_EMPLOYEE';

export interface IUser extends Document {
  email: string;
  passwordHash: string;
  fullName: string;
  role: UserRole;
  phone?: string;
  preferredLanguage: 'en' | 'hi' | 'gu';
  dateOfBirth?: string; // YYYY-MM-DD
  anniversaryDate?: string; // YYYY-MM-DD
  passportNumberDemo?: string;
  passportDob?: string; // YYYY-MM-DD (used to verify birthday match!)
  homeCity?: string;
  segmentTag?: 'STUDENT' | 'FAMILY' | 'CORPORATE' | 'SENIOR' | 'TOURIST' | 'MIGRANT_WORKER';
  loyaltyTier?: 'NEEL' | 'RAJAT' | 'SWARNA' | 'MAHARAJA';
  loyaltyMiles: number;
  corporateAccountId?: mongoose.Types.ObjectId;
  consent: {
    partnerOffers: boolean;
    marketingEmails: boolean;
    birthdayAlerts: boolean;
    dataProcessingAccepted: boolean;
    consentedAt?: Date;
  };
  isDemoAccount: boolean;
  createdAt: Date;
  updatedAt: Date;
}

const UserSchema = new Schema<IUser>(
  {
    email: { type: String, required: true, unique: true, lowercase: true, trim: true },
    passwordHash: { type: String, required: true },
    fullName: { type: String, required: true, trim: true },
    role: {
      type: String,
      enum: ['MD', 'CUSTOMER', 'CORPORATE_ADMIN', 'CORPORATE_EMPLOYEE'],
      default: 'CUSTOMER',
    },
    phone: { type: String },
    preferredLanguage: { type: String, enum: ['en', 'hi', 'gu'], default: 'en' },
    dateOfBirth: { type: String },
    anniversaryDate: { type: String },
    passportNumberDemo: { type: String },
    passportDob: { type: String },
    homeCity: { type: String, default: 'Ahmedabad' },
    segmentTag: {
      type: String,
      enum: ['STUDENT', 'FAMILY', 'CORPORATE', 'SENIOR', 'TOURIST', 'MIGRANT_WORKER'],
      default: 'FAMILY',
    },
    loyaltyTier: {
      type: String,
      enum: ['NEEL', 'RAJAT', 'SWARNA', 'MAHARAJA'],
      default: 'NEEL',
    },
    loyaltyMiles: { type: Number, default: 0 },
    corporateAccountId: { type: Schema.Types.ObjectId, ref: 'CorporateAccount' },
    consent: {
      partnerOffers: { type: Boolean, default: false },
      marketingEmails: { type: Boolean, default: false },
      birthdayAlerts: { type: Boolean, default: true },
      dataProcessingAccepted: { type: Boolean, default: true },
      consentedAt: { type: Date },
    },
    isDemoAccount: { type: Boolean, default: false },
  },
  { timestamps: true }
);

export const User = mongoose.model<IUser>('User', UserSchema);
