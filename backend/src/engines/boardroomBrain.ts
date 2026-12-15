import { Route } from '../models/Route.js';
import { Airport } from '../models/Airport.js';
import { AiAgentProfile, DecisionInboxItem } from '../models/LegalAndAgent.js';
import { greatCircleKm, computeBlockTimeMin, AIRCRAFT_CATALOG } from './aviationMath.js';
import { recordLedgerEntry } from './ledgerEngine.js';

export interface RouteCandidateProposal {
  originIata: string;
  destinationIata: string;
  destCity: string;
  destCountry: string;
  destCountryCode: string;
  destIcao: string;
  lat: number;
  lon: number;
  timezoneOffsetMin: number;
  currency: string;
  fuelPriceLocal: number;
  routeCode: string;
  distanceKm: number;
  blockHours: string;
  dailyPaxMarket: number;
  ecoFareINR: number;
  peFareINR: number;
  bizFareINR: number;
  competitorAirline: string;
  competitorFlightNo: string;
  competitorFareINR: number;
  recommendedModel: keyof typeof AIRCRAFT_CATALOG;
  monthlyNetEstINR: number;
  worstMonthlyEstINR: number;
  keywords: string[];
}

const INTERNATIONAL_EXPANSION_BANK: Array<{
  originIata: string;
  destinationIata: string;
  destCity: string;
  destCountry: string;
  destCountryCode: string;
  destIcao: string;
  lat: number;
  lon: number;
  timezoneOffsetMin: number;
  currency: string;
  fuelPriceLocal: number;
  dailyPaxMarket: number;
  ecoFareINR: number;
  competitorAirline: string;
  competitorFlightNo: string;
  competitorFareINR: number;
  recommendedModel: keyof typeof AIRCRAFT_CATALOG;
  keywords: string[];
}> = [
  {
    originIata: 'AMD',
    destinationIata: 'DOH',
    destCity: 'Doha',
    destCountry: 'Qatar',
    destCountryCode: 'QA',
    destIcao: 'OTHH',
    lat: 25.2731,
    lon: 51.6081,
    timezoneOffsetMin: 180,
    currency: 'USD',
    fuelPriceLocal: 0.72,
    dailyPaxMarket: 385,
    ecoFareINR: 14600,
    competitorAirline: 'Qatar Airways',
    competitorFlightNo: 'QR535',
    competitorFareINR: 19400,
    recommendedModel: 'A320neo',
    keywords: ['doha', 'doh', 'qatar', 'gulf', 'ahmedabad', 'amd', 'short', 'budget'],
  },
  {
    originIata: 'BLR',
    destinationIata: 'BKK',
    destCity: 'Bangkok',
    destCountry: 'Thailand',
    destCountryCode: 'TH',
    destIcao: 'VTBS',
    lat: 13.69,
    lon: 100.7501,
    timezoneOffsetMin: 420,
    currency: 'USD',
    fuelPriceLocal: 0.76,
    dailyPaxMarket: 440,
    ecoFareINR: 15400,
    competitorAirline: 'Thai Airways',
    competitorFlightNo: 'TG326',
    competitorFareINR: 19900,
    recommendedModel: 'A320neo',
    keywords: ['bangkok', 'bkk', 'thailand', 'bengaluru', 'blr', 'asean', 'tourism'],
  },
  {
    originIata: 'BOM',
    destinationIata: 'MLE',
    destCity: 'Male (Maldives)',
    destCountry: 'Maldives',
    destCountryCode: 'MV',
    destIcao: 'VRMM',
    lat: 4.1918,
    lon: 73.5291,
    timezoneOffsetMin: 300,
    currency: 'USD',
    fuelPriceLocal: 0.84,
    dailyPaxMarket: 495,
    ecoFareINR: 12200,
    competitorAirline: 'IndiGo',
    competitorFlightNo: '6E1127',
    competitorFareINR: 14900,
    recommendedModel: 'A320neo',
    keywords: ['maldives', 'male', 'mle', 'mumbai', 'bom', 'leisure', 'holiday'],
  },
  {
    originIata: 'DEL',
    destinationIata: 'DPS',
    destCity: 'Bali (Denpasar)',
    destCountry: 'Indonesia',
    destCountryCode: 'ID',
    destIcao: 'WADD',
    lat: -8.7482,
    lon: 115.1672,
    timezoneOffsetMin: 480,
    currency: 'USD',
    fuelPriceLocal: 0.79,
    dailyPaxMarket: 410,
    ecoFareINR: 26800,
    competitorAirline: 'Batik Air',
    competitorFlightNo: 'ID6020',
    competitorFareINR: 33900,
    recommendedModel: 'A321XLR',
    keywords: ['bali', 'dps', 'indonesia', 'delhi', 'del', 'a321xlr', 'honeymoon'],
  },
  {
    originIata: 'BOM',
    destinationIata: 'NBO',
    destCity: 'Nairobi',
    destCountry: 'Kenya',
    destCountryCode: 'KE',
    destIcao: 'HKJK',
    lat: -1.3192,
    lon: 36.9278,
    timezoneOffsetMin: 180,
    currency: 'USD',
    fuelPriceLocal: 0.88,
    dailyPaxMarket: 295,
    ecoFareINR: 31500,
    competitorAirline: 'Kenya Airways',
    competitorFlightNo: 'KQ203',
    competitorFareINR: 39200,
    recommendedModel: 'A321XLR',
    keywords: ['nairobi', 'nbo', 'kenya', 'africa', 'mumbai', 'bom'],
  },
  {
    originIata: 'DEL',
    destinationIata: 'NRT',
    destCity: 'Tokyo Narita',
    destCountry: 'Japan',
    destCountryCode: 'JP',
    destIcao: 'RJAA',
    lat: 35.772,
    lon: 140.3929,
    timezoneOffsetMin: 540,
    currency: 'USD',
    fuelPriceLocal: 0.82,
    dailyPaxMarket: 425,
    ecoFareINR: 42500,
    competitorAirline: 'ANA',
    competitorFlightNo: 'NH828',
    competitorFareINR: 54000,
    recommendedModel: 'B787-9',
    keywords: ['tokyo', 'nrt', 'japan', 'delhi', 'del', 'widebody', '787', 'b787'],
  },
  {
    originIata: 'BOM',
    destinationIata: 'CDG',
    destCity: 'Paris Charles de Gaulle',
    destCountry: 'France',
    destCountryCode: 'FR',
    destIcao: 'LFPG',
    lat: 49.0097,
    lon: 2.5479,
    timezoneOffsetMin: 60,
    currency: 'EUR',
    fuelPriceLocal: 0.91,
    dailyPaxMarket: 480,
    ecoFareINR: 36800,
    competitorAirline: 'Air France',
    competitorFlightNo: 'AF217',
    competitorFareINR: 46800,
    recommendedModel: 'A350-900',
    keywords: ['paris', 'cdg', 'france', 'europe', 'mumbai', 'bom', 'a350'],
  },
];

export function buildRouteCandidates(params: {
  utterance: string;
  existingRouteCodes: Set<string>;
  airportCoords: Map<string, { lat: number; lon: number }>;
  fleetModels: string[];
}): RouteCandidateProposal[] {
  const lower = params.utterance.toLowerCase();
  const available = INTERNATIONAL_EXPANSION_BANK.filter(
    (c) => !params.existingRouteCodes.has(`${c.originIata}-${c.destinationIata}`)
  );
  const pool = available.length > 0 ? available : INTERNATIONAL_EXPANSION_BANK;

  const scored = pool.map((c) => {
    const orig = params.airportCoords.get(c.originIata) ?? { lat: 23.0734, lon: 72.6266 };
    const dist = greatCircleKm(orig.lat, orig.lon, c.lat, c.lon);
    const hrs = (computeBlockTimeMin(dist, 855, orig.lon, c.lon) / 60).toFixed(1);

    let relevance = 0;
    for (const kw of c.keywords) {
      if (lower.includes(kw)) relevance += 40;
    }
    if (params.fleetModels.includes(c.recommendedModel)) relevance += 20;
    if (params.fleetModels.length === 0 && c.recommendedModel === 'A320neo') relevance += 15;

    const monthlyNetEstINR = Math.round(c.dailyPaxMarket * 0.22 * 30 * (c.ecoFareINR * 0.16));
    const worstMonthlyEstINR = Math.round(-monthlyNetEstINR * 0.45);

    return {
      relevance,
      item: {
        ...c,
        routeCode: `${c.originIata}-${c.destinationIata}`,
        distanceKm: dist,
        blockHours: hrs,
        peFareINR: Math.round(c.ecoFareINR * 1.85),
        bizFareINR: Math.round(c.ecoFareINR * 3.9),
        monthlyNetEstINR,
        worstMonthlyEstINR,
      } satisfies RouteCandidateProposal,
    };
  });

  scored.sort((a, b) => b.relevance - a.relevance || b.item.dailyPaxMarket - a.item.dailyPaxMarket);
  return scored.slice(0, 2).map((s) => s.item);
}

export async function executeConfirmedBoardroomProposal(params: {
  proposal: {
    type: 'NEW_ROUTE' | 'ACQUIRE_FLEET' | 'FLEET_SELL_OR_LEASE_OUT' | 'SEED_CAPITAL' | 'LOAN_APPLICATION' | 'HIRE_CREW' | 'PRICING_STRATEGY';
    summary: string;
    payload: Record<string, unknown>;
  };
  attendeeIds: string[];
  simDate: Date;
  mdNote: string;
  hasPlanes: boolean;
}) {
  const { proposal, attendeeIds, simDate, mdNote, hasPlanes } = params;
  let actionResultSummary = '';
  let inboxTitle = '';
  let moduleSection: 'FLEET' | 'ROUTES' | 'CREW' | 'PRICING' | 'FINANCE' = 'ROUTES';
  let amountINR = 0;
  let bestCaseINR = 45000000;
  let expectedCaseINR = 24000000;
  let worstCaseINR = -12000000;
  let recommendation = '';
  let actionType = 'BOARDROOM_APPROVED_WORKPLAN';

  if (proposal.type === 'FLEET_SELL_OR_LEASE_OUT') {
    const reg = String(proposal.payload.registration ?? '');
    const disposition = String(proposal.payload.disposition ?? 'LEASE_OUT');
    const estProceedsINR = Number(proposal.payload.estProceedsINR ?? 120000000);
    moduleSection = 'FLEET';
    inboxTitle = `Boardroom Fleet Disposition: ${disposition === 'SELL' ? 'Sell' : 'Lease-Out'} ${reg || 'Idle Aircraft'}`;
    amountINR = estProceedsINR;
    bestCaseINR = Math.round(estProceedsINR * 1.2);
    expectedCaseINR = estProceedsINR;
    worstCaseINR = Math.round(estProceedsINR * 0.7);
    recommendation = `Approve ${disposition === 'SELL' ? 'sale' : 'dry lease-out'} of ${reg || 'selected aircraft'} in Inbox to credit ₹${(estProceedsINR / 1e7).toFixed(2)} Cr immediately to treasury & revenue.`;
    actionType = 'FLEET_SELL_OR_LEASE_OUT';
    actionResultSummary = `Prepared ${disposition} directive for ${reg || 'aircraft'} (+₹${(estProceedsINR / 1e7).toFixed(2)} Cr) in Inbox.`;
  } else if (proposal.type === 'NEW_ROUTE') {
    const p = proposal.payload as unknown as RouteCandidateProposal;
    // 1. Ensure destination Airport exists in MongoDB for real scheduling & CARTO radar!
    let orig = await Airport.findOne({ iata: p.originIata });
    if (!orig) orig = await Airport.findOne({ isHubEligible: true });

    await Airport.findOneAndUpdate(
      { iata: p.destinationIata },
      {
        $setOnInsert: {
          iata: p.destinationIata,
          icao: p.destIcao,
          name: `${p.destCity} International Airport`,
          city: p.destCity,
          country: p.destCountry,
          countryCode: p.destCountryCode,
          lat: p.lat,
          lon: p.lon,
          timezoneOffsetMin: p.timezoneOffsetMin,
          isHubEligible: false,
          isDomesticIndia: false,
          maxSlotsPerHour: 28,
          usedSlotsPerHour: 16,
          landingFeeWidebodyINR: 345000,
          landingFeeNarrowbodyINR: 145000,
          mctMinutes: 75,
          transitVisaRules: { indianPassportAirsideFree: true, cityTourVisaFreeOrEvisa: true, note: `${p.destCity} airport transit guidelines apply.` },
          fuelStations: [
            { supplier: `${p.destCity} Jet A-1 Aviation`, pricePerLiterLocal: p.fuelPriceLocal, currency: p.currency, taxPct: 0, deliveryFeeINR: 11000, contractDiscountPct: 2.0, isPreferred: true, provenance: 'SIMULATED' },
          ],
          weatherProfile: { dominantRisk: 'CLEAR', currentCondition: 'Clear VMC', visibilityMeters: 9000, windKnots: 9, tempCelsius: 24, delayRiskPct: 5, provenance: 'SIMULATED' },
        },
      },
      { upsert: true, new: true }
    );

    const outMin = computeBlockTimeMin(p.distanceKm, 855, orig?.lon ?? 77.1, p.lon);
    const inMin = computeBlockTimeMin(p.distanceKm, 855, p.lon, orig?.lon ?? 77.1);

    await Route.findOneAndUpdate(
      { routeCode: p.routeCode },
      {
        $set: {
          originIata: p.originIata,
          destinationIata: p.destinationIata,
          distanceKm: p.distanceKm,
          outboundFlightTimeMin: outMin,
          inboundFlightTimeMin: inMin,
          allowedAircraftModels: [p.recommendedModel, 'A321XLR', 'B787-9'],
          isDomesticFeeder: false,
          isInternational: true,
          isActive: hasPlanes,
          recommendedHubIata: p.originIata,
          bankWave: 'NIGHT_INTL_BANK',
          competitors: [
            {
              airline: p.competitorAirline,
              flightNumber: p.competitorFlightNo,
              departureTimeLocal: '03:20',
              arrivalTimeLocal: '07:10',
              aircraft: p.recommendedModel,
              stops: 0,
              fareMinINR: p.competitorFareINR,
              fareMaxINR: Math.round(p.competitorFareINR * 1.45),
              serviceRating: 4.5,
              provenance: 'SIMULATED',
            },
          ],
          demandProfile: {
            localDailyDemandPax: p.dailyPaxMarket,
            connectingDailyDemandPax: Math.round(p.dailyPaxMarket * 0.35),
            avgMarketFareINR: p.competitorFareINR,
            seasonalityPeakMonths: [4, 5, 10, 11, 12],
            provenance: 'SIMULATED',
          },
          baseFaresINR: { economy: p.ecoFareINR, premiumEconomy: p.peFareINR, business: p.bizFareINR },
        },
      },
      { upsert: true, new: true }
    );

    moduleSection = 'ROUTES';
    inboxTitle = `Launch Slot Setup: ${p.routeCode} (${p.destCity} via ${p.recommendedModel})`;
    amountINR = p.ecoFareINR;
    bestCaseINR = p.monthlyNetEstINR;
    expectedCaseINR = Math.round(p.monthlyNetEstINR * 0.65);
    worstCaseINR = p.worstMonthlyEstINR;
    recommendation = `Route ${p.routeCode} (${p.distanceKm} km) registered in Routes & Schedule! Assign a ${p.recommendedModel} aircraft and rated Captains to publish Flight #1.`;
    actionType = 'BOARDROOM_ROUTE_LAUNCH';
    actionResultSummary = `Created airport ${p.destinationIata} & route ${p.routeCode} (${p.distanceKm} km, Eco ₹${p.ecoFareINR.toLocaleString('en-IN')}) in Routes & Schedule.`;
  } else if (proposal.type === 'ACQUIRE_FLEET') {
    const modelCode = String(proposal.payload.modelCode ?? 'A320neo');
    const acqMode = String(proposal.payload.acquisitionMode ?? 'LEASED');
    const estCostINR = Number(proposal.payload.estCostINR ?? 410000000);
    moduleSection = 'FLEET';
    inboxTitle = `Boardroom Fleet Directive: Acquire ${modelCode} (${acqMode})`;
    amountINR = estCostINR;
    bestCaseINR = 195000000;
    expectedCaseINR = 88000000;
    worstCaseINR = -92000000;
    recommendation = `Open Fleet -> Buy / Lease Showroom and confirm ${modelCode} (${acqMode}) order with GIFT City / Value Cabin vendor savings.`;
    actionType = 'BOARDROOM_FLEET_ORDER';
    actionResultSummary = `Prepared ${modelCode} (${acqMode}) acquisition workplan (₹${(estCostINR / 1e7).toFixed(1)} Cr) in Inbox & Fleet team logs.`;
  } else if (proposal.type === 'HIRE_CREW') {
    const aircraftType = String(proposal.payload.aircraftType ?? 'A320neo');
    moduleSection = 'CREW';
    inboxTitle = `Boardroom HR Directive: Hire ${aircraftType} Flight Deck, Cabin & LAME Team`;
    amountINR = Number(proposal.payload.estCostINR ?? 38000000);
    recommendation = `Open Crew & HR, select ${aircraftType} rating + Rented Simulator slots, and execute onboarding.`;
    actionType = 'BOARDROOM_CREW_HIRE';
    actionResultSummary = `Queued ${aircraftType} recruitment & simulator training cohort plan into MD Inbox.`;
  } else if (proposal.type === 'SEED_CAPITAL') {
    const eqINR = Number(proposal.payload.amountRaisedINR ?? 2500000000);
    moduleSection = 'FINANCE';
    inboxTitle = `Boardroom Capital Plan: Raise ₹${(eqINR / 1e7).toFixed(0)} Cr Seed Equity`;
    amountINR = eqINR;
    bestCaseINR = eqINR;
    expectedCaseINR = eqINR;
    worstCaseINR = Math.round(eqINR * 0.5);
    recommendation = `Open Finance -> Seed Equity (or Home Launchpad Quick Seed button) to inject ₹${(eqINR / 1e7).toFixed(0)} Cr.`;
    actionType = 'BOARDROOM_SEED_EQUITY';
    actionResultSummary = `Prepared ₹${(eqINR / 1e7).toFixed(0)} Cr Seed Equity capitalization directive for final Finance execution.`;
  } else {
    moduleSection = 'FINANCE';
    inboxTitle = `Boardroom Business Directive: ${proposal.summary.slice(0, 56)}`;
    recommendation = proposal.summary;
    actionResultSummary = `Logged Boardroom business directive: ${proposal.summary}`;
  }

  await DecisionInboxItem.create({
    inboxCode: `INB-BR-${Date.now().toString().slice(-6)}`,
    title: inboxTitle,
    moduleSection,
    urgency: 'HIGH',
    raisedByAgentId: 'csuite-cco',
    raisedByAgentName: 'Boardroom Executive Consensus',
    summary: `${proposal.summary} (MD Instruction: "${mdNote}")`,
    amountINR,
    bestCaseINR,
    expectedCaseINR,
    worstCaseINR,
    recommendation,
    whatNotToDo: 'Verify cash liquidity and type-rated crew before committing irreversible capital.',
    risks: ['Fuel sensitivity +/- 20%', 'Slot timing vs incumbent competitor'],
    ifWaitConsequence: 'Competing carriers capture seasonal bookings on target corridor.',
    actionType,
    actionPayload: proposal.payload,
    status: 'PENDING',
  });

  await recordLedgerEntry({
    actorType: 'MD',
    actorName: 'Managing Director & CEO',
    section: 'AI_MEETING',
    subSection: 'MEETING_MINUTES',
    direction: 'INFO',
    amountINR: 0,
    vendorOrCounterparty: 'Boardroom Confirmed Workplan',
    reason: `MD confirmed Boardroom proposal: ${proposal.summary}`,
    mdDecision: 'APPROVED',
    resultSummary: actionResultSummary,
  });

  // Update active logs of attending AI employees so MD sees them working on the directive
  await AiAgentProfile.updateMany(
    { agentId: { $in: attendeeIds } },
    {
      $set: { lastActivitySummary: `Executing MD directive: ${actionResultSummary}` },
      $push: {
        activityLog: {
          timestamp: new Date(),
          simDate,
          action: `Boardroom execution: ${proposal.type}`,
          reason: actionResultSummary,
          autonomousExecuted: true,
        },
      },
    }
  );

  return actionResultSummary;
}

export interface BoardroomContextState {
  lastTopic?: 'NEW_ROUTE' | 'ACQUIRE_FLEET' | 'SELL_OR_LEASE_OUT' | 'FUNDING_LOAN' | 'HIRE_CREW' | 'PRICING' | 'OPERATIONS' | 'GENERAL';
  pendingProposal?: {
    type: 'NEW_ROUTE' | 'ACQUIRE_FLEET' | 'FLEET_SELL_OR_LEASE_OUT' | 'SEED_CAPITAL' | 'LOAN_APPLICATION' | 'HIRE_CREW' | 'PRICING_STRATEGY';
    summary: string;
    payload: Record<string, unknown>;
  };
  candidatesDiscussed?: RouteCandidateProposal[];
  lastExecutedAction?: string;
}

export interface GeneratedAgentReply {
  agentId: string;
  agentName: string;
  roleTitle: string;
  department: string;
  text: string;
  disagreesWith?: string;
}

export interface BoardroomTurnOutcome {
  replies: GeneratedAgentReply[];
  updatedContext: BoardroomContextState;
  executedActionSummary: string;
  screenConfirmationRepeat: string;
  newProposedAction?: {
    description: string;
    ownerAgent: string;
    requiresMdInboxClick: boolean;
    confirmedByMd: boolean;
  };
}

function findAddressedAgents(utteranceLower: string, attendees: Array<{ agentId: string; name: string; roleTitle: string; department: string }>) {
  const matchedIds = new Set<string>();
  const roleHints: Array<{ match: RegExp; ids: string[] }> = [
    { match: /\b(cfo|finance|meera|cash|budget|money|profit|cost)\b/, ids: ['csuite-cfo', 'agent-cashflow'] },
    { match: /\b(cco|commercial|rohan|route|routes|market|network|marketing|sales)\b/, ids: ['csuite-cco', 'agent-route', 'agent-pricing'] },
    { match: /\b(cso|safety|vikram|dgca|maintenance|compliance|legal)\b/, ids: ['csuite-cso', 'agent-maint', 'agent-legal'] },
    { match: /\b(coo|operations|occ|slot|delay|schedule|turnaround|ground)\b/, ids: ['csuite-coo', 'agent-occ', 'agent-slot'] },
    { match: /\b(chro|hr|crew|pilot|staff|hiring|salary|roster|training)\b/, ids: ['csuite-chro', 'agent-roster', 'agent-crew-pay'] },
    { match: /\b(bank|rbi|loan|credit|debt|lender)\b/, ids: ['agent-bank'] },
    { match: /\b(fuel|hedge|atf)\b/, ids: ['agent-fuel'] },
  ];

  for (const a of attendees) {
    const firstName = a.name.split(' ')[0]?.toLowerCase() ?? '';
    if (firstName.length >= 3 && utteranceLower.includes(firstName)) {
      matchedIds.add(a.agentId);
    }
  }
  for (const h of roleHints) {
    if (h.match.test(utteranceLower)) {
      for (const id of h.ids) matchedIds.add(id);
    }
  }
  return matchedIds;
}

function pickCandidateFromUtterance(
  lower: string,
  candidates: RouteCandidateProposal[] | undefined
): RouteCandidateProposal | undefined {
  if (!candidates || candidates.length === 0) return undefined;
  if (/\b(option\s*2|second|2nd|#2)\b/.test(lower) && candidates[1]) {
    return candidates[1];
  }
  if (/\b(option\s*1|first|1st|#1)\b/.test(lower)) {
    return candidates[0];
  }
  for (const cand of candidates) {
    const tokens = [
      cand.destinationIata.toLowerCase(),
      cand.routeCode.toLowerCase(),
      cand.destCity.toLowerCase().split(' ')[0],
      ...cand.keywords.slice(0, 3),
    ];
    if (tokens.some((t) => t && t.length >= 3 && lower.includes(t))) {
      return cand;
    }
  }
  return undefined;
}

function detectTopic(
  lower: string,
  ctx: BoardroomContextState
): 'NEW_ROUTE' | 'ACQUIRE_FLEET' | 'SELL_OR_LEASE_OUT' | 'FUNDING_LOAN' | 'HIRE_CREW' | 'PRICING' | 'OPERATIONS' | 'GENERAL' {
  if (/\b(sell.*(plane|aircraft|jet|lease)|lease\s*out|sublease|retire.*(plane|aircraft))\b/.test(lower)) {
    return 'SELL_OR_LEASE_OUT';
  }
  if (/\b(route|corridor|destination|city|country|fly to|expand to|open.*market|new sector|international|domestic|gulf|europe|asia|doha|bangkok|maldives|bali|nairobi|tokyo|paris)\b/.test(lower)) {
    return 'NEW_ROUTE';
  }
  if (/\b(plane|aircraft|fleet|lease|buy|a320|a321|a350|b787|787|widebody|narrowbody|showroom)\b/.test(lower)) {
    return 'ACQUIRE_FLEET';
  }
  if (/\b(loan|seed|equity|capital|fund|funding|cash|invest|bank|debt|raise|rupee|crore|0 rs|zero)\b/.test(lower)) {
    return 'FUNDING_LOAN';
  }
  if (/\b(hire|crew|pilot|captain|cabin|engineer|lame|staff|hr|salary|simulator|training|roster)\b/.test(lower)) {
    return 'HIRE_CREW';
  }
  if (/\b(price|pricing|fare|ticket|competitor|indigo|emirates|discount|yield|load factor|promo)\b/.test(lower)) {
    return 'PRICING';
  }
  if (/\b(delay|schedule|slot|hub|turnaround|fuel|weather|dgca|safety|maint|check|operation|status)\b/.test(lower)) {
    return 'OPERATIONS';
  }
  // Follow-up utterances inherit recent boardroom topic when short or contextual
  if (ctx.lastTopic && /\b(it|this|that|option|more|detail|why|how|risk|alternative|compare|both|number|cost|profit)\b/.test(lower)) {
    return ctx.lastTopic;
  }
  return 'GENERAL';
}

export async function generateBoardroomTurnOutcome(params: {
  mdUtterance: string;
  attendees: Array<{ agentId: string; name: string; roleTitle: string; department: string }>;
  contextState?: BoardroomContextState;
  simState: {
    simDate?: Date;
    cashBalanceINR?: number;
    staffCount?: number;
  } | null;
  fleet: Array<{ modelCode: string; status: string }>;
  routes: Array<{ routeCode: string; isActive: boolean; demandProfile?: { avgMarketFareINR?: number } }>;
  flights: Array<{ status: string }>;
  airports: Array<{ iata: string; lat: number; lon: number }>;
  tryLlmRefine?: (prompt: string) => Promise<string | null>;
}): Promise<BoardroomTurnOutcome> {
  const { mdUtterance, attendees, simState, fleet, routes, flights, airports, tryLlmRefine } = params;
  const ctx: BoardroomContextState = { ...(params.contextState ?? {}) };
  const lower = mdUtterance.toLowerCase().trim();

  const cashINR = simState?.cashBalanceINR ?? 0;
  const cashCrNum = cashINR / 1e7;
  const cashCr = cashCrNum.toFixed(1);
  const fleetCount = fleet.length;
  const activeAircraft = fleet.filter((a) => a.status === 'ACTIVE' || a.status === 'IN_FLIGHT').length;
  const staffCount = simState?.staffCount ?? 0;
  const delayedCount = flights.filter((f) => f.status === 'DELAYED').length;
  const activeRouteCount = routes.filter((r) => r.isActive).length;
  const existingRouteCodes = new Set(routes.map((r) => r.routeCode));
  const simDate = simState?.simDate ? new Date(simState.simDate) : new Date();

  const airportCoords = new Map<string, { lat: number; lon: number }>();
  for (const a of airports) {
    airportCoords.set(a.iata, { lat: a.lat, lon: a.lon });
  }

  // 1. Check if MD is confirming / proceeding with an active proposal
  const isConfirmVerb =
    /\b(confirm|proceed|approve|approved|go ahead|work on that|work on it|execute|lock it|finalize|do it|greenlight|green light|start working|take it forward)\b/.test(lower) ||
    (/^(yes|ok|okay|sure|fine|agreed|done)\b/.test(lower) && Boolean(ctx.pendingProposal));
  const pickedCandidate = pickCandidateFromUtterance(lower, ctx.candidatesDiscussed);

  // Guard: do NOT misinterpret "do you confirm?" questions as an order
  const isQuestionAboutConfirm = /\?$/.test(lower) && !/\b(proceed|work on|approve|lock it|execute)\b/.test(lower);

  if (!isQuestionAboutConfirm && (isConfirmVerb || (pickedCandidate && /\b(pick|choose|select|prefer|take|want|option)\b/.test(lower))) && (ctx.pendingProposal || pickedCandidate)) {
    const proposalToExecute = pickedCandidate
      ? {
          type: 'NEW_ROUTE' as const,
          summary: `Launch & prepare ${pickedCandidate.routeCode} (${pickedCandidate.destCity}) with ${pickedCandidate.recommendedModel}`,
          payload: pickedCandidate as unknown as Record<string, unknown>,
        }
      : ctx.pendingProposal!;

    const resultSummary = await executeConfirmedBoardroomProposal({
      proposal: proposalToExecute,
      attendeeIds: attendees.map((a) => a.agentId),
      simDate,
      mdNote: mdUtterance,
      hasPlanes: fleetCount > 0,
    });

    const replies: GeneratedAgentReply[] = [];
    const targetName =
      pickedCandidate?.routeCode ??
      String((proposalToExecute.payload as Record<string, unknown>)?.routeCode ??
        (proposalToExecute.payload as Record<string, unknown>)?.modelCode ??
        proposalToExecute.summary);

    for (const agent of attendees) {
      let text = '';
      if (agent.agentId === 'csuite-cco' || agent.agentId === 'agent-route' || agent.agentId === 'agent-pricing') {
        text = `Confirmed, MD. ${resultSummary} My commercial team has locked the market dossier for ${targetName} and queued competitor fare alerts.`;
      } else if (agent.agentId === 'csuite-cfo' || agent.agentId === 'agent-cashflow' || agent.agentId === 'agent-bank') {
        text =
          fleetCount === 0 || cashCrNum < 50
            ? `Acknowledged — ${targetName} workplan is registered on our ledger. Note that with ₹${cashCr} Cr cash and ${fleetCount} planes today, our finance desk has flagged capital & lease pre-requisites in your Decision Inbox before ticket sales open.`
            : `Understood, MD. Finance has opened a cost-center budget line for ${targetName} and ring-fenced cash reserves at ₹${cashCr} Cr.`;
      } else if (agent.agentId === 'csuite-coo' || agent.agentId === 'agent-occ' || agent.agentId === 'agent-slot') {
        text = `Operations is already mapping airport slots, turnaround timers, and ground handling RFPs for ${targetName}. Ready for dispatch once aircraft and crew are assigned.`;
      } else if (agent.agentId === 'csuite-cso' || agent.agentId === 'agent-maint' || agent.agentId === 'agent-legal') {
        text = `Safety & Regulatory Compliance logged: ${targetName} added to DGCA route-readiness checklist, including ETOPS/fuel reserve verification and bilateral rights sign-off.`;
      } else if (agent.agentId === 'csuite-chro' || agent.agentId === 'agent-roster' || agent.agentId === 'agent-crew-pay') {
        text = `Crew & HR has initiated type-rating headcount planning for ${targetName} (${staffCount} current personnel on payroll). Check Crew & HR to onboard rated Captains & Cabin Crew.`;
      } else {
        text = `${agent.department} team has picked up your confirmed directive on ${targetName} and logged execution progress.`;
      }
      replies.push({
        agentId: agent.agentId,
        agentName: agent.name,
        roleTitle: agent.roleTitle,
        department: agent.department,
        text,
      });
    }

    return {
      replies,
      updatedContext: {
        lastTopic: ctx.lastTopic,
        lastExecutedAction: resultSummary,
        pendingProposal: undefined,
        candidatesDiscussed: undefined,
      },
      executedActionSummary: resultSummary,
      screenConfirmationRepeat: `Confirmed & Executed: ${resultSummary} Agents are now working on it — check Routes, Audit Ledger & MD Inbox.`,
      newProposedAction: {
        description: resultSummary,
        ownerAgent: attendees[0]?.name ?? 'Executive Team',
        requiresMdInboxClick: false,
        confirmedByMd: true,
      },
    };
  }

  // 2. Detect business topic and addressed officers
  const topic = detectTopic(lower, ctx);
  const addressed = findAddressedAgents(lower, attendees);
  const orderedAttendees = [
    ...attendees.filter((a) => addressed.has(a.agentId)),
    ...attendees.filter((a) => !addressed.has(a.agentId)),
  ];

  let nextPending = ctx.pendingProposal;
  let nextCandidates = ctx.candidatesDiscussed;
  let screenConfirmationRepeat = '';
  const replies: GeneratedAgentReply[] = [];

  if (topic === 'NEW_ROUTE') {
    const alreadyCodes = new Set(existingRouteCodes);
    // If MD asks for "other options" / "different route", exclude previously discussed candidates
    if (/\b(other|another|different|more|else|alternative|next)\b/.test(lower) && ctx.candidatesDiscussed) {
      for (const c of ctx.candidatesDiscussed) alreadyCodes.add(c.routeCode);
    }

    const candidates = buildRouteCandidates({
      utterance: mdUtterance,
      existingRouteCodes: alreadyCodes,
      airportCoords,
      fleetModels: fleet.map((f) => f.modelCode),
    });

    const c1 = candidates[0];
    const c2 = candidates[1];
    nextCandidates = candidates;
    if (c1) {
      nextPending = {
        type: 'NEW_ROUTE',
        summary: `Open ${c1.routeCode} (${c1.destCity}) with ${c1.recommendedModel} at ₹${c1.ecoFareINR.toLocaleString('en-IN')} Economy`,
        payload: c1 as unknown as Record<string, unknown>,
      };
      screenConfirmationRepeat = `Proposal ready: Option 1 is ${c1.routeCode} (${c1.destCity})${c2 ? ` and Option 2 is ${c2.routeCode} (${c2.destCity})` : ''}. Say "confirm Option 1"${c2 ? `, "confirm Option 2",` : ''} or "proceed to work on that" to register it in Routes & Inbox.`;
    }

    for (const agent of orderedAttendees) {
      let text = '';
      let disagreesWith: string | undefined;

      if (agent.agentId === 'csuite-cco' || agent.agentId === 'agent-route') {
        if (c1 && c2) {
          text = `MD, analyzing demand and competitor pricing for "${mdUtterance}", here are my top two pitches: Option 1 is ${c1.routeCode} (${c1.destCity}, ${c1.distanceKm} km, ${c1.blockHours}h, ${c1.dailyPaxMarket} daily pax) on ${c1.recommendedModel} — undercutting ${c1.competitorAirline} (${c1.competitorFlightNo} at ₹${c1.competitorFareINR.toLocaleString('en-IN')}) with ₹${c1.ecoFareINR.toLocaleString('en-IN')} Economy (est. +₹${(c1.monthlyNetEstINR / 1e7).toFixed(2)} Cr/mo). Option 2 is ${c2.routeCode} (${c2.destCity}, ${c2.dailyPaxMarket} daily pax, Eco ₹${c2.ecoFareINR.toLocaleString('en-IN')}). Which should we lock?`;
        } else if (c1) {
          text = `I recommend ${c1.routeCode} (${c1.destCity}, ${c1.distanceKm} km) using ${c1.recommendedModel} at ₹${c1.ecoFareINR.toLocaleString('en-IN')} Economy against ${c1.competitorAirline}.`;
        }
      } else if (agent.agentId === 'csuite-cfo' || agent.agentId === 'agent-cashflow') {
        disagreesWith = attendees.some((a) => a.agentId === 'csuite-cco') ? 'Rohan Malhotra (CCO)' : undefined;
        if (fleetCount === 0 || cashCrNum < 80) {
          text = `Hold on, Rohan — let's check our Day-0 balance sheet first: Bharat Airlines currently holds ₹${cashCr} Cr cash and ${fleetCount} aircraft. I support designing ${c1?.routeCode ?? 'the corridor'} now so Network Planning locks the business case, but I oppose selling tickets or burning marketing cash until we inject seed equity and lease a ${c1?.recommendedModel ?? 'A320neo'}. Downside stress case is -₹${((Math.abs(c1?.worstMonthlyEstINR ?? 8000000)) / 1e7).toFixed(2)} Cr/mo if load stays below 65%.`;
        } else {
          text = `I caution against launching both sectors simultaneously. With ₹${cashCr} Cr cash and ${fleetCount} jets, ${c1?.routeCode ?? 'Option 1'} fits a single-frequency ramp better because its worst-case monthly burn (-₹${((Math.abs(c1?.worstMonthlyEstINR ?? 8000000)) / 1e7).toFixed(2)} Cr) stays safely inside our liquidity buffer.`;
        }
      } else if (agent.agentId === 'csuite-coo' || agent.agentId === 'agent-occ' || agent.agentId === 'agent-slot') {
        text = `Operationally, ${c1?.routeCode ?? 'Option 1'} runs cleanly inside our NIGHT_INTL_BANK wave (${c1?.blockHours ?? '4.5'}h block, 65-min hub turn). ${c2 ? `By contrast, ${c2.routeCode} pushes slot congestion at ${c2.originIata} unless we lock midnight departures.` : ''}`;
      } else if (agent.agentId === 'csuite-cso' || agent.agentId === 'agent-maint') {
        text = `Before ${c1?.routeCode ?? 'this route'} goes live, DGCA requires bilateral traffic rights verification, alternate divert airfield clearance, and ETOPS check on ${c1?.recommendedModel ?? 'the assigned tail'}.`;
      } else if (agent.agentId === 'csuite-chro' || agent.agentId === 'agent-roster') {
        text = `Crew alert: we have ${staffCount} staff on payroll right now. Even if we confirm ${c1?.routeCode ?? 'Option 1'} today, onboarding ${c1?.recommendedModel ?? 'type-rated'} Captains takes 45–60 days unless we hire experienced rated crew.`;
      } else if (agent.agentId === 'agent-pricing') {
        text = c1
          ? `Pricing desk view: ${c1.competitorAirline} charges ₹${c1.competitorFareINR.toLocaleString('en-IN')} on ${c1.competitorFlightNo}. Launching ${c1.routeCode} at ₹${c1.ecoFareINR.toLocaleString('en-IN')} Eco / ₹${c1.bizFareINR.toLocaleString('en-IN')} Biz gives us a ~${Math.round(((c1.competitorFareINR - c1.ecoFareINR) / c1.competitorFareINR) * 100)}% launch edge without triggering a race-to-the-bottom fare war.`
          : `Pricing team recommends targeting 15–20% below legacy carrier benchmark fares on launch week.`;
      } else if (agent.agentId === 'agent-bank') {
        disagreesWith = attendees.some((a) => a.agentId === 'csuite-cco') ? 'Rohan Malhotra (CCO)' : undefined;
        text = `Credit Committee note: a route pitch alone is non-bankable collateral. Show us an operating aircraft lease + 90 days working capital before expecting debt financing for expansion.`;
      } else {
        text = `${agent.department} confirms readiness to analyze ${c1?.routeCode ?? 'this route option'} (${c1?.destCity ?? 'target corridor'}) and queue tasks once MD confirms.`;
      }

      if (text) {
        replies.push({ agentId: agent.agentId, agentName: agent.name, roleTitle: agent.roleTitle, department: agent.department, text, disagreesWith });
      }
    }
  } else if (topic === 'SELL_OR_LEASE_OUT') {
    const activePlane = fleet.find((f) => f.status === 'ACTIVE') ?? fleet[0];
    const isSell = /\bsell\b/.test(lower) && !/\blease\s*out\b/.test(lower);
    const estProceedsINR = activePlane ? (isSell ? 950000000 : 115000000) : 0;
    if (activePlane) {
      nextPending = {
        type: 'FLEET_SELL_OR_LEASE_OUT',
        summary: `${isSell ? 'Sell' : 'Lease out'} ${activePlane.modelCode} for ~₹${(estProceedsINR / 1e7).toFixed(1)} Cr cash inflow`,
        payload: { disposition: isSell ? 'SELL' : 'LEASE_OUT', estProceedsINR },
      };
      screenConfirmationRepeat = `Fleet disposition queued: ${isSell ? 'Sell' : 'Lease out'} ${activePlane.modelCode} (+₹${(estProceedsINR / 1e7).toFixed(1)} Cr). Say "confirm and proceed" to send to Inbox.`;
    }
    for (const agent of orderedAttendees) {
      let text = '';
      if (fleet.length === 0) {
        text = `${agent.name}: We currently have 0 aircraft on our register to sell or lease out. Lease an aircraft first.`;
      } else if (agent.agentId === 'csuite-cfo' || agent.agentId === 'agent-cashflow') {
        text = `Leasing out or selling an underutilized ${activePlane?.modelCode} immediately boosts cash (₹${cashCr} Cr + ₹${(estProceedsINR / 1e7).toFixed(1)} Cr) and cuts fixed monthly burn.`;
      } else {
        text = `${agent.department}: Reviewed ${isSell ? 'sale' : 'dry lease-out'} of ${activePlane?.modelCode}; confirm to queue the Inbox execution card so treasury updates immediately upon approval.`;
      }
      replies.push({ agentId: agent.agentId, agentName: agent.name, roleTitle: agent.roleTitle, department: agent.department, text });
    }
  } else if (topic === 'ACQUIRE_FLEET') {
    const wantsWidebody = /\b(787|b787|350|a350|widebody|long haul|europe|tokyo|london|paris)\b/.test(lower);
    const wantsBuy = /\b(buy|purchase|own|capex)\b/.test(lower);
    const modelCode = wantsWidebody ? (/350/.test(lower) ? 'A350-900' : 'B787-9') : (/321|xlr/.test(lower) ? 'A321XLR' : 'A320neo');
    const spec = AIRCRAFT_CATALOG[modelCode];
    const totalSeats =
      spec.defaultLayout.economy.seats + spec.defaultLayout.premiumEconomy.seats + spec.defaultLayout.business.seats;
    const acqMode = wantsBuy && cashCrNum >= spec.listPriceINR / 1e7 ? 'OWNED' : 'LEASED';
    const leaseCr = (spec.monthlyLeaseINR / 1e7).toFixed(2);
    const buyCr = (spec.listPriceINR / 1e7).toFixed(0);

    nextPending = {
      type: 'ACQUIRE_FLEET',
      summary: `${acqMode === 'OWNED' ? 'Buy' : 'Dry Lease'} 1x ${modelCode} (${totalSeats} seats, range ${spec.maxRangeKm} km)`,
      payload: {
        modelCode,
        acquisitionMode: acqMode,
        estCostINR: acqMode === 'OWNED' ? spec.listPriceINR : spec.monthlyLeaseINR * 3,
      },
    };
    screenConfirmationRepeat = `Fleet proposal queued: ${modelCode} via ${acqMode}. Say "confirm and proceed" to create the Fleet Showroom workplan.`;

    for (const agent of orderedAttendees) {
      let text = '';
      let disagreesWith: string | undefined;
      if (agent.agentId === 'csuite-cfo' || agent.agentId === 'agent-cashflow') {
        disagreesWith = wantsBuy ? 'Rohan Malhotra (CCO)' : undefined;
        text = `For ${modelCode}, outright purchase locks ₹${buyCr} Cr CapEx immediately, whereas a GIFT City Operating Lease costs ₹${leaseCr} Cr/month plus 3-month deposit. With ₹${cashCr} Cr cash today, ${acqMode === 'LEASED' ? 'dry-leasing preserves 90%+ of our runway and beats buying hands down.' : 'our balance sheet can absorb a direct purchase, though leasing still gives higher ROE.'}`;
      } else if (agent.agentId === 'csuite-cco' || agent.agentId === 'agent-route') {
        text = `${modelCode} (${totalSeats} seats, ${spec.maxRangeKm} km range) unlocks ${wantsWidebody ? 'Europe & East Asia long-haul yields' : 'high-frequency Metro & Gulf corridors'} right away. We should commit a delivery slot before lessors hike lease rates.`;
      } else if (agent.agentId === 'csuite-cso' || agent.agentId === 'agent-maint') {
        text = `Technical inspection reminder: a factory-new or <3yr ${modelCode} keeps A-Check/C-Check surprises near zero and cuts APU fuel burn by ~14% vs older hulls.`;
      } else if (agent.agentId === 'agent-bank') {
        disagreesWith = 'Rohan Malhotra (CCO)';
        text = `At ₹${cashCr} Cr cash and ${fleetCount} current aircraft, our credit desk requires either promoter equity backing or a confirmed lease letter of intent before approving asset debt.`;
      } else {
        text = `${agent.department}: reviewed ${modelCode} specs (${spec.cruiseSpeedKmh} km/h cruise, ${spec.baseFuelBurnLitersPerHr} L/hr) against your request.`;
      }
      replies.push({ agentId: agent.agentId, agentName: agent.name, roleTitle: agent.roleTitle, department: agent.department, text, disagreesWith });
    }
  } else if (topic === 'FUNDING_LOAN') {
    const raiseAmountCr = cashCrNum < 10 ? 250 : 150;
    nextPending = {
      type: 'SEED_CAPITAL',
      summary: `Capitalize Bharat Airlines with ₹${raiseAmountCr} Cr Promoter Seed Equity before approaching lenders`,
      payload: { amountRaisedINR: raiseAmountCr * 1e7, dilutionPct: 12 },
    };
    screenConfirmationRepeat = `Capital proposal queued: Raise ₹${raiseAmountCr} Cr Seed Equity. Say "confirm and proceed" to prepare the Finance & Inbox directive.`;

    for (const agent of orderedAttendees) {
      let text = '';
      let disagreesWith: string | undefined;
      if (agent.agentId === 'csuite-cfo' || agent.agentId === 'agent-cashflow') {
        text = `With ₹${cashCr} Cr cash and ${fleetCount} aircraft right now, raising bank debt first will get rejected or priced at punitive 16%+ interest. My firm recommendation: inject ₹${raiseAmountCr} Cr Promoter Seed Equity first so we fund aircraft lease deposits and 45-day crew onboarding cleanly, then layer low-rate debt once flights generate EBITDA.`;
      } else if (agent.agentId === 'agent-bank') {
        disagreesWith = attendees.some((a) => a.agentId === 'csuite-cco') ? 'Rohan Malhotra (CCO)' : undefined;
        text = `As the Independent AI Bank credit officer, I concur with Finance: under RBI prudence norms we cannot sanction an unsecured corporate loan at ₹${cashCr} Cr cash and ${fleetCount} aircraft. Establish ≥₹150 Cr equity base and positive DSCR projections, and we will re-score immediately.`;
      } else if (agent.agentId === 'csuite-cco' || agent.agentId === 'agent-route') {
        disagreesWith = 'AI Independent Bank';
        text = `While I understand bank caution, waiting months on phased capital lets Gulf carriers lock prime Delhi/Mumbai slots. Once equity lands, we should immediately put 2 leased jets to work so revenue starts compounding.`;
      } else {
        text = `${agent.department} supports prioritizing liquidity runway before fixed monthly obligations kick in.`;
      }
      replies.push({ agentId: agent.agentId, agentName: agent.name, roleTitle: agent.roleTitle, department: agent.department, text, disagreesWith });
    }
  } else if (topic === 'HIRE_CREW') {
    nextPending = {
      type: 'HIRE_CREW',
      summary: `Recruit initial A320neo Captains, First Officers, Cabin Crew & LAME team using Rented Simulator training`,
      payload: { aircraftType: 'A320neo', estCostINR: 38000000 },
    };
    screenConfirmationRepeat = `Crew proposal queued: Hire type-rated A320neo cohort. Say "confirm and proceed" to send this HR directive to Inbox.`;

    for (const agent of orderedAttendees) {
      let text = '';
      let disagreesWith: string | undefined;
      if (agent.agentId === 'csuite-chro' || agent.agentId === 'agent-roster' || agent.agentId === 'agent-crew-pay') {
        text = `We have ${staffCount} staff today. Type-rating a new Captain takes 45–60 days under DGCA rules. We should use a Rented Level-D Simulator (OpEx) first rather than buying a ₹110 Cr simulator, and hire 4 Captains + 4 FOs + 16 Cabin Crew per narrowbody aircraft.`;
      } else if (agent.agentId === 'csuite-cfo' || agent.agentId === 'agent-cashflow') {
        disagreesWith = 'HR & Crew Planning';
        text = `Agreed on renting simulators, NOT buying — buying a simulator at ${fleetCount} aircraft destroys cash flow. Phase payroll intake to match aircraft delivery dates so idle crew salaries don't bleed our ₹${cashCr} Cr reserve.`;
      } else if (agent.agentId === 'csuite-cso') {
        text = `DGCA FDTL check: every crew member must maintain mandatory 12-hour rest windows. Zero compromise on licensed LAME engineers before dispatch.`;
      } else {
        text = `${agent.department} notes crew onboarding must align directly with first-aircraft Induction Date.`;
      }
      replies.push({ agentId: agent.agentId, agentName: agent.name, roleTitle: agent.roleTitle, department: agent.department, text, disagreesWith });
    }
  } else {
    // PRICING, OPERATIONS, or GENERAL dynamic business Q&A — directly addresses MD's prompt with live KPIs!
    const topRoute = routes[0];
    for (const agent of orderedAttendees) {
      let text = '';
      let disagreesWith: string | undefined;
      if (agent.agentId === 'csuite-cco' || agent.agentId === 'agent-route' || agent.agentId === 'agent-pricing') {
        text =
          activeRouteCount === 0
            ? `Regarding "${mdUtterance}": because Bharat Airlines is at Day-0 (${activeRouteCount} active routes, ${fleetCount} planes), our priority commercial move is picking our launch corridor (Delhi/Mumbai/Ahmedabad to Doha, Bangkok, or Maldives) and benchmarking 15% below legacy fares. Ask me "suggest a new route" and I will pitch two full route business cases.`
            : `Commercial answer on "${mdUtterance}": across ${activeRouteCount} active routes (like ${topRoute?.routeCode ?? 'DEL-DXB'} avg ₹${(topRoute?.demandProfile?.avgMarketFareINR ?? 24000).toLocaleString('en-IN')}), aggressive dynamic pricing protects early booking share even if margin dips slightly.`;
      } else if (agent.agentId === 'csuite-cfo' || agent.agentId === 'agent-cashflow') {
        disagreesWith = attendees.some((a) => a.agentId === 'csuite-cco') ? 'Rohan Malhotra (CCO)' : undefined;
        text = `Finance view on "${mdUtterance}": right now cash stands at ₹${cashCr} Cr across ${fleetCount} aircraft and ${staffCount} staff. Every decision—pricing, fuel hedging, or route opening—must prove positive contribution margin above ATF burn and monthly lease commitments.`;
      } else if (agent.agentId === 'csuite-coo' || agent.agentId === 'agent-occ') {
        text = `Operations status on "${mdUtterance}": ${activeAircraft} dispatch-ready aircraft, ${delayedCount} delayed legs today. Ground turnaround discipline and slot timing at hub airports remain our core reliability lever.`;
      } else if (agent.agentId === 'csuite-cso' || agent.agentId === 'agent-maint') {
        text = `Safety & Compliance stance on "${mdUtterance}": DGCA CAR airworthiness, zero-MEL dispatch waivers for critical systems, and full crew rest remain non-negotiable.`;
      } else if (agent.agentId === 'agent-bank') {
        text = `Bank Credit perspective on "${mdUtterance}": maintain DSCR > 1.25x and avoid over-leveraging before proven load factor stability.`;
      } else {
        text = `${agent.name} (${agent.department}): evaluated "${mdUtterance}" against live metrics (₹${cashCr} Cr cash, ${fleetCount} planes, ${activeRouteCount} active routes). Ask specifically for numbers, a route pitch, or fleet advice and we'll debate options.`;
      }
      replies.push({ agentId: agent.agentId, agentName: agent.name, roleTitle: agent.roleTitle, department: agent.department, text, disagreesWith });
    }
  }

  // Optional local Ollama enrichment ONLY for non-confirmation free-form reasoning (preserves Option numbers if route proposal)
  if (tryLlmRefine && topic !== 'NEW_ROUTE') {
    for (let i = 0; i < Math.min(2, replies.length); i += 1) {
      const r = replies[i];
      const llm = await tryLlmRefine(
        `You are ${r.agentName} (${r.roleTitle}) in a live executive boardroom at Bharat Airlines. Live airline state: ₹${cashCr} Cr cash, ${fleetCount} aircraft, ${staffCount} staff, ${activeRouteCount} active routes. The Managing Director just asked: "${mdUtterance}". Reply directly in 2 crisp analytical sentences (with your stance/disagreement if any: ${r.text})`
      );
      if (llm && llm.length > 25) {
        r.text = llm;
      }
    }
  }

  return {
    replies,
    updatedContext: {
      lastTopic: topic,
      pendingProposal: nextPending,
      candidatesDiscussed: nextCandidates,
      lastExecutedAction: ctx.lastExecutedAction,
    },
    executedActionSummary: '',
    screenConfirmationRepeat,
  };
}
