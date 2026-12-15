import { Router } from 'express';
import fs from 'node:fs/promises';
import path from 'node:path';
import bcrypt from 'bcryptjs';
import { env } from '../config/env.js';
import { Airport } from '../models/Airport.js';
import { Route } from '../models/Route.js';
import { FlightInstance } from '../models/FlightInstance.js';
import { Aircraft } from '../models/Aircraft.js';
import { Booking } from '../models/Booking.js';
import { Staff } from '../models/Staff.js';
import { HotelContract, SharedBusBatch, CorporateAccount, PartnerChannel } from '../models/HotelAndPartner.js';
import { User } from '../models/User.js';
import { SimulationState } from '../models/SimulationState.js';
import { calculateFareQuote, confirmDemoPayment, createUnifiedBooking, cancelBookingAndReleaseInventory } from '../engines/bookingAndPricingEngine.js';
import { runLegalComplianceGatekeeper, LEGAL_DISCLAIMER, LEGAL_RULE_LIBRARY } from '../engines/legalEngine.js';
import { signAuthToken, requireAuth, optionalAuth } from '../middleware/auth.js';
import { sseBus } from '../utils/sseBus.js';

export const publicWebsiteRouter = Router();

// 1. Canonical Brand Theme & SVG Logo (Single source of truth for Project 2 Customer Website!)
publicWebsiteRouter.get('/public/theme', async (_req, res) => {
  const [themeRaw, logoSvg] = await Promise.all([
    fs.readFile(path.join(env.sharedDir, 'theme.json'), 'utf8'),
    fs.readFile(path.join(env.sharedDir, 'logo.svg'), 'utf8'),
  ]);
  res.json({
    theme: JSON.parse(themeRaw),
    logoSvg,
  });
});

publicWebsiteRouter.get('/public/health', async (_req, res) => {
  const simState = await SimulationState.findOne({ key: 'GLOBAL_SIM' }).lean();
  res.json({
    ok: true,
    service: 'Bharat Airlines API',
    demoNotice: 'Demo Test Simulator — No real money or real tickets issued.',
    simTime: simState?.simTime ?? new Date(),
  });
});

// Public SSE stream (so Customer Website Backstage panel & My Trips see live sync!)
publicWebsiteRouter.get('/public/stream', (req, res) => {
  const clientId = `web-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
  sseBus.addClient(clientId, 'public', res);
});

// Network: Airports, Hubs & Active Routes (powers 3D Route Globe & Search Dropdowns)
publicWebsiteRouter.get('/public/network', async (_req, res) => {
  const [airports, routes, fleetCount, staffCount, simState] = await Promise.all([
    Airport.find().select('iata icao name city country lat lon isDomesticIndia isHubEligible transitVisaRules mctMinutes weatherProfile').lean(),
    Route.find({ isActive: true }).lean(),
    Aircraft.countDocuments({ status: { $ne: 'RETIRED' } }),
    Staff.countDocuments({ status: { $ne: 'SICK_LEAVE' } }),
    SimulationState.findOne({ key: 'GLOBAL_SIM' }).lean(),
  ]);
  res.json({
    airports,
    routes,
    activeHubs: simState?.activeHubs ?? [],
    fleetCount,
    staffCount,
    startupPhase: fleetCount === 0 || routes.length === 0,
    simTime: simState?.simTime,
  });
});

// Flight Search (includes Competitor Flights + Partner Interline Connections + Tax-Inclusive Upfront Prices!)
publicWebsiteRouter.get('/public/flights/search', async (req, res) => {
  const { origin, destination, cabin = 'ECONOMY' } = req.query as Record<string, string>;

  const filter: Record<string, unknown> = { status: { $nin: ['CANCELLED', 'LANDED'] } };
  if (origin) filter.originIata = origin.toUpperCase();
  if (destination) filter.destinationIata = destination.toUpperCase();

  const [flights, fleetCount] = await Promise.all([
    FlightInstance.find(filter).sort({ scheduledDeparture: 1 }).limit(30).lean(),
    Aircraft.countDocuments({ status: { $ne: 'RETIRED' } }),
  ]);
  const routeCodes = Array.from(new Set(flights.map((f) => f.routeCode)));
  const routes = await Route.find(
    routeCodes.length > 0
      ? { routeCode: { $in: routeCodes } }
      : origin && destination
        ? { originIata: origin.toUpperCase(), destinationIata: destination.toUpperCase() }
        : {}
  ).lean();
  const routeMap = new Map(routes.map((r) => [r.routeCode, r]));

  const gstRate = cabin === 'ECONOMY' ? 0.05 : 0.12;
  const results = flights.map((f) => {
    const r = routeMap.get(f.routeCode);
    const bucket = f.fareBuckets.find((b) => b.cabin === cabin && b.soldSeats < b.allocatedSeats) ?? f.fareBuckets.find((b) => b.cabin === cabin);
    const baseFare = bucket?.currentPriceINR ?? r?.baseFaresINR?.economy ?? 14500;
    const airportTax = r?.isInternational ? 2450 : 950;
    const gst = Math.round(baseFare * gstRate);
    const finalTotalINR = baseFare + airportTax + gst;
    const remainingSeats =
      cabin === 'BUSINESS'
        ? f.seatCapacity.business - f.seatsSold.business
        : cabin === 'PREMIUM_ECONOMY'
          ? f.seatCapacity.premiumEconomy - f.seatsSold.premiumEconomy
          : f.seatCapacity.economy - f.seatsSold.economy;

    return {
      flightInstanceId: f._id,
      flightNumber: f.flightNumber,
      routeCode: f.routeCode,
      originIata: f.originIata,
      destinationIata: f.destinationIata,
      aircraftModel: f.aircraftModel,
      aircraftRegistration: f.aircraftRegistration,
      scheduledDeparture: f.scheduledDeparture,
      scheduledArrival: f.scheduledArrival,
      estimatedDeparture: f.estimatedDeparture,
      estimatedArrival: f.estimatedArrival,
      status: f.status,
      delayMinutes: f.delayMinutes,
      delayReason: f.delayReason,
      remainingSeats: Math.max(0, remainingSeats),
      cabin,
      baseFareINR: baseFare,
      taxesAndGstINR: airportTax + gst,
      finalPriceWithTaxesINR: finalTotalINR,
      fareInclusions:
        cabin === 'BUSINESS'
          ? ['180° Lie-Flat Suite', '40kg Checked Baggage', 'Royal Lounge & Chauffeur Option', 'Hot Multi-Course Meal']
          : cabin === 'PREMIUM_ECONOMY'
            ? ['38" Extra Legroom', '30kg Checked Baggage', 'Priority Check-in', 'Regional Royal Meal']
            : ['Ergonomic Seat + USB-C', '20kg Checked + 7kg Cabin Bag', 'Complimentary Hot Meal'],
    };
  });

  // Collect matching competitor flights for honest comparison
  const competitors = routes.flatMap((r) =>
    r.competitors.map((c) => ({
      ...c,
      routeCode: r.routeCode,
      finalPriceWithTaxesINR: Math.round(c.fareMinINR * 1.12),
      note: 'Simulated competitor schedule for market comparison',
    }))
  );

  // One-ticket Partner interline connections if no direct BH flight exists
  let partnerConnections: unknown[] = [];
  if (results.length === 0 && origin && destination) {
    const firstLegs = await FlightInstance.find({ originIata: origin.toUpperCase(), status: { $nin: ['CANCELLED', 'LANDED'] } }).limit(3).lean();
    partnerConnections = firstLegs.map((leg) => ({
      itineraryType: 'ONE_TICKET_PARTNER_INTERLINE',
      bharatFlightNumber: leg.flightNumber,
      hubIata: leg.destinationIata,
      partnerLeg: `${leg.destinationIata}-${destination.toUpperCase()} (Partner Airline on Single Ticket)`,
      estimatedTotalWithTaxesINR: 24500,
      baggageThroughChecked: true,
    }));
  }

  res.json({
    results,
    competitors,
    partnerConnections,
    startupPhase: fleetCount === 0,
    upfrontTaxGuarantee: 'All fares shown include GST (SAC 9964) and airport UDF/PSF charges.',
  });
});

// Seat Map + Cabin Spec Hotspots (for 2D and 3D Seat Selection!)
publicWebsiteRouter.get('/public/flights/:flightInstanceId/seats', async (req, res) => {
  const flight = await FlightInstance.findById(req.params.flightInstanceId).lean();
  if (!flight) {
    res.status(404).json({ error: 'Flight not found' });
    return;
  }
  const aircraft = await Aircraft.findById(flight.aircraftId).lean();
  res.json({
    flightId: flight._id,
    flightNumber: flight.flightNumber,
    aircraftModel: flight.aircraftModel,
    seatLayout: aircraft?.seatLayout,
    seatCapacity: flight.seatCapacity,
    occupiedSeatNumbers: flight.occupiedSeatNumbers,
  });
});

publicWebsiteRouter.post('/public/fares/quote', async (req, res) => {
  try {
    const quote = await calculateFareQuote(req.body);
    res.json(quote);
  } catch (err) {
    res.status(400).json({ error: (err as Error).message });
  }
});

publicWebsiteRouter.get('/public/packages/options', async (req, res) => {
  const { destinationIata, travelDate } = req.query as Record<string, string>;
  const simState = travelDate
    ? null
    : await SimulationState.findOne({ key: 'GLOBAL_SIM' }).select('simTime').lean();
  const packageTravelDate =
    travelDate ?? simState?.simTime.toISOString().slice(0, 10) ?? new Date().toISOString().slice(0, 10);
  const [hotels, busBatches] = await Promise.all([
    HotelContract.find({
      isCrewOnlyBlock: false,
      ...(destinationIata ? { airportIata: destinationIata.toUpperCase() } : {}),
    }).lean(),
    SharedBusBatch.find({ travelDate: packageTravelDate }).lean(),
  ]);

  const enrichedHotels = hotels.map((h) => ({
    ...h,
    isMainFull: h.roomsBooked >= h.guaranteedRoomLimit,
    activeOptionName: h.roomsBooked >= h.guaranteedRoomLimit ? h.backupHotelName : h.hotelName,
    activeOurPriceINR: h.roomsBooked >= h.guaranteedRoomLimit ? h.backupHotelRateINR : h.ourRatePerNightINR,
    activeWebsitePriceINR: h.roomsBooked >= h.guaranteedRoomLimit ? h.backupHotelWebsitePriceINR : h.realWebsitePriceINR,
    backupNotice:
      h.roomsBooked >= h.guaranteedRoomLimit
        ? `${h.hotelName} is at capacity (${h.guaranteedRoomLimit}/${h.guaranteedRoomLimit}). Showing confirmed backup hotel ${h.backupHotelName}.`
        : null,
  }));

  res.json({
    hotels: enrichedHotels,
    feederCities: [
      { city: 'Rajkot', hubIata: 'AMD', busPriceINR: 550, taxiPriceINR: 2850, travelMin: 210 },
      { city: 'Bhavnagar', hubIata: 'AMD', busPriceINR: 520, taxiPriceINR: 2700, travelMin: 195 },
      { city: 'Vadodara', hubIata: 'AMD', busPriceINR: 420, taxiPriceINR: 2100, travelMin: 110 },
      { city: 'Surat', hubIata: 'BOM', busPriceINR: 650, taxiPriceINR: 3400, travelMin: 240 },
      { city: 'Jaipur', hubIata: 'DEL', busPriceINR: 690, taxiPriceINR: 3600, travelMin: 270 },
    ],
    sharedBusBatches: busBatches,
  });
});

publicWebsiteRouter.get('/public/hotels', async (_req, res) => {
  const hotels = await HotelContract.find({ isCrewOnlyBlock: false }).lean();
  res.json({ hotels });
});

publicWebsiteRouter.get('/public/layover-guide', async (_req, res) => {
  const hubs = await Airport.find({ iata: { $in: ['DEL', 'BOM', 'BLR', 'DXB', 'SIN'] } }).lean();
  res.json({
    tiers: [
      { code: 'SHORT', range: 'Under 4 Hours', title: 'Royal Express Refresh Zone', priceINR: 0, includes: ['Artisanal Chai & Snacks', 'High-Speed Wi-Fi', 'Priority Gate Escort'] },
      { code: 'MEDIUM', range: '4 to 8 Hours', title: 'Swarna Value Lounge', priceINR: 950, includes: ['Hot Regional Buffet', 'Rain Shower Suites', 'Quiet Work Pods'] },
      { code: 'LONG', range: 'Over 8 Hours', title: 'Maharaja Rest Suite & City Tour', priceINR: 2100, includes: ['Private Daybed Room', 'Full Dining', 'Guided Heritage City Tour (where visa allows)'] },
    ],
    hubs: hubs.map((h) => ({
      iata: h.iata,
      city: h.city,
      mctMinutes: h.mctMinutes,
      transitVisaRules: h.transitVisaRules,
    })),
  });
});

// Offers Page: ALWAYS executes backend Legal Compliance Gatekeeper before publishing offers!
publicWebsiteRouter.get('/public/offers', async (req, res) => {
  const partnerConsent = req.query.partnerConsent === 'true';
  const rawOffers = [
    {
      id: 'OFFER-BDAY',
      title: 'Passport-Verified Birthday & Anniversary Surprise',
      subtitle: 'Up to 50% off base fare on select empty seats + complimentary onboard cake & floral welcome',
      terms: 'Valid when passport DOB matches travel date. Cake & bouquet included; capped at ₹12,500 discount on <85% load flights.',
      requiresConsent: false,
      type: 'CELEBRATION',
    },
    {
      id: 'OFFER-CHILD',
      title: 'School Holiday Family Saver (Children <15)',
      subtitle: '15% seasonal discount on family travel outside peak sold-out departures',
      terms: 'Automatically gated when flight load factor is below 82%. Final tax-inclusive fare displayed upfront.',
      requiresConsent: false,
      type: 'FAMILY_SEASONAL',
    },
    {
      id: 'OFFER-PARTNER',
      title: 'Partner Channel Last-Seat Recovery (MakeMyTrip / Ixigo / Paytm)',
      subtitle: 'Exclusive recovered seat alerts only for opted-in travellers',
      terms: 'Standard ₹3,500 cancellation fee applies if changed/cancelled after booking. Shown transparently before payment.',
      requiresConsent: true,
      type: 'PARTNER',
    },
  ];

  const verifiedOffers = [];
  for (const off of rawOffers) {
    const check = await runLegalComplianceGatekeeper({
      entityType: off.requiresConsent ? 'PARTNER_MESSAGE' : 'OFFER',
      entitySummary: off.title,
      data: {
        basePriceINR: 12000,
        taxesAndFeesINR: 2400,
        shownFinalPriceINR: 14400,
        customerConsentGiven: off.requiresConsent ? partnerConsent : true,
        cancellationFeeDisclosed: true,
        childDiscountLoadFactorPct: off.type === 'FAMILY_SEASONAL' ? 68 : undefined,
      },
    });
    verifiedOffers.push({ ...off, legalCheck: check, eligibleToShow: check.passed });
  }

  res.json({ offers: verifiedOffers, partnerChannels: await PartnerChannel.find().lean() });
});

publicWebsiteRouter.get('/public/legal', (_req, res) => {
  res.json({ disclaimer: LEGAL_DISCLAIMER, rules: LEGAL_RULE_LIBRARY });
});

// Customer Auth & 2-Minute Demo Mode
publicWebsiteRouter.post('/customer/auth/register', async (req, res) => {
  const { email, password, fullName, phone, dateOfBirth, anniversaryDate, passportNumberDemo, homeCity, preferredLanguage = 'en' } = req.body;
  const exists = await User.findOne({ email: String(email).toLowerCase() });
  if (exists) {
    res.status(409).json({ error: 'Email already registered' });
    return;
  }
  const passwordHash = await bcrypt.hash(password || 'Demo@123', 10);
  const user = await User.create({
    email: String(email).toLowerCase(),
    passwordHash,
    fullName,
    phone,
    role: 'CUSTOMER',
    dateOfBirth,
    passportDob: dateOfBirth,
    anniversaryDate,
    passportNumberDemo: passportNumberDemo || 'DEMO-IND-001',
    homeCity: homeCity || 'Ahmedabad',
    preferredLanguage,
  });
  const token = signAuthToken({ userId: String(user._id), email: user.email, fullName: user.fullName, role: user.role });
  res.status(201).json({ token, user });
});

publicWebsiteRouter.post('/customer/auth/login', async (req, res) => {
  const { email, password } = req.body as { email: string; password: string };
  const user = await User.findOne({ email: email?.toLowerCase(), role: 'CUSTOMER' });
  if (!user) {
    res.status(401).json({ error: 'Account not found' });
    return;
  }
  const ok = await bcrypt.compare(password, user.passwordHash);
  if (!ok) {
    res.status(401).json({ error: 'Invalid password' });
    return;
  }
  const token = signAuthToken({ userId: String(user._id), email: user.email, fullName: user.fullName, role: user.role });
  res.json({ token, user });
});

// Instant 2-Minute Demo Traveller Login (pre-filled Birthday Match profile!)
publicWebsiteRouter.post('/customer/auth/demo', async (_req, res) => {
  const user = await User.findOne({ email: 'aarav.demo@bharatairlines.in' });
  if (!user) {
    res.status(404).json({ error: 'Demo profile not found' });
    return;
  }
  const token = signAuthToken({ userId: String(user._id), email: user.email, fullName: user.fullName, role: user.role });
  res.json({ token, user });
});

publicWebsiteRouter.get('/customer/profile', requireAuth(['CUSTOMER', 'CORPORATE_ADMIN', 'CORPORATE_EMPLOYEE']), async (req, res) => {
  const user = await User.findById(req.auth!.userId).select('-passwordHash').lean();
  res.json({ user });
});

publicWebsiteRouter.patch('/customer/consent', requireAuth(), async (req, res) => {
  const { partnerOffers, marketingEmails, birthdayAlerts } = req.body as Record<string, boolean>;
  const user = await User.findByIdAndUpdate(
    req.auth!.userId,
    {
      $set: {
        'consent.partnerOffers': Boolean(partnerOffers),
        'consent.marketingEmails': Boolean(marketingEmails),
        'consent.birthdayAlerts': Boolean(birthdayAlerts),
        'consent.consentedAt': new Date(),
      },
    },
    { new: true }
  ).select('-passwordHash');
  res.json({ user });
});

// Customer Bookings Lifecycle (Create -> Test Pay -> Ticket -> Check-in -> Change -> Cancel)
publicWebsiteRouter.post('/customer/bookings', optionalAuth, async (req, res) => {
  try {
    const booking = await createUnifiedBooking({
      ...req.body,
      userId: req.auth?.userId ?? req.body.userId,
      source: req.body.source ?? 'CUSTOMER_WEB',
    });
    res.status(201).json({ booking });
  } catch (err) {
    res.status(400).json({ error: (err as Error).message });
  }
});

publicWebsiteRouter.post('/customer/bookings/:pnr/pay', async (req, res) => {
  try {
    const booking = await confirmDemoPayment(req.params.pnr);
    res.json({ booking, demoGatewayMessage: 'Test Payment Gateway Approved (Simulation Only — Zero Real Money Charged)' });
  } catch (err) {
    res.status(400).json({ error: (err as Error).message });
  }
});

publicWebsiteRouter.get('/customer/bookings', optionalAuth, async (req, res) => {
  const filter = req.auth?.userId ? { userId: req.auth.userId } : {};
  const bookings = await Booking.find(filter).populate('flightInstanceId').sort({ createdAt: -1 }).limit(30).lean();
  res.json({ bookings });
});

publicWebsiteRouter.get('/customer/bookings/:pnr', async (req, res) => {
  const booking = await Booking.findOne({ pnr: req.params.pnr.toUpperCase() }).populate('flightInstanceId').lean();
  if (!booking) {
    res.status(404).json({ error: 'Booking not found' });
    return;
  }
  res.json({ booking });
});

publicWebsiteRouter.post('/customer/bookings/:pnr/checkin', async (req, res) => {
  const booking = await Booking.findOne({ pnr: req.params.pnr.toUpperCase() });
  if (!booking) {
    res.status(404).json({ error: 'Booking not found' });
    return;
  }
  if (booking.status === 'CANCELLED') {
    res.status(400).json({ error: 'Cancelled booking cannot check in' });
    return;
  }
  booking.status = 'CHECKED_IN';
  booking.checkedInAt = new Date();
  booking.boardingPassCode = booking.boardingPassCode || `BP-${booking.pnr}-${booking.flightNumber}`;
  await booking.save();
  res.json({ booking });
});

publicWebsiteRouter.post('/customer/bookings/:pnr/change', async (req, res) => {
  const { newSeatNumber } = req.body as { newSeatNumber?: string };
  const booking = await Booking.findOne({ pnr: req.params.pnr.toUpperCase() });
  if (!booking) {
    res.status(404).json({ error: 'Booking not found' });
    return;
  }
  if (newSeatNumber && booking.passengers[0]) {
    booking.passengers[0].seatNumber = newSeatNumber;
    await booking.save();
  }
  res.json({ booking, message: 'Booking updated cleanly.' });
});

publicWebsiteRouter.post('/customer/bookings/:pnr/cancel', async (req, res) => {
  try {
    const result = await cancelBookingAndReleaseInventory(req.params.pnr);
    res.json(result);
  } catch (err) {
    res.status(400).json({ error: (err as Error).message });
  }
});

// Corporate Portal Endpoints
publicWebsiteRouter.post('/corporate/auth/login', async (req, res) => {
  const { email, password } = req.body as { email?: string; password?: string };
  if (typeof email !== 'string' || !email.trim() || typeof password !== 'string' || !password) {
    res.status(400).json({ error: 'Email and password are required.' });
    return;
  }
  const user = await User.findOne({ email: email.trim().toLowerCase(), role: { $in: ['CORPORATE_ADMIN', 'CORPORATE_EMPLOYEE'] } });
  if (!user) {
    res.status(401).json({ error: 'Corporate user not found' });
    return;
  }
  const ok = await bcrypt.compare(password, user.passwordHash);
  if (!ok) {
    res.status(401).json({ error: 'Invalid credentials' });
    return;
  }
  const token = signAuthToken({
    userId: String(user._id),
    email: user.email,
    fullName: user.fullName,
    role: user.role,
    corporateAccountId: user.corporateAccountId ? String(user.corporateAccountId) : undefined,
  });
  res.json({ token, user });
});

publicWebsiteRouter.get('/corporate/account', async (req, res) => {
  const corpId = (req.query.corporateAccountId as string) || undefined;
  const account = corpId ? await CorporateAccount.findById(corpId).lean() : await CorporateAccount.findOne().lean();
  res.json({ account });
});

publicWebsiteRouter.post('/corporate/employees', async (req, res) => {
  const { corporateAccountId, fullName, email, department, role = 'TRAVELER' } = req.body;
  const account = corporateAccountId ? await CorporateAccount.findById(corporateAccountId) : await CorporateAccount.findOne();
  if (!account) {
    res.status(404).json({ error: 'Corporate account not found' });
    return;
  }
  account.employees.push({ fullName, email, department, role });
  await account.save();
  res.status(201).json({ account });
});

publicWebsiteRouter.patch('/corporate/policy', async (req, res) => {
  const { corporateAccountId, travelPolicy } = req.body;
  const account = corporateAccountId ? await CorporateAccount.findById(corporateAccountId) : await CorporateAccount.findOne();
  if (!account) {
    res.status(404).json({ error: 'Corporate account not found' });
    return;
  }
  account.travelPolicy = { ...account.travelPolicy, ...travelPolicy };
  await account.save();
  res.json({ account });
});

publicWebsiteRouter.post('/corporate/bookings/request', async (req, res) => {
  const { corporateAccountId, employeeEmail, employeeName, flightInstanceId, cabin = 'ECONOMY', hotelCity = 'London', hotelNightRateINR = 9400 } = req.body;
  const [account, flight] = await Promise.all([
    corporateAccountId ? CorporateAccount.findById(corporateAccountId) : CorporateAccount.findOne(),
    FlightInstance.findById(flightInstanceId).lean(),
  ]);
  if (!account || !flight) {
    res.status(404).json({ error: 'Corporate account or flight not found' });
    return;
  }
  const cityCode = flight.destinationIata;
  const maxHotelCap = account.travelPolicy.maxHotelPerNightINR?.[cityCode] ?? 15000;
  const cabinAllowed = account.travelPolicy.allowedCabins.includes(cabin);
  const policyCompliant = cabinAllowed && hotelNightRateINR <= maxHotelCap;
  const estTotal = Math.round((flight.fareBuckets[0]?.currentPriceINR ?? 28000) * (1 - account.exclusiveDiscountPct / 100) + hotelNightRateINR + 3800);

  const reqObj = {
    requestId: `CRQ-${Date.now().toString().slice(-5)}`,
    employeeEmail,
    employeeName,
    routeCode: flight.routeCode,
    travelDate: flight.scheduledDeparture.toISOString().slice(0, 10),
    cabin,
    estimatedTotalINR: estTotal,
    hotelCity,
    hotelNightRateINR,
    policyCompliant,
    policyNotes: policyCompliant
      ? `Compliant: ${cabin} allowed & hotel ₹${hotelNightRateINR} <= cap ₹${maxHotelCap}.`
      : `Policy Breach: Check cabin allowance (${cabin}) or hotel cap (₹${maxHotelCap}).`,
    status: 'PENDING_MANAGER' as const,
    createdAt: new Date(),
  };

  account.approvalRequests.unshift(reqObj);
  await account.save();
  res.status(201).json({ request: reqObj, account });
});

publicWebsiteRouter.post('/corporate/bookings/:requestId/approve', async (req, res) => {
  const { decision = 'APPROVED' } = req.body as { decision: 'APPROVED' | 'REJECTED' };
  const account = await CorporateAccount.findOne({ 'approvalRequests.requestId': req.params.requestId });
  if (!account) {
    res.status(404).json({ error: 'Approval request not found' });
    return;
  }
  const item = account.approvalRequests.find((r) => r.requestId === req.params.requestId);
  if (!item) {
    res.status(404).json({ error: 'Request item not found' });
    return;
  }

  item.status = decision;
  let booking = null;
  if (decision === 'APPROVED') {
    const flight = await FlightInstance.findOne({ routeCode: item.routeCode, status: { $nin: ['CANCELLED', 'LANDED'] } });
    if (flight) {
      booking = await createUnifiedBooking({
        corporateAccountId: String(account._id),
        flightInstanceId: String(flight._id),
        cabin: item.cabin as 'ECONOMY' | 'PREMIUM_ECONOMY' | 'BUSINESS',
        passengers: [
          {
            fullName: item.employeeName,
            dateOfBirth: '1991-04-12',
            passportNumberDemo: 'CORP-99210',
            passportDob: '1991-04-12',
            seatNumber: '8A',
            mealPreference: 'VEG_INDIAN',
          },
        ],
        doorToDoor: { enabled: true, pickupCity: 'Office Hub', pickupMode: 'PRIVATE_TAXI', hotelNights: 1 },
        partnerOffersConsent: false,
        birthdaySurpriseConsent: false,
        source: 'CORPORATE_PORTAL',
        customerSegment: 'CORPORATE',
        autoPayDemo: true,
      });
      item.status = 'BOOKED';
      item.pnr = booking.pnr;
      account.spentToDateINR += booking.pricing.totalAmountINR;
    }
  }
  await account.save();
  res.json({ request: item, booking, account });
});

publicWebsiteRouter.get('/corporate/invoices', async (_req, res) => {
  const account = await CorporateAccount.findOne().lean();
  res.json({ monthlyInvoices: account?.monthlyInvoices ?? [], gstin: account?.gstin, companyName: account?.companyName });
});
