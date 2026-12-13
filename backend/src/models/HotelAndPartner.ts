import mongoose, { Schema, type Document } from 'mongoose';

export interface IHotelContract extends Document {
  city: string;
  airportIata: string;
  hotelName: string;
  rating: number;
  photoUrl: string;
  isCrewOnlyBlock: boolean;
  guaranteedRoomLimit: number;
  roomsBooked: number;
  ourRatePerNightINR: number;
  realWebsitePriceINR: number;
  releaseHoursBefore: number;
  penaltyPerRoomINR: number;
  backupHotelName: string;
  backupHotelRateINR: number;
  backupHotelWebsitePriceINR: number;
  mlSuggestedLimit: number;
  mlAdjustmentReason: string;
  contractStatus: 'ACTIVE' | 'PENDING_MD_RENEWAL' | 'EXPIRED';
  provenance: 'SIMULATED' | 'REAL_PUBLIC';
}

const HotelContractSchema = new Schema<IHotelContract>(
  {
    city: { type: String, required: true },
    airportIata: { type: String, required: true, uppercase: true },
    hotelName: { type: String, required: true },
    rating: { type: Number, default: 4.3 },
    photoUrl: { type: String, default: '/assets/hotel-placeholder.svg' },
    isCrewOnlyBlock: { type: Boolean, default: false },
    guaranteedRoomLimit: { type: Number, default: 18 },
    roomsBooked: { type: Number, default: 4 },
    ourRatePerNightINR: { type: Number, required: true },
    realWebsitePriceINR: { type: Number, required: true },
    releaseHoursBefore: { type: Number, default: 72 },
    penaltyPerRoomINR: { type: Number, default: 450 },
    backupHotelName: { type: String, required: true },
    backupHotelRateINR: { type: Number, required: true },
    backupHotelWebsitePriceINR: { type: Number, required: true },
    mlSuggestedLimit: { type: Number, default: 18 },
    mlAdjustmentReason: { type: String, default: 'Baseline seasonal occupancy stable.' },
    contractStatus: { type: String, enum: ['ACTIVE', 'PENDING_MD_RENEWAL', 'EXPIRED'], default: 'ACTIVE' },
    provenance: { type: String, enum: ['SIMULATED', 'REAL_PUBLIC'], default: 'SIMULATED' },
  },
  { timestamps: true }
);

export const HotelContract = mongoose.model<IHotelContract>('HotelContract', HotelContractSchema);

export interface ISharedBusBatch extends Document {
  originCity: string;
  hubIata: string;
  travelDate: string;
  bookedPassengers: number;
  minThreshold: number;
  maxCapacity: number;
  pricePerSeatINR: number;
  privateTaxiPriceINR: number;
  status: 'FILLING' | 'CONFIRMED_BUS' | 'TAXI_UPGRADE_FALLBACK';
}

const SharedBusBatchSchema = new Schema<ISharedBusBatch>(
  {
    originCity: { type: String, required: true },
    hubIata: { type: String, required: true },
    travelDate: { type: String, required: true },
    bookedPassengers: { type: Number, default: 0 },
    minThreshold: { type: Number, default: 10 },
    maxCapacity: { type: Number, default: 15 },
    pricePerSeatINR: { type: Number, default: 550 },
    privateTaxiPriceINR: { type: Number, default: 2850 },
    status: { type: String, enum: ['FILLING', 'CONFIRMED_BUS', 'TAXI_UPGRADE_FALLBACK'], default: 'FILLING' },
  },
  { timestamps: true }
);

export const SharedBusBatch = mongoose.model<ISharedBusBatch>('SharedBusBatch', SharedBusBatchSchema);

export interface IPartnerChannel extends Document {
  partnerName: 'MakeMyTrip' | 'Ixigo' | 'Paytm';
  commissionPct: number;
  conversionRatePct: number;
  consentedUserPoolCount: number;
  cancelledSeatsSoldCount: number;
  revenueGeneratedINR: number;
  commissionPaidINR: number;
  isActive: boolean;
}

const PartnerChannelSchema = new Schema<IPartnerChannel>(
  {
    partnerName: { type: String, enum: ['MakeMyTrip', 'Ixigo', 'Paytm'], required: true, unique: true },
    commissionPct: { type: Number, default: 6.5 },
    conversionRatePct: { type: Number, default: 14.2 },
    consentedUserPoolCount: { type: Number, default: 4200 },
    cancelledSeatsSoldCount: { type: Number, default: 38 },
    revenueGeneratedINR: { type: Number, default: 985000 },
    commissionPaidINR: { type: Number, default: 64025 },
    isActive: { type: Boolean, default: true },
  },
  { timestamps: true }
);

export const PartnerChannel = mongoose.model<IPartnerChannel>('PartnerChannel', PartnerChannelSchema);

export interface ICorporateAccount extends Document {
  companyName: string;
  gstin: string;
  contractType: 'FIVE_YEAR_EXCLUSIVE' | 'ANNUAL_STANDARD';
  exclusiveDiscountPct: number;
  contractYears: number;
  annualContractValueINR: number;
  spentToDateINR: number;
  status: 'ACTIVE' | 'PENDING_MD_APPROVAL' | 'SUSPENDED';
  travelPolicy: {
    requireManagerApproval: boolean;
    allowedCabins: string[];
    maxHotelPerNightINR: Record<string, number>;
    includeFullDoorToDoorPackage: boolean;
  };
  employees: Array<{
    fullName: string;
    email: string;
    department: string;
    role: 'MANAGER' | 'TRAVELER';
  }>;
  approvalRequests: Array<{
    requestId: string;
    employeeEmail: string;
    employeeName: string;
    routeCode: string;
    travelDate: string;
    cabin: string;
    estimatedTotalINR: number;
    hotelCity: string;
    hotelNightRateINR: number;
    policyCompliant: boolean;
    policyNotes: string;
    status: 'PENDING_MANAGER' | 'APPROVED' | 'REJECTED' | 'BOOKED';
    pnr?: string;
    createdAt: Date;
  }>;
  monthlyInvoices: Array<{
    invoiceNo: string;
    billingMonth: string;
    subtotalINR: number;
    gstINR: number;
    totalINR: number;
    bookingsCount: number;
    generatedAt: Date;
  }>;
}

const CorporateAccountSchema = new Schema<ICorporateAccount>(
  {
    companyName: { type: String, required: true },
    gstin: { type: String, required: true, unique: true },
    contractType: { type: String, enum: ['FIVE_YEAR_EXCLUSIVE', 'ANNUAL_STANDARD'], default: 'FIVE_YEAR_EXCLUSIVE' },
    exclusiveDiscountPct: { type: Number, default: 12 },
    contractYears: { type: Number, default: 5 },
    annualContractValueINR: { type: Number, default: 18500000 },
    spentToDateINR: { type: Number, default: 4280000 },
    status: { type: String, enum: ['ACTIVE', 'PENDING_MD_APPROVAL', 'SUSPENDED'], default: 'ACTIVE' },
    travelPolicy: {
      requireManagerApproval: { type: Boolean, default: true },
      allowedCabins: { type: [String], default: ['ECONOMY', 'PREMIUM_ECONOMY'] },
      maxHotelPerNightINR: { type: Schema.Types.Mixed, default: { DEL: 8500, BOM: 9500, DXB: 16000, LHR: 22000 } },
      includeFullDoorToDoorPackage: { type: Boolean, default: true },
    },
    employees: [
      {
        fullName: String,
        email: String,
        department: String,
        role: { type: String, enum: ['MANAGER', 'TRAVELER'], default: 'TRAVELER' },
      },
    ],
    approvalRequests: [
      {
        requestId: String,
        employeeEmail: String,
        employeeName: String,
        routeCode: String,
        travelDate: String,
        cabin: String,
        estimatedTotalINR: Number,
        hotelCity: String,
        hotelNightRateINR: Number,
        policyCompliant: Boolean,
        policyNotes: String,
        status: { type: String, enum: ['PENDING_MANAGER', 'APPROVED', 'REJECTED', 'BOOKED'], default: 'PENDING_MANAGER' },
        pnr: String,
        createdAt: { type: Date, default: Date.now },
      },
    ],
    monthlyInvoices: [
      {
        invoiceNo: String,
        billingMonth: String,
        subtotalINR: Number,
        gstINR: Number,
        totalINR: Number,
        bookingsCount: Number,
        generatedAt: Date,
      },
    ],
  },
  { timestamps: true }
);

export const CorporateAccount = mongoose.model<ICorporateAccount>('CorporateAccount', CorporateAccountSchema);
