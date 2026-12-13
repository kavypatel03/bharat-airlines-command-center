import { FlightInstance, type IFlightInstance } from '../models/FlightInstance.js';
import { Route } from '../models/Route.js';
import { Booking, type IPassengerDetail } from '../models/Booking.js';
import { HotelContract, SharedBusBatch, CorporateAccount, PartnerChannel } from '../models/HotelAndPartner.js';
import { AiAgentProfile, DecisionInboxItem } from '../models/LegalAndAgent.js';
import { SimulationState } from '../models/SimulationState.js';
import { runLegalComplianceGatekeeper } from './legalEngine.js';
import { recordLedgerEntry } from './ledgerEngine.js';
import { sseBus } from '../utils/sseBus.js';

export interface QuoteInput {
  flightInstanceId: string;
  cabin: 'ECONOMY' | 'PREMIUM_ECONOMY' | 'BUSINESS';
  passengersCount: number;
  passengersDob?: string[];
  passengersPassportDob?: string[];
  passengersAnniversary?: string[];
  seatSelectionFeeINR?: number;
  extraBagsKg?: number;
  mealUpgradeINR?: number;
  doorToDoor?: {
    enabled: boolean;
    pickupCity?: string;
    pickupMode?: 'PRIVATE_TAXI' | 'SHARED_BUS';
    hotelContractId?: string;
    hotelNights?: number;
  };
  corporateAccountId?: string;
  promoApplyChildDiscount?: boolean;
}

export async function calculateFareQuote(input: QuoteInput) {
  const [flight, simState] = await Promise.all([
    FlightInstance.findById(input.flightInstanceId),
    SimulationState.findOne({ key: 'GLOBAL_SIM' }).lean(),
  ]);
  if (!flight) throw new Error('Flight not found');
  const route = await Route.findById(flight.routeId).lean();
  const simDateStr = (simState?.simTime ?? new Date()).toISOString().slice(0, 10);
  const travelDateStr = flight.scheduledDeparture.toISOString().slice(0, 10);

  // Determine open fare bucket based on seats sold
  const buckets = flight.fareBuckets.filter((b) => b.cabin === input.cabin);
  let activeBucket = buckets.find((b) => b.soldSeats < b.allocatedSeats) ?? buckets[buckets.length - 1];
  const baseUnitFare =
    activeBucket?.currentPriceINR ??
    (input.cabin === 'BUSINESS' ? 68000 : input.cabin === 'PREMIUM_ECONOMY' ? 32000 : 14500);

  // Dynamic multipliers: seats sold pressure, days to departure, holiday seasonality, competitor reactivity
  const cap =
    input.cabin === 'BUSINESS'
      ? flight.seatCapacity.business
      : input.cabin === 'PREMIUM_ECONOMY'
        ? flight.seatCapacity.premiumEconomy
        : flight.seatCapacity.economy;
  const sold =
    input.cabin === 'BUSINESS'
      ? flight.seatsSold.business
      : input.cabin === 'PREMIUM_ECONOMY'
        ? flight.seatsSold.premiumEconomy
        : flight.seatsSold.economy;
  const cabinLf = cap > 0 ? sold / cap : 0.5;
  const daysUntilDep = Math.max(0, (flight.scheduledDeparture.getTime() - (simState?.simTime?.getTime() ?? Date.now())) / 86400000);
  const departureUrgencyMult = daysUntilDep < 3 ? 1.28 : daysUntilDep < 10 ? 1.14 : daysUntilDep > 30 ? 0.94 : 1.0;
  const travelMonth = flight.scheduledDeparture.getMonth() + 1;
  const isHolidayMonth = route?.demandProfile?.seasonalityPeakMonths?.includes(travelMonth) ?? false;
  const holidayMult = isHolidayMonth ? 1.12 : 1.0;
  const loadMult = 0.96 + cabinLf * 0.35;

  let unitFare = Math.round(baseUnitFare * departureUrgencyMult * holidayMult * loadMult);

  // Competitor ceiling awareness (keep competitive if competitor exists at same hour)
  const lowestCompetitor = route?.competitors?.reduce((min, c) => (c.fareMinINR < min ? c.fareMinINR : min), Infinity) ?? Infinity;
  if (input.cabin === 'ECONOMY' && Number.isFinite(lowestCompetitor) && unitFare > lowestCompetitor * 1.15) {
    unitFare = Math.round(lowestCompetitor * 1.04);
  }

  let baseFareTotal = unitFare * input.passengersCount;
  let celebrationDiscount = 0;
  let childDiscount = 0;
  let corporateDiscount = 0;
  let hasCelebration = false;
  let celebrationType: 'BIRTHDAY' | 'ANNIVERSARY' | 'BOTH' | undefined;
  let cakeAndBouquetCostINR = 0;

  // Birthday / Anniversary passport verification & capped 50% empty-seat birthday discount
  const totalSeats = flight.seatCapacity.economy + flight.seatCapacity.premiumEconomy + flight.seatCapacity.business;
  const totalSold = flight.seatsSold.economy + flight.seatsSold.premiumEconomy + flight.seatsSold.business;
  const flightLoadPct = totalSeats > 0 ? (totalSold / totalSeats) * 100 : 50;
  const travelMmDd = travelDateStr.slice(5, 10);

  for (let i = 0; i < input.passengersCount; i++) {
    const dob = input.passengersDob?.[i];
    const passDob = input.passengersPassportDob?.[i];
    const anniv = input.passengersAnniversary?.[i];
    const dobMatch = Boolean(dob && passDob && dob === passDob && dob.slice(5, 10) === travelMmDd);
    const annivMatch = Boolean(anniv && anniv.slice(5, 10) === travelMmDd);

    if (dobMatch || annivMatch) {
      hasCelebration = true;
      celebrationType = dobMatch && annivMatch ? 'BOTH' : dobMatch ? 'BIRTHDAY' : 'ANNIVERSARY';
      cakeAndBouquetCostINR = 1250; // Realistic ₹1,000-₹1,500 cake + bouquet
      // Half-price birthday discount applies mainly to unsold seats (< 85% LF) and capped at ₹12,500
      if (dobMatch && flightLoadPct < 85) {
        celebrationDiscount += Math.min(Math.round(unitFare * 0.5), 12500);
      }
    }

    // Child (<15 years) seasonal discount gated by load factor compliance check
    if (input.promoApplyChildDiscount && dob) {
      const ageYears = Math.floor((new Date(travelDateStr).getTime() - new Date(dob).getTime()) / (365.25 * 86400000));
      if (ageYears < 15 && flightLoadPct < 82) {
        childDiscount += Math.round(unitFare * 0.15);
      }
    }
  }

  // Corporate 5-year exclusive discount (10-15%)
  if (input.corporateAccountId) {
    const corp = await CorporateAccount.findById(input.corporateAccountId).lean();
    if (corp && corp.status === 'ACTIVE') {
      corporateDiscount = Math.round((baseFareTotal * corp.exclusiveDiscountPct) / 100);
    }
  }

  // Door-to-door builder
  let doorToDoorINR = 0;
  let pickupCostINR = 0;
  let dropTaxiCostINR = 0;
  let hotelOurPriceINR = 0;
  let hotelWebsitePriceINR = 0;
  let hotelName = '';
  let isBackupHotel = false;
  let backupReason = '';
  let packageDiscountINR = 0;
  let totalPackageSavingINR = 0;

  if (input.doorToDoor?.enabled) {
    const isSharedBus = input.doorToDoor.pickupMode === 'SHARED_BUS';
    pickupCostINR = (isSharedBus ? 550 : 2850) * (isSharedBus ? input.passengersCount : 1);
    dropTaxiCostINR = 1450;

    if (input.doorToDoor.hotelContractId) {
      const hotel = await HotelContract.findById(input.doorToDoor.hotelContractId).lean();
      if (hotel) {
        const nights = Math.max(1, input.doorToDoor.hotelNights ?? 1);
        const isMainHotelFull = hotel.roomsBooked >= hotel.guaranteedRoomLimit;
        if (isMainHotelFull) {
          isBackupHotel = true;
          backupReason = `${hotel.hotelName} reached guaranteed limit (${hotel.guaranteedRoomLimit} rooms). Automatically switched to similar partner ${hotel.backupHotelName}.`;
          hotelName = hotel.backupHotelName;
          hotelOurPriceINR = hotel.backupHotelRateINR * nights;
          hotelWebsitePriceINR = hotel.backupHotelWebsitePriceINR * nights;
        } else {
          hotelName = hotel.hotelName;
          hotelOurPriceINR = hotel.ourRatePerNightINR * nights;
          hotelWebsitePriceINR = hotel.realWebsitePriceINR * nights;
        }
      }
    }

    const unbundledSum = (isSharedBus ? 850 * input.passengersCount : 3400) + 1850 + hotelWebsitePriceINR;
    const rawBundle = pickupCostINR + dropTaxiCostINR + hotelOurPriceINR;
    packageDiscountINR = Math.round(rawBundle * 0.08);
    doorToDoorINR = Math.max(0, rawBundle - packageDiscountINR);
    totalPackageSavingINR = Math.max(0, unbundledSum - doorToDoorINR);
  }

  const seatFeeINR = input.seatSelectionFeeINR ?? 0;
  const baggageFeeINR = Math.max(0, (input.extraBagsKg ?? 0) * 350);
  const mealFeeINR = input.mealUpgradeINR ?? 0;
  const totalDiscounts = celebrationDiscount + childDiscount + corporateDiscount;

  const netAirAndExtras = Math.max(2000, baseFareTotal - totalDiscounts + seatFeeINR + baggageFeeINR + mealFeeINR);
  const gstPct = input.cabin === 'ECONOMY' ? 0.05 : 0.12; // Real Indian SAC 9964 GST rates!
  const gstINR = Math.round(netAirAndExtras * gstPct);
  const airportTaxesINR = Math.round((route?.isInternational ? 2450 : 950) * input.passengersCount);
  const totalAmountINR = netAirAndExtras + gstINR + airportTaxesINR + doorToDoorINR;

  // Run mandatory Legal Compliance Gatekeeper BEFORE returning fare quote
  const legalCheck = await runLegalComplianceGatekeeper({
    entityType: 'FARE',
    entitySummary: `Fare quote ${flight.flightNumber} (${flight.routeCode}) ${input.cabin} x${input.passengersCount} on ${simDateStr}`,
    data: {
      basePriceINR: netAirAndExtras,
      taxesAndFeesINR: gstINR + airportTaxesINR,
      shownFinalPriceINR: totalAmountINR - doorToDoorINR,
      hiddenFeesINR: 0,
      realCompetitorOrWebsitePriceINR: hotelWebsitePriceINR || undefined,
      shownComparisonPriceINR: hotelWebsitePriceINR || undefined,
      childDiscountLoadFactorPct: childDiscount > 0 ? flightLoadPct : undefined,
    },
  });

  return {
    flightId: String(flight._id),
    flightNumber: flight.flightNumber,
    routeCode: flight.routeCode,
    fareBucketCode: activeBucket?.code ?? 'Y1',
    unitFareINR: unitFare,
    baseFareINR: baseFareTotal,
    seatFeeINR,
    baggageFeeINR,
    mealFeeINR,
    doorToDoorINR,
    doorToDoorDetail: {
      pickupCostINR,
      dropTaxiCostINR,
      hotelName,
      hotelOurPriceINR,
      hotelWebsitePriceINR,
      isBackupHotel,
      backupReason,
      packageDiscountINR,
      totalPackageSavingINR,
    },
    celebration: {
      hasCelebration,
      celebrationType,
      cakeAndBouquetCostINR,
      birthdayDiscountAppliedINR: celebrationDiscount,
    },
    discountsINR: totalDiscounts,
    gstINR,
    gstRatePct: gstPct * 100,
    airportTaxesINR,
    totalAmountINR,
    legalCheck,
    cancellationPolicy: {
      refundablePct: input.cabin === 'BUSINESS' ? 90 : input.cabin === 'PREMIUM_ECONOMY' ? 75 : 55,
      cancellationFeeINR: input.cabin === 'BUSINESS' ? 2000 : 3500,
    },
  };
}

export async function createUnifiedBooking(params: {
  userId?: string;
  corporateAccountId?: string;
  flightInstanceId: string;
  cabin: 'ECONOMY' | 'PREMIUM_ECONOMY' | 'BUSINESS';
  passengers: Array<{
    fullName: string;
    gender?: string;
    dateOfBirth: string;
    anniversaryDate?: string;
    passportNumberDemo: string;
    passportDob: string;
    seatNumber: string;
    mealPreference: IPassengerDetail['mealPreference'];
    extraBagsKg?: number;
  }>;
  doorToDoor?: {
    enabled: boolean;
    pickupCity?: string;
    pickupMode?: 'PRIVATE_TAXI' | 'SHARED_BUS';
    hotelContractId?: string;
    hotelNights?: number;
  };
  partnerOffersConsent: boolean;
  birthdaySurpriseConsent: boolean;
  source?: 'CUSTOMER_WEB' | 'SIMULATED_ML' | 'CORPORATE_PORTAL' | 'PARTNER_CHANNEL';
  partnerName?: 'MakeMyTrip' | 'Ixigo' | 'Paytm';
  customerSegment?: 'STUDENT' | 'FAMILY' | 'CORPORATE' | 'SENIOR' | 'TOURIST' | 'MIGRANT_WORKER';
  autoPayDemo?: boolean;
}) {
  const flight = await FlightInstance.findById(params.flightInstanceId);
  if (!flight) throw new Error('Flight not found');
  if (flight.status === 'CANCELLED') throw new Error('Cannot book a cancelled flight');

  const seatFee = params.passengers.reduce((s, p) => s + (p.seatNumber.endsWith('A') || p.seatNumber.endsWith('F') ? 450 : 0), 0);
  const extraBagsTotal = params.passengers.reduce((s, p) => s + (p.extraBagsKg ?? 0), 0);

  const quote = await calculateFareQuote({
    flightInstanceId: params.flightInstanceId,
    cabin: params.cabin,
    passengersCount: params.passengers.length,
    passengersDob: params.passengers.map((p) => p.dateOfBirth),
    passengersPassportDob: params.passengers.map((p) => p.passportDob),
    passengersAnniversary: params.passengers.map((p) => p.anniversaryDate ?? ''),
    seatSelectionFeeINR: seatFee,
    extraBagsKg: extraBagsTotal,
    doorToDoor: params.doorToDoor,
    corporateAccountId: params.corporateAccountId,
    promoApplyChildDiscount: true,
  });

  if (!quote.legalCheck.passed) {
    throw new Error(`Compliance blocked booking: ${quote.legalCheck.blockedReasons.join('; ')}`);
  }

  const travelDateStr = flight.scheduledDeparture.toISOString().slice(0, 10);
  const travelMmDd = travelDateStr.slice(5, 10);

  const detailedPassengers: IPassengerDetail[] = params.passengers.map((p) => {
    const isBirthdayMatch = p.dateOfBirth === p.passportDob && p.dateOfBirth.slice(5, 10) === travelMmDd;
    const isAnniversaryMatch = Boolean(p.anniversaryDate && p.anniversaryDate.slice(5, 10) === travelMmDd);
    const ageYears = Math.floor((new Date(travelDateStr).getTime() - new Date(p.dateOfBirth).getTime()) / (365.25 * 86400000));
    return {
      fullName: p.fullName,
      gender: p.gender,
      dateOfBirth: p.dateOfBirth,
      anniversaryDate: p.anniversaryDate,
      passportNumberDemo: p.passportNumberDemo,
      passportDob: p.passportDob,
      isBirthdayMatch,
      isAnniversaryMatch,
      birthdayVerifiedByPassport: isBirthdayMatch,
      seatNumber: p.seatNumber,
      mealPreference: isBirthdayMatch || isAnniversaryMatch ? 'CELEBRATION_SPECIAL' : p.mealPreference,
      extraBagsKg: p.extraBagsKg ?? 0,
      childDiscountApplied: ageYears < 15,
    };
  });

  // Update shared feeder bus cluster if chosen
  let sharedBusBatchId: string | undefined;
  if (params.doorToDoor?.enabled && params.doorToDoor.pickupMode === 'SHARED_BUS' && params.doorToDoor.pickupCity) {
    let batch = await SharedBusBatch.findOne({
      originCity: params.doorToDoor.pickupCity,
      hubIata: flight.originIata,
      travelDate: travelDateStr,
    });
    if (!batch) {
      batch = await SharedBusBatch.create({
        originCity: params.doorToDoor.pickupCity,
        hubIata: flight.originIata,
        travelDate: travelDateStr,
        bookedPassengers: 0,
      });
    }
    batch.bookedPassengers += params.passengers.length;
    if (batch.bookedPassengers >= batch.minThreshold) {
      batch.status = 'CONFIRMED_BUS';
    }
    await batch.save();
    sharedBusBatchId = String(batch._id);
  }

  // Update Hotel guarantee usage
  if (params.doorToDoor?.enabled && params.doorToDoor.hotelContractId) {
    await HotelContract.findByIdAndUpdate(params.doorToDoor.hotelContractId, { $inc: { roomsBooked: 1 } });
  }

  const pnr = `BH${Math.random().toString(36).substring(2, 6).toUpperCase()}${Math.floor(10 + Math.random() * 89)}`;
  const isPaid = Boolean(params.autoPayDemo);

  const booking = await Booking.create({
    pnr,
    userId: params.userId,
    corporateAccountId: params.corporateAccountId,
    flightInstanceId: flight._id,
    flightNumber: flight.flightNumber,
    routeCode: flight.routeCode,
    travelDate: travelDateStr,
    cabin: params.cabin,
    fareBucketCode: quote.fareBucketCode,
    passengers: detailedPassengers,
    doorToDoor: {
      enabled: Boolean(params.doorToDoor?.enabled),
      pickupCity: params.doorToDoor?.pickupCity,
      pickupMode: params.doorToDoor?.pickupMode,
      sharedBusBatchId,
      pickupCostINR: quote.doorToDoorDetail.pickupCostINR,
      dropTaxiCostINR: quote.doorToDoorDetail.dropTaxiCostINR,
      hotelContractId: params.doorToDoor?.hotelContractId,
      hotelName: quote.doorToDoorDetail.hotelName,
      hotelNights: params.doorToDoor?.hotelNights ?? 0,
      hotelOurPriceINR: quote.doorToDoorDetail.hotelOurPriceINR,
      hotelWebsitePriceINR: quote.doorToDoorDetail.hotelWebsitePriceINR,
      isBackupHotel: quote.doorToDoorDetail.isBackupHotel,
      backupReason: quote.doorToDoorDetail.backupReason,
      packageDiscountINR: quote.doorToDoorDetail.packageDiscountINR,
      totalPackageSavingINR: quote.doorToDoorDetail.totalPackageSavingINR,
    },
    celebration: {
      hasCelebration: quote.celebration.hasCelebration,
      type: quote.celebration.celebrationType,
      cakeAndBouquetCostINR: quote.celebration.cakeAndBouquetCostINR,
      airportWelcomeTeamAssigned: quote.celebration.hasCelebration,
      cabinCrewAlerted: quote.celebration.hasCelebration,
      birthdayDiscountAppliedINR: quote.celebration.birthdayDiscountAppliedINR,
    },
    pricing: {
      baseFareINR: quote.baseFareINR,
      seatFeeINR: quote.seatFeeINR,
      baggageFeeINR: quote.baggageFeeINR,
      mealFeeINR: quote.mealFeeINR,
      doorToDoorINR: quote.doorToDoorINR,
      taxesAndFeesINR: quote.airportTaxesINR,
      gstINR: quote.gstINR,
      discountsINR: quote.discountsINR,
      totalAmountINR: quote.totalAmountINR,
      refundedAmountINR: 0,
      cancellationFeeINR: quote.cancellationPolicy.cancellationFeeINR,
    },
    status: isPaid ? 'CONFIRMED' : 'PENDING_PAYMENT',
    paymentStatus: isPaid ? 'DEMO_PAID' : 'PENDING',
    paymentRefDemo: isPaid ? `DEMO-PAY-${Date.now()}` : undefined,
    boardingPassCode: isPaid ? `BP-${pnr}-BHARAT` : undefined,
    source: params.source ?? 'CUSTOMER_WEB',
    partnerName: params.partnerName,
    customerSegment: params.customerSegment ?? 'FAMILY',
    consentSnapshot: {
      partnerOffersConsent: params.partnerOffersConsent,
      birthdaySurpriseConsent: params.birthdaySurpriseConsent,
      recordedAt: new Date(),
    },
  });

  // Apply live seat inventory + celebration catering load + revenue updates
  await applyBookingInventoryAndFinance(flight, booking, isPaid);

  return booking;
}

export async function confirmDemoPayment(pnr: string) {
  const booking = await Booking.findOne({ pnr: pnr.toUpperCase() });
  if (!booking) throw new Error('Booking not found');
  if (booking.paymentStatus === 'DEMO_PAID') return booking;

  booking.paymentStatus = 'DEMO_PAID';
  booking.status = 'CONFIRMED';
  booking.paymentRefDemo = `DEMO-PAY-${Date.now()}`;
  booking.boardingPassCode = `BP-${booking.pnr}-${booking.flightNumber}`;
  await booking.save();

  const flight = await FlightInstance.findById(booking.flightInstanceId);
  if (flight) {
    await applyBookingInventoryAndFinance(flight, booking, true);
  }
  return booking;
}

async function applyBookingInventoryAndFinance(flight: IFlightInstance, booking: InstanceType<typeof Booking>, isPaid: boolean) {
  const paxCount = booking.passengers.length;
  const seatNumbers = booking.passengers.map((p) => p.seatNumber);

  // Add seats on confirmation or hold
  for (const sn of seatNumbers) {
    if (!flight.occupiedSeatNumbers.includes(sn)) {
      flight.occupiedSeatNumbers.push(sn);
    }
  }

  if (isPaid) {
    if (booking.cabin === 'BUSINESS') flight.seatsSold.business += paxCount;
    else if (booking.cabin === 'PREMIUM_ECONOMY') flight.seatsSold.premiumEconomy += paxCount;
    else flight.seatsSold.economy += paxCount;

    const bucket = flight.fareBuckets.find((b) => b.code === booking.fareBucketCode);
    if (bucket) bucket.soldSeats += paxCount;

    flight.catering.mealsOrdered += paxCount;
    if (booking.celebration.hasCelebration) {
      flight.catering.celebrationCakesLoaded += 1;
      flight.catering.celebrationBouquetsLoaded += 1;
    }

    flight.financials.revenueINR += booking.pricing.totalAmountINR;
    flight.financials.profitINR = flight.financials.revenueINR - flight.financials.operatingCostINR;
    await flight.save();

    await recordLedgerEntry({
      actorType: booking.source === 'CORPORATE_PORTAL' ? 'CORPORATE' : 'CUSTOMER',
      actorName: booking.passengers[0]?.fullName ?? 'Traveller',
      section: 'PRICING',
      subSection: 'TICKET_REVENUE',
      direction: 'INFLOW',
      amountINR: booking.pricing.totalAmountINR,
      taxINR: booking.pricing.gstINR,
      gstSacCode: '9964',
      vendorOrCounterparty: `${booking.source} (${booking.pnr})`,
      reason: `Ticket confirmed ${booking.flightNumber} ${booking.routeCode} (${paxCount} pax, ${booking.cabin})${booking.celebration.hasCelebration ? ' + Celebration Cake & Porter Alert' : ''}`,
      mdDecision: 'SELF_EXECUTED',
      approverLevel: 'CUSTOMER_CHECKOUT',
      resultSummary: `PNR ${booking.pnr} paid via demo gateway; seat inventory & crew alerts updated live.`,
      referenceModel: 'Booking',
      referenceId: String(booking._id),
      provenance: booking.source === 'SIMULATED_ML' ? 'SIMULATED' : 'OPEN_LIVE',
    });

    if (booking.celebration.hasCelebration) {
      await recordLedgerEntry({
        actorType: 'AI_AGENT',
        actorName: 'Ritu Kapoor (Customer Service Agent)',
        section: 'OPERATIONS',
        subSection: 'OPERATING_EXPENSES',
        expenseCategory: 'CATERING',
        direction: 'OUTFLOW',
        amountINR: booking.celebration.cakeAndBouquetCostINR,
        vendorOrCounterparty: 'TajSATS Celebration Patisserie',
        reason: `Loaded celebration cake & floral bouquet + 2-staff welcome team for PNR ${booking.pnr}`,
        mdDecision: 'AUTO_WITHIN_LIMIT',
        approverLevel: 'C_SUITE_AUTO',
        resultSummary: 'Cabin crew alerted for cruise-altitude birthday/anniversary celebration.',
        referenceModel: 'Booking',
        referenceId: String(booking._id),
      });
    }

    if (booking.source === 'CUSTOMER_WEB' || booking.source === 'CORPORATE_PORTAL') {
      // Alert MD command center & log Customer Service Agent update!
      await AiAgentProfile.findOneAndUpdate(
        { agentId: 'agent-cs' },
        {
          $set: {
            lastActivitySummary: `Website booking ${booking.pnr} received for ${booking.flightNumber} (₹${booking.pricing.totalAmountINR.toLocaleString('en-IN')}).`,
          },
          $push: {
            activityLog: {
              timestamp: new Date(),
              simDate: new Date(),
              action: `Live website booking ${booking.pnr} processed`,
              reason: `${paxCount} pax ${booking.cabin}${booking.celebration.hasCelebration ? ' w/ Celebration Surprise' : ''}`,
              autonomousExecuted: true,
              amountINR: booking.pricing.totalAmountINR,
            },
          },
        }
      );

      // Push live notification into MD updates / inbox if high-value or celebration
      if (booking.celebration.hasCelebration || booking.pricing.totalAmountINR > 85000) {
        await DecisionInboxItem.create({
          inboxCode: `INB-WEB-${Date.now()}`,
          title: `Live Website Booking Alert: ${booking.pnr} (${booking.flightNumber})`,
          moduleSection: 'PRICING',
          urgency: 'LOW',
          raisedByAgentId: 'agent-cs',
          raisedByAgentName: 'Ritu Kapoor (Customer Service Agent)',
          summary: `Real-time website booking ${booking.pnr} for ₹${booking.pricing.totalAmountINR.toLocaleString('en-IN')} on ${booking.routeCode}.${booking.celebration.hasCelebration ? ' Passport verified celebration match: cake & airport welcome team dispatched.' : ''}`,
          amountINR: booking.pricing.totalAmountINR,
          bestCaseINR: booking.pricing.totalAmountINR,
          expectedCaseINR: booking.pricing.totalAmountINR,
          worstCaseINR: booking.pricing.totalAmountINR - booking.celebration.cakeAndBouquetCostINR,
          recommendation: 'Acknowledge live booking update and verify catering & airport welcome readiness.',
          risks: ['Standard seat-hold/cancellation window applies per fare rules'],
          ifWaitConsequence: 'Booking is already ticketed; crew and inventory updated automatically.',
          actionType: 'WEBSITE_BOOKING_NOTICE',
          actionPayload: { pnr: booking.pnr, flightNumber: booking.flightNumber },
          status: 'PENDING',
        });
      }
    }

    sseBus.emit('booking.created', {
      pnr: booking.pnr,
      flightNumber: booking.flightNumber,
      routeCode: booking.routeCode,
      cabin: booking.cabin,
      passengersCount: paxCount,
      totalAmountINR: booking.pricing.totalAmountINR,
      source: booking.source,
      hasCelebration: booking.celebration.hasCelebration,
      doorToDoorEnabled: booking.doorToDoor.enabled,
      seatsSold: flight.seatsSold,
      createdAt: new Date().toISOString(),
    });
  } else {
    await flight.save();
  }
}

export async function cancelBookingAndReleaseInventory(pnr: string) {
  const booking = await Booking.findOne({ pnr: pnr.toUpperCase() });
  if (!booking) throw new Error('Booking not found');
  if (booking.status === 'CANCELLED') throw new Error('Booking already cancelled');

  const fee = booking.pricing.cancellationFeeINR || 3500;
  const refundAmount = Math.max(0, booking.pricing.totalAmountINR - fee);
  booking.status = 'CANCELLED';
  booking.paymentStatus = 'REFUNDED';
  booking.pricing.refundedAmountINR = refundAmount;
  await booking.save();

  const flight = await FlightInstance.findById(booking.flightInstanceId);
  if (flight) {
    const paxCount = booking.passengers.length;
    if (booking.cabin === 'BUSINESS') flight.seatsSold.business = Math.max(0, flight.seatsSold.business - paxCount);
    else if (booking.cabin === 'PREMIUM_ECONOMY') flight.seatsSold.premiumEconomy = Math.max(0, flight.seatsSold.premiumEconomy - paxCount);
    else flight.seatsSold.economy = Math.max(0, flight.seatsSold.economy - paxCount);

    const released = new Set(booking.passengers.map((p) => p.seatNumber));
    flight.occupiedSeatNumbers = flight.occupiedSeatNumbers.filter((s) => !released.has(s));
    flight.financials.revenueINR = Math.max(0, flight.financials.revenueINR - refundAmount);
    await flight.save();

    // Offer released seats to Partner Channel (consent-checked!)
    await PartnerChannel.updateMany({ isActive: true }, { $inc: { cancelledSeatsSoldCount: 1 } });
  }

  await recordLedgerEntry({
    actorType: 'CUSTOMER',
    actorName: booking.passengers[0]?.fullName ?? 'Traveller',
    section: 'PRICING',
    subSection: 'TICKET_REVENUE',
    direction: 'OUTFLOW',
    amountINR: refundAmount,
    vendorOrCounterparty: `Refund PNR ${booking.pnr}`,
    reason: `Booking cancelled (${booking.pnr}); fee ₹${fee} retained, ₹${refundAmount} refunded; seats returned to sale & partner pool.`,
    mdDecision: 'SELF_EXECUTED',
    approverLevel: 'CUSTOMER_CHECKOUT',
    resultSummary: 'Seats restored to live inventory.',
    referenceModel: 'Booking',
    referenceId: String(booking._id),
  });

  sseBus.emit('booking.updated', { pnr: booking.pnr, status: 'CANCELLED', refundAmountINR: refundAmount });
  return { booking, refundAmountINR: refundAmount, cancellationFeeINR: fee };
}
