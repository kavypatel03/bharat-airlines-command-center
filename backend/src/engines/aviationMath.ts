export const AIRCRAFT_CATALOG = {
  A320neo: {
    modelCode: 'A320neo' as const,
    manufacturer: 'Airbus' as const,
    category: 'NARROWBODY' as const,
    mtowKg: 79000,
    maxRangeKm: 6300,
    fuelCapacityLiters: 27200,
    baseFuelBurnLitersPerHr: 2450,
    baseMaintCostPerHrINR: 135000,
    cruiseSpeedKmh: 840,
    engineType: 'CFM LEAP-1A',
    listPriceINR: 9200000000, // Internal assumption only; not a current OEM price or written lessor offer.
    monthlyLeaseINR: 31000000, // Internal assumption only; not a current lessor offer.
    defaultLayout: {
      economy: {
        seats: 150,
        layout: '3-3',
        pitchInches: 30,
        widthInches: 18,
        reclineInches: 3,
        seatBrand: 'Recaro BL3710',
        seatMaterial: 'Breathable Eco-Jacquard Purple Fabric',
        ifeScreenInches: 10.1,
        powerOutlet: 'USB-C 45W',
        lightingTheme: 'Royal Purple & Warm Amber',
        galleyTier: 'Standard Dual Galley',
      },
      premiumEconomy: {
        seats: 18,
        layout: '3-3',
        pitchInches: 35,
        widthInches: 18.5,
        reclineInches: 5,
        seatBrand: 'Collins MiQ',
        seatMaterial: 'Woven Ivory Blend w/ Gold Piping',
        ifeScreenInches: 12.5,
        powerOutlet: 'USB-C 60W + Universal AC',
        lightingTheme: 'Royal Dawn Warm Gold',
        galleyTier: 'Dedicated Beverage Pantry',
      },
      business: {
        seats: 12,
        layout: '2-2',
        pitchInches: 42,
        widthInches: 21,
        reclineInches: 8,
        seatBrand: 'Safran Z600',
        seatMaterial: 'Vegan Nappa Ivory & Gold',
        ifeScreenInches: 15.6,
        powerOutlet: 'Universal AC + Wireless Qi',
        lightingTheme: 'Executive Heritage Gold',
        galleyTier: 'Regional Royal Hot Galley',
      },
    },
  },
  A321XLR: {
    modelCode: 'A321XLR' as const,
    manufacturer: 'Airbus' as const,
    category: 'NARROWBODY' as const,
    mtowKg: 101000,
    maxRangeKm: 8700,
    fuelCapacityLiters: 39800,
    baseFuelBurnLitersPerHr: 2850,
    baseMaintCostPerHrINR: 158000,
    cruiseSpeedKmh: 845,
    engineType: 'Pratt & Whitney GTF PW1133G',
    listPriceINR: 11800000000, // Internal assumption only; not a current OEM price or written lessor offer.
    monthlyLeaseINR: 39500000, // Internal assumption only; not a current lessor offer.
    defaultLayout: {
      economy: {
        seats: 156,
        layout: '3-3',
        pitchInches: 31,
        widthInches: 18,
        reclineInches: 4,
        seatBrand: 'Recaro SL3710',
        seatMaterial: 'Breathable Purple Jacquard',
        ifeScreenInches: 11.6,
        powerOutlet: 'USB-C 60W',
        lightingTheme: 'Royal Purple & Warm Amber',
        galleyTier: 'Extended Mid-Range Galley',
      },
      premiumEconomy: {
        seats: 24,
        layout: '2-2',
        pitchInches: 37,
        widthInches: 19.5,
        reclineInches: 6,
        seatBrand: 'Collins MiQ',
        seatMaterial: 'Ivory Heritage Weave',
        ifeScreenInches: 13.3,
        powerOutlet: 'Universal AC + USB-C',
        lightingTheme: 'Warm Gold',
        galleyTier: 'Regional Royal Pantry',
      },
      business: {
        seats: 16,
        layout: '1-1 Lie-Flat',
        pitchInches: 76,
        widthInches: 21.5,
        reclineInches: 180,
        seatBrand: 'Thompson VantageSOLO',
        seatMaterial: 'Sovereign Ivory Leatherette & Gold Trim',
        ifeScreenInches: 17.3,
        powerOutlet: 'Universal AC + Wireless Qi',
        lightingTheme: 'Sovereign Suite Gold',
        galleyTier: 'Full Express Hot Galley',
      },
    },
  },
  'B737 MAX 8': {
    modelCode: 'B737 MAX 8' as const,
    manufacturer: 'Boeing' as const,
    category: 'NARROWBODY' as const,
    mtowKg: 82190,
    maxRangeKm: 6570,
    fuelCapacityLiters: 25816,
    baseFuelBurnLitersPerHr: 2420,
    baseMaintCostPerHrINR: 138000,
    cruiseSpeedKmh: 839,
    engineType: 'CFM LEAP-1B',
    listPriceINR: 9500000000, // Internal assumption only; not a current OEM price or written lessor offer.
    monthlyLeaseINR: 32000000, // Internal assumption only; not a current lessor offer.
    defaultLayout: {
      economy: {
        seats: 144,
        layout: '3-3',
        pitchInches: 30,
        widthInches: 17.8,
        reclineInches: 3,
        seatBrand: 'Collins Meridian',
        seatMaterial: 'Royal Purple Weave',
        ifeScreenInches: 10.1,
        powerOutlet: 'USB-C 45W',
        lightingTheme: 'Boeing Sky Purple Gold',
        galleyTier: 'Standard Dual Galley',
      },
      premiumEconomy: {
        seats: 18,
        layout: '3-3',
        pitchInches: 35,
        widthInches: 18.2,
        reclineInches: 5,
        seatBrand: 'Collins MiQ',
        seatMaterial: 'Ivory Woven Fabric',
        ifeScreenInches: 12.1,
        powerOutlet: 'USB-C + AC',
        lightingTheme: 'Warm Amber',
        galleyTier: 'Express Galley',
      },
      business: {
        seats: 12,
        layout: '2-2',
        pitchInches: 41,
        widthInches: 20.8,
        reclineInches: 8,
        seatBrand: 'Collins Diamond',
        seatMaterial: 'Ivory & Gold Trim',
        ifeScreenInches: 15.4,
        powerOutlet: 'Universal AC + USB-C',
        lightingTheme: 'Gold Crest',
        galleyTier: 'Full Hot Galley',
      },
    },
  },
  'B787-9': {
    modelCode: 'B787-9' as const,
    manufacturer: 'Boeing' as const,
    category: 'WIDEBODY' as const,
    mtowKg: 254011,
    maxRangeKm: 14010,
    fuelCapacityLiters: 126372,
    baseFuelBurnLitersPerHr: 6150,
    baseMaintCostPerHrINR: 345000,
    cruiseSpeedKmh: 903,
    engineType: 'GEnx-1B',
    listPriceINR: 24800000000, // Internal assumption only; not a current OEM price or written lessor offer.
    monthlyLeaseINR: 82000000, // Internal assumption only; not a current lessor offer.
    defaultLayout: {
      economy: {
        seats: 216,
        layout: '3-3-3',
        pitchInches: 31,
        widthInches: 17.5,
        reclineInches: 5,
        seatBrand: 'Recaro CL3710',
        seatMaterial: 'Deep Purple Jacquard w/ Gold Headrest',
        ifeScreenInches: 13.3,
        powerOutlet: 'USB-C 60W + Shared AC',
        lightingTheme: 'Dreamliner Sunset Gold & Purple',
        galleyTier: 'Widebody High-Capacity Galley',
      },
      premiumEconomy: {
        seats: 35,
        layout: '2-3-2',
        pitchInches: 38,
        widthInches: 19.5,
        reclineInches: 8,
        seatBrand: 'Safran Skylounge',
        seatMaterial: 'Ivory Wool Blend & Gold Accent',
        ifeScreenInches: 15.6,
        powerOutlet: 'Universal AC + USB-C',
        lightingTheme: 'Warm Gold Sanctuary',
        galleyTier: 'Dedicated Premium Galley',
      },
      business: {
        seats: 30,
        layout: '1-2-1 Reverse Herringbone',
        pitchInches: 78,
        widthInches: 22,
        reclineInches: 180,
        seatBrand: 'Collins Super Diamond',
        seatMaterial: 'Hand-Stitched Ivory & Burnished Gold',
        ifeScreenInches: 21.5,
        powerOutlet: 'Dual Universal AC + Qi Pad',
        lightingTheme: 'Maharaja Heritage Suite',
        galleyTier: 'Executive Twin-Oven Galley + Bar',
      },
    },
  },
  'A350-900': {
    modelCode: 'A350-900' as const,
    manufacturer: 'Airbus' as const,
    category: 'WIDEBODY' as const,
    mtowKg: 280000,
    maxRangeKm: 15000,
    fuelCapacityLiters: 141000,
    baseFuelBurnLitersPerHr: 6420,
    baseMaintCostPerHrINR: 365000,
    cruiseSpeedKmh: 905,
    engineType: 'Rolls-Royce Trent XWB-84',
    listPriceINR: 27400000000, // Internal assumption only; not a current OEM price or written lessor offer.
    monthlyLeaseINR: 89000000, // Internal assumption only; not a current lessor offer.
    defaultLayout: {
      economy: {
        seats: 243,
        layout: '3-3-3',
        pitchInches: 32,
        widthInches: 18,
        reclineInches: 5,
        seatBrand: 'Recaro CL3810',
        seatMaterial: 'Royal Purple Wool Blend',
        ifeScreenInches: 13.3,
        powerOutlet: 'USB-C 60W + Universal AC',
        lightingTheme: 'Airspace Adaptive Gold & Violet',
        galleyTier: 'High-Efficiency Widebody Galley',
      },
      premiumEconomy: {
        seats: 36,
        layout: '2-4-2',
        pitchInches: 39,
        widthInches: 19.8,
        reclineInches: 8,
        seatBrand: 'Recaro PL3530',
        seatMaterial: 'Ivory Woven Tweed & Gold',
        ifeScreenInches: 15.6,
        powerOutlet: 'Universal AC + USB-C',
        lightingTheme: 'Ivory Glow',
        galleyTier: 'Premium Express Pantry',
      },
      business: {
        seats: 36,
        layout: '1-2-1 Private Door Suite',
        pitchInches: 79,
        widthInches: 22.5,
        reclineInches: 180,
        seatBrand: 'Safran Unity Suite',
        seatMaterial: 'Artisan Ivory & Gold Suite',
        ifeScreenInches: 24.0,
        powerOutlet: 'Dual AC + Qi + Bluetooth Audio',
        lightingTheme: 'Sovereign Starry Night',
        galleyTier: 'Full Culinary Suite + Walk-Up Lounge',
      },
    },
  },
};

export function greatCircleKm(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const R = 6371;
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return Math.round(2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a)));
}

/**
 * Computes directional block time accounting for prevailing jet-stream wind asymmetry
 * (eastbound faster than westbound in Northern mid-latitudes) plus taxi/climb/approach pad.
 */
export function computeBlockTimeMin(
  distanceKm: number,
  cruiseSpeedKmh: number,
  originLon: number,
  destLon: number
): number {
  const goingEast = destLon > originLon;
  const windAdjustment = distanceKm > 3500 ? (goingEast ? 1.04 : 0.92) : goingEast ? 1.01 : 0.98;
  const effectiveSpeed = cruiseSpeedKmh * windAdjustment;
  const airMin = (distanceKm / effectiveSpeed) * 60;
  return Math.round(airMin + 32); // +32 min taxi-out, SID/STAR climb/approach & taxi-in
}

/**
 * Aircraft aging degradation model:
 * Short-haul wear is cycle-dominated (pressurization/landing shocks);
 * Long-haul wear is flight-hour-dominated (thermal/engine creep).
 */
export function computeWearMetrics(params: {
  baseFuelBurnLitersPerHr: number;
  baseMaintCostPerHrINR: number;
  purchasePriceINR: number;
  ageYears: number;
  totalFlightHours: number;
  totalCycles: number;
  category: 'NARROWBODY' | 'WIDEBODY';
}) {
  const avgStageHours = params.totalCycles > 0 ? params.totalFlightHours / params.totalCycles : 2.5;
  const cycleWeight = avgStageHours < 3.5 ? 0.65 : 0.3;
  const hourWeight = 1 - cycleWeight;

  const normalizedCycles = params.totalCycles / (params.category === 'NARROWBODY' ? 32000 : 18000);
  const normalizedHours = params.totalFlightHours / (params.category === 'NARROWBODY' ? 60000 : 75000);
  const wearIndex = cycleWeight * normalizedCycles + hourWeight * normalizedHours + params.ageYears * 0.012;

  const fuelBurnPenaltyFactor = 1 + Math.min(0.18, wearIndex * 0.085);
  const maintCostPenaltyFactor = 1 + Math.min(0.65, wearIndex * 0.34);

  // Aircraft resale value curve: sharp year-1 drop then steady annual depreciation down to ~12% residual scrap value
  const depreciationFactor = Math.max(0.12, Math.pow(0.935, params.ageYears) * (1 - Math.min(0.15, wearIndex * 0.04)));

  return {
    wearIndex: Number(wearIndex.toFixed(4)),
    currentFuelBurnLitersPerHr: Math.round(params.baseFuelBurnLitersPerHr * fuelBurnPenaltyFactor),
    currentMaintCostPerHrINR: Math.round(params.baseMaintCostPerHrINR * maintCostPenaltyFactor),
    currentValuationINR: Math.round(params.purchasePriceINR * depreciationFactor),
  };
}

/**
 * Breguet tankering economics:
 * Calculates net INR savings when carrying extra fuel from cheaper origin station,
 * deducting the additional fuel burned due to carrying the extra fuel weight (~3.2% per hour of flight).
 */
export function evaluateTankering(params: {
  tripFuelLiters: number;
  flightTimeHours: number;
  maxCapacityLiters: number;
  originPricePerLiterINR: number;
  destPricePerLiterINR: number;
  reserveAndAltLiters: number;
}) {
  const maxTankerSpace = Math.max(0, params.maxCapacityLiters - params.tripFuelLiters - params.reserveAndAltLiters);
  const suggestedExtraLiters =
    params.destPricePerLiterINR > params.originPricePerLiterINR * 1.06 ? Math.min(maxTankerSpace, params.tripFuelLiters * 0.55) : 0;

  // Weight penalty: ~3.2% of carried extra fuel is consumed per flight hour
  const weightBurnPenaltyPct = Math.min(0.45, 0.032 * params.flightTimeHours);
  const extraBurnLiters = Math.round(suggestedExtraLiters * weightBurnPenaltyPct);
  const usableSavedAtDestLiters = Math.max(0, suggestedExtraLiters - extraBurnLiters);

  const grossDestCostAvoided = usableSavedAtDestLiters * params.destPricePerLiterINR;
  const extraOriginSpend = suggestedExtraLiters * params.originPricePerLiterINR;
  const netSavingINR = Math.round(grossDestCostAvoided - extraOriginSpend);

  return {
    recommendedTankerLiters: netSavingINR > 4500 ? Math.round(suggestedExtraLiters) : 0,
    extraWeightBurnLiters: netSavingINR > 4500 ? extraBurnLiters : 0,
    netSavingINR: netSavingINR > 4500 ? netSavingINR : 0,
    weightPenaltyPct: Number((weightBurnPenaltyPct * 100).toFixed(2)),
    formulaNote: `Penalty = 3.2%/hr × ${params.flightTimeHours.toFixed(1)}h = ${(weightBurnPenaltyPct * 100).toFixed(1)}% burn on tankered volume`,
  };
}

export function calculateMonthlyEmi(principalINR: number, annualRatePct: number, tenureMonths: number): number {
  const r = annualRatePct / 12 / 100;
  if (r === 0) return Math.round(principalINR / tenureMonths);
  const factor = Math.pow(1 + r, tenureMonths);
  return Math.round((principalINR * r * factor) / (factor - 1));
}

export function calculateAirlineKpis(params: {
  seatsSold: number;
  seatsAvailable: number;
  distanceKm: number;
  revenueINR: number;
  operatingCostINR: number;
}) {
  const ask = Math.max(1, params.seatsAvailable * params.distanceKm);
  const rpk = params.seatsSold * params.distanceKm;
  const slfPct = params.seatsAvailable > 0 ? (params.seatsSold / params.seatsAvailable) * 100 : 0;
  const caskINR = params.operatingCostINR / ask;
  const raskINR = params.revenueINR / ask;
  const yieldPerRpkINR = rpk > 0 ? params.revenueINR / rpk : 0;
  const breakEvenLoadFactorPct = yieldPerRpkINR > 0 ? Math.min(120, (caskINR / yieldPerRpkINR) * 100) : 100;

  return {
    ask,
    rpk,
    seatLoadFactorPct: Number(slfPct.toFixed(2)),
    caskINR: Number(caskINR.toFixed(2)),
    raskINR: Number(raskINR.toFixed(2)),
    yieldPerRpkINR: Number(yieldPerRpkINR.toFixed(2)),
    breakEvenLoadFactorPct: Number(breakEvenLoadFactorPct.toFixed(2)),
  };
}
