import mongoose, { Schema, type Document } from 'mongoose';

export interface IPassengerDetail {
  fullName: string;
  gender?: string;
  dateOfBirth: string; // YYYY-MM-DD
  anniversaryDate?: string; // YYYY-MM-DD
  passportNumberDemo: string;
  passportDob: string; // YYYY-MM-DD
  isBirthdayMatch: boolean;
  isAnniversaryMatch: boolean;
  birthdayVerifiedByPassport: boolean;
  seatNumber: string;
  mealPreference: 'VEG_INDIAN' | 'JAIN' | 'NON_VEG' | 'DIABETIC' | 'CHILD_MEAL' | 'CELEBRATION_SPECIAL';
  extraBagsKg: number;
  childDiscountApplied: boolean;
}

export interface IBooking extends Document {
  pnr: string;
  userId?: mongoose.Types.ObjectId;
  corporateAccountId?: mongoose.Types.ObjectId;
  flightInstanceId: mongoose.Types.ObjectId;
  flightNumber: string;
  routeCode: string;
  travelDate: string; // YYYY-MM-DD
  cabin: 'ECONOMY' | 'PREMIUM_ECONOMY' | 'BUSINESS';
  fareBucketCode: string;
  passengers: IPassengerDetail[];
  doorToDoor: {
    enabled: boolean;
    pickupCity?: string;
    pickupMode?: 'PRIVATE_TAXI' | 'SHARED_BUS';
    sharedBusBatchId?: mongoose.Types.ObjectId;
    pickupCostINR: number;
    dropTaxiCostINR: number;
    hotelContractId?: mongoose.Types.ObjectId;
    hotelName?: string;
    hotelNights: number;
    hotelOurPriceINR: number;
    hotelWebsitePriceINR: number;
    isBackupHotel: boolean;
    backupReason?: string;
    packageDiscountINR: number;
    totalPackageSavingINR: number;
  };
  celebration: {
    hasCelebration: boolean;
    type?: 'BIRTHDAY' | 'ANNIVERSARY' | 'BOTH';
    cakeAndBouquetCostINR: number;
    airportWelcomeTeamAssigned: boolean;
    cabinCrewAlerted: boolean;
    birthdayDiscountAppliedINR: number;
  };
  pricing: {
    baseFareINR: number;
    seatFeeINR: number;
    baggageFeeINR: number;
    mealFeeINR: number;
    doorToDoorINR: number;
    taxesAndFeesINR: number;
    gstINR: number;
    discountsINR: number;
    totalAmountINR: number;
    refundedAmountINR: number;
    cancellationFeeINR: number;
  };
  status: 'HELD' | 'PENDING_PAYMENT' | 'CONFIRMED' | 'CHECKED_IN' | 'BOARDED' | 'CANCELLED' | 'NO_SHOW';
  paymentStatus: 'PENDING' | 'DEMO_PAID' | 'REFUNDED';
  paymentRefDemo?: string;
  boardingPassCode?: string;
  checkedInAt?: Date;
  source: 'CUSTOMER_WEB' | 'SIMULATED_ML' | 'CORPORATE_PORTAL' | 'PARTNER_CHANNEL';
  partnerName?: 'MakeMyTrip' | 'Ixigo' | 'Paytm';
  customerSegment?: 'STUDENT' | 'FAMILY' | 'CORPORATE' | 'SENIOR' | 'TOURIST' | 'MIGRANT_WORKER';
  consentSnapshot: {
    partnerOffersConsent: boolean;
    birthdaySurpriseConsent: boolean;
    recordedAt: Date;
  };
  holdExpiresAt?: Date;
}

const BookingSchema = new Schema<IBooking>(
  {
    pnr: { type: String, required: true, unique: true, uppercase: true },
    userId: { type: Schema.Types.ObjectId, ref: 'User' },
    corporateAccountId: { type: Schema.Types.ObjectId, ref: 'CorporateAccount' },
    flightInstanceId: { type: Schema.Types.ObjectId, ref: 'FlightInstance', required: true, index: true },
    flightNumber: { type: String, required: true },
    routeCode: { type: String, required: true },
    travelDate: { type: String, required: true },
    cabin: { type: String, enum: ['ECONOMY', 'PREMIUM_ECONOMY', 'BUSINESS'], default: 'ECONOMY' },
    fareBucketCode: { type: String, default: 'Y2' },
    passengers: [
      {
        fullName: { type: String, required: true },
        gender: String,
        dateOfBirth: { type: String, required: true },
        anniversaryDate: String,
        passportNumberDemo: { type: String, required: true },
        passportDob: { type: String, required: true },
        isBirthdayMatch: { type: Boolean, default: false },
        isAnniversaryMatch: { type: Boolean, default: false },
        birthdayVerifiedByPassport: { type: Boolean, default: false },
        seatNumber: { type: String, required: true },
        mealPreference: { type: String, default: 'VEG_INDIAN' },
        extraBagsKg: { type: Number, default: 0 },
        childDiscountApplied: { type: Boolean, default: false },
      },
    ],
    doorToDoor: {
      enabled: { type: Boolean, default: false },
      pickupCity: String,
      pickupMode: { type: String, enum: ['PRIVATE_TAXI', 'SHARED_BUS'] },
      sharedBusBatchId: { type: Schema.Types.ObjectId, ref: 'SharedBusBatch' },
      pickupCostINR: { type: Number, default: 0 },
      dropTaxiCostINR: { type: Number, default: 0 },
      hotelContractId: { type: Schema.Types.ObjectId, ref: 'HotelContract' },
      hotelName: String,
      hotelNights: { type: Number, default: 0 },
      hotelOurPriceINR: { type: Number, default: 0 },
      hotelWebsitePriceINR: { type: Number, default: 0 },
      isBackupHotel: { type: Boolean, default: false },
      backupReason: String,
      packageDiscountINR: { type: Number, default: 0 },
      totalPackageSavingINR: { type: Number, default: 0 },
    },
    celebration: {
      hasCelebration: { type: Boolean, default: false },
      type: { type: String, enum: ['BIRTHDAY', 'ANNIVERSARY', 'BOTH'] },
      cakeAndBouquetCostINR: { type: Number, default: 0 },
      airportWelcomeTeamAssigned: { type: Boolean, default: false },
      cabinCrewAlerted: { type: Boolean, default: false },
      birthdayDiscountAppliedINR: { type: Number, default: 0 },
    },
    pricing: {
      baseFareINR: { type: Number, required: true },
      seatFeeINR: { type: Number, default: 0 },
      baggageFeeINR: { type: Number, default: 0 },
      mealFeeINR: { type: Number, default: 0 },
      doorToDoorINR: { type: Number, default: 0 },
      taxesAndFeesINR: { type: Number, required: true },
      gstINR: { type: Number, required: true },
      discountsINR: { type: Number, default: 0 },
      totalAmountINR: { type: Number, required: true },
      refundedAmountINR: { type: Number, default: 0 },
      cancellationFeeINR: { type: Number, default: 0 },
    },
    status: {
      type: String,
      enum: ['HELD', 'PENDING_PAYMENT', 'CONFIRMED', 'CHECKED_IN', 'BOARDED', 'CANCELLED', 'NO_SHOW'],
      default: 'PENDING_PAYMENT',
      index: true,
    },
    paymentStatus: { type: String, enum: ['PENDING', 'DEMO_PAID', 'REFUNDED'], default: 'PENDING' },
    paymentRefDemo: String,
    boardingPassCode: String,
    checkedInAt: Date,
    source: {
      type: String,
      enum: ['CUSTOMER_WEB', 'SIMULATED_ML', 'CORPORATE_PORTAL', 'PARTNER_CHANNEL'],
      default: 'CUSTOMER_WEB',
      index: true,
    },
    partnerName: { type: String, enum: ['MakeMyTrip', 'Ixigo', 'Paytm'] },
    customerSegment: {
      type: String,
      enum: ['STUDENT', 'FAMILY', 'CORPORATE', 'SENIOR', 'TOURIST', 'MIGRANT_WORKER'],
      default: 'FAMILY',
    },
    consentSnapshot: {
      partnerOffersConsent: { type: Boolean, default: false },
      birthdaySurpriseConsent: { type: Boolean, default: true },
      recordedAt: { type: Date, default: Date.now },
    },
    holdExpiresAt: Date,
  },
  { timestamps: true }
);

export const Booking = mongoose.model<IBooking>('Booking', BookingSchema);
