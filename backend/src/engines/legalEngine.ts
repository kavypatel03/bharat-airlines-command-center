import { LegalCheckLog } from '../models/LegalAndAgent.js';
import { sseBus } from '../utils/sseBus.js';

export const LEGAL_DISCLAIMER =
  'Planning & Research Simulator Notice: Compliance checks model Indian Consumer Protection Act 2019, DGCA CARs, DPDP Act 2023, and EU261/UK261 rules for simulation research only. This does not replace qualified aviation legal counsel, and regulations evolve.';

export interface ComplianceCheckRequest {
  entityType: 'OFFER' | 'FARE' | 'CONTRACT' | 'ROSTER' | 'DISCOUNT' | 'PARTNER_MESSAGE' | 'ADVERTISING';
  entitySummary: string;
  jurisdictions?: string[];
  data: {
    basePriceINR?: number;
    taxesAndFeesINR?: number;
    shownFinalPriceINR?: number;
    fakeCrossedOutPriceINR?: number;
    realCompetitorOrWebsitePriceINR?: number;
    shownComparisonPriceINR?: number;
    hiddenFeesINR?: number;
    cancellationFeeDisclosed?: boolean;
    customerConsentGiven?: boolean;
    childDiscountLoadFactorPct?: number;
    isPeakSoldOutFlight?: boolean;
    crewDutyHours?: number;
    crewMinRestHours?: number;
    aircraftHasOpenNoGoDefect?: boolean;
    aircraftCheckExpired?: boolean;
    commissionPct?: number;
    delayHours?: number;
    routeDestinationCountry?: string;
    compensationOfferedINR?: number;
  };
}

export async function runLegalComplianceGatekeeper(req: ComplianceCheckRequest) {
  const rulesChecked: Array<{ ruleId: string; law: string; passed: boolean; explanation: string }> = [];
  const blockedReasons: string[] = [];
  const d = req.data;

  // 1. Honest Advertising & Drip Pricing Check (Indian Consumer Protection Act 2019 + CCPA Dark Patterns Guidelines)
  if (d.fakeCrossedOutPriceINR && d.realCompetitorOrWebsitePriceINR && d.fakeCrossedOutPriceINR > d.realCompetitorOrWebsitePriceINR * 1.02) {
    const msg = `Blocked fake crossed-out reference price (₹${d.fakeCrossedOutPriceINR}) exceeding real market price (₹${d.realCompetitorOrWebsitePriceINR}).`;
    rulesChecked.push({ ruleId: 'CPA-2019-DARK-01', law: 'Indian Consumer Protection Act 2019 (Dark Patterns)', passed: false, explanation: msg });
    blockedReasons.push(msg);
  } else {
    rulesChecked.push({
      ruleId: 'CPA-2019-DARK-01',
      law: 'Indian Consumer Protection Act 2019',
      passed: true,
      explanation: 'No inflated strike-through or fake comparison prices detected.',
    });
  }

  if (d.shownComparisonPriceINR && d.realCompetitorOrWebsitePriceINR && d.shownComparisonPriceINR !== d.realCompetitorOrWebsitePriceINR) {
    const msg = `Hotel comparison must display exact real website price (₹${d.realCompetitorOrWebsitePriceINR}), not ₹${d.shownComparisonPriceINR}.`;
    rulesChecked.push({ ruleId: 'CPA-2019-HOTEL-02', law: 'Indian Consumer Protection Act 2019', passed: false, explanation: msg });
    blockedReasons.push(msg);
  }

  if ((d.hiddenFeesINR ?? 0) > 0 || (d.shownFinalPriceINR !== undefined && d.basePriceINR !== undefined && d.taxesAndFeesINR !== undefined && d.shownFinalPriceINR < d.basePriceINR + d.taxesAndFeesINR - 1)) {
    const msg = 'Final price displayed upfront must include all mandatory taxes, UDF/PSF, and GST (zero drip pricing).';
    rulesChecked.push({ ruleId: 'DGCA-TARIFF-01', law: 'DGCA Tariff Transparency Rule', passed: false, explanation: msg });
    blockedReasons.push(msg);
  } else {
    rulesChecked.push({
      ruleId: 'DGCA-TARIFF-01',
      law: 'DGCA Tariff Transparency Rule',
      passed: true,
      explanation: 'All taxes, airport charges, and GST disclosed upfront in final price.',
    });
  }

  // 2. Partner Consent & DPDP Act 2023
  if (req.entityType === 'PARTNER_MESSAGE' || req.entityType === 'OFFER') {
    if (d.customerConsentGiven === false) {
      const msg = 'Blocked partner/promotional outreach: explicit opt-in consent missing under DPDP Act 2023.';
      rulesChecked.push({ ruleId: 'DPDP-2023-CONSENT', law: 'Digital Personal Data Protection Act 2023', passed: false, explanation: msg });
      blockedReasons.push(msg);
    } else {
      rulesChecked.push({
        ruleId: 'DPDP-2023-CONSENT',
        law: 'Digital Personal Data Protection Act 2023',
        passed: true,
        explanation: 'Explicit opt-in consent verified before offer transmission.',
      });
    }
    if (d.cancellationFeeDisclosed === false) {
      const msg = 'Partner offer must disclose exact cancellation fee alongside total cost.';
      rulesChecked.push({ ruleId: 'CPA-CANCEL-03', law: 'Consumer Cancellation Disclosure', passed: false, explanation: msg });
      blockedReasons.push(msg);
    }
  }

  // 3. Seasonal Child Discount Validation against Load Factor
  if (d.childDiscountLoadFactorPct !== undefined && d.childDiscountLoadFactorPct > 86) {
    const msg = `Blocked seasonal child discount launch: current route load factor (${d.childDiscountLoadFactorPct}%) exceeds 86% threshold (marginal seat revenue dilution).`;
    rulesChecked.push({ ruleId: 'REV-LEGAL-CHILD-01', law: 'Bharat Revenue & Honest Offer Policy', passed: false, explanation: msg });
    blockedReasons.push(msg);
  }

  // 4. DGCA Safety & Crew FDTL Rules (Safety always beats profit)
  if (d.aircraftHasOpenNoGoDefect || d.aircraftCheckExpired) {
    const msg = 'SAFETY BLOCK: DGCA CAR-145 prohibits dispatching aircraft with open NO-GO defect or expired check.';
    rulesChecked.push({ ruleId: 'DGCA-CAR-145', law: 'DGCA Airworthiness CAR-145', passed: false, explanation: msg });
    blockedReasons.push(msg);
  }
  if (d.crewDutyHours !== undefined && d.crewDutyHours > 13) {
    const msg = `SAFETY BLOCK: Crew Flight Duty Period (${d.crewDutyHours}h) exceeds DGCA FDTL 13h limit.`;
    rulesChecked.push({ ruleId: 'DGCA-FDTL-01', law: 'DGCA FDTL Civil Aviation Requirements', passed: false, explanation: msg });
    blockedReasons.push(msg);
  }
  if (d.crewMinRestHours !== undefined && d.crewMinRestHours < 12) {
    const msg = `SAFETY BLOCK: Crew rest (${d.crewMinRestHours}h) violates mandatory 12h minimum rest period.`;
    rulesChecked.push({ ruleId: 'DGCA-FDTL-02', law: 'DGCA FDTL Civil Aviation Requirements', passed: false, explanation: msg });
    blockedReasons.push(msg);
  }

  // 5. Delay / Cancellation Compensation Check (DGCA vs EU261/UK261)
  if (d.delayHours !== undefined && d.delayHours >= 3) {
    const isEuOrUk = ['GB', 'UK', 'DE', 'FR', 'NL', 'EU'].includes((d.routeDestinationCountry ?? '').toUpperCase());
    const minRequiredINR = isEuOrUk ? 36000 : d.delayHours >= 6 ? 10000 : 2500;
    if ((d.compensationOfferedINR ?? 0) < minRequiredINR) {
      const msg = `${isEuOrUk ? 'EU261/UK261' : 'DGCA CAR Section 3 Series M Part IV'} requires at least ₹${minRequiredINR} compensation/care value for ${d.delayHours}h disruption.`;
      rulesChecked.push({
        ruleId: isEuOrUk ? 'EU261-UK261-COMP' : 'DGCA-PAX-COMP',
        law: isEuOrUk ? 'EU261 / UK261 Passenger Rights' : 'DGCA Passenger Charter',
        passed: false,
        explanation: msg,
      });
      blockedReasons.push(msg);
    } else {
      rulesChecked.push({
        ruleId: isEuOrUk ? 'EU261-UK261-COMP' : 'DGCA-PAX-COMP',
        law: isEuOrUk ? 'EU261 / UK261 Passenger Rights' : 'DGCA Passenger Charter',
        passed: true,
        explanation: 'Disruption care and compensation meets statutory minimum.',
      });
    }
  }

  const passed = blockedReasons.length === 0;
  const log = await LegalCheckLog.create({
    checkCode: `LEG-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
    entityType: req.entityType,
    entitySummary: req.entitySummary,
    jurisdictions: req.jurisdictions ?? ['IN_DGCA', 'IN_CPA_2019', 'IN_DPDP_2023', 'EU261', 'UK261'],
    passed,
    blockedReasons,
    rulesChecked,
    checkedAt: new Date(),
  });

  if (!passed) {
    sseBus.emit('legal.blocked', {
      checkCode: log.checkCode,
      entityType: req.entityType,
      entitySummary: req.entitySummary,
      blockedReasons,
    });
  }

  return {
    passed,
    checkCode: log.checkCode,
    blockedReasons,
    rulesChecked,
    disclaimer: LEGAL_DISCLAIMER,
  };
}

export const LEGAL_RULE_LIBRARY = [
  {
    id: 'DGCA-CAR-PAX',
    jurisdiction: 'India (DGCA CAR Sec 3 Series M Part IV)',
    title: 'Delay, Cancellation & Denied Boarding Passenger Charter',
    summary: 'Free meals/refreshments beyond 2-4h delay; hotel stay for >24h or overnight >6h delay; up to ₹10,000-₹20,000 compensation for denied boarding or last-minute cancellation without 2-week notice.',
  },
  {
    id: 'IN-CPA-2019',
    jurisdiction: 'India (Consumer Protection Act 2019 & CCPA)',
    title: 'Honest Advertising & Zero Dark Patterns',
    summary: 'Prohibits fake urgency timers, fake crossed-out comparison prices, pre-ticked add-ons, and hidden airport taxes. All final fares must include GST and UDF/PSF upfront.',
  },
  {
    id: 'IN-DPDP-2023',
    jurisdiction: 'India (DPDP Act 2023)',
    title: 'Explicit Consent for Offers & Partner Sharing',
    summary: 'MakeMyTrip/Ixigo/Paytm recovery offers and promotional alerts may only be sent to travellers with explicit, granular, revocable opt-in consent.',
  },
  {
    id: 'EU261-UK261',
    jurisdiction: 'EU & UK (EC 261/2004 & UK261)',
    title: 'Long-Haul International Delay & Cancellation Compensation',
    summary: 'For flights departing EU/UK (LHR/FRA) delayed 3+ hours or cancelled <14 days: €600 / £520 (~₹54,000) compensation plus right to care (meals, hotel, re-routing).',
  },
  {
    id: 'DGCA-FDTL-CAR145',
    jurisdiction: 'India (DGCA FDTL & CAR-145)',
    title: 'Safety Overrides Profit — Crew & Airworthiness Hard Locks',
    summary: 'Maximum 13h Flight Duty Period, minimum 12h rest, valid medical/licence/type rating, and zero open NO-GO defects or overdue A/C/D checks.',
  },
];
