export interface AircraftVisualSpec {
  modelCode: 'A320neo' | 'A321XLR' | 'B737 MAX 8' | 'B787-9' | 'A350-900';
  manufacturer: 'Airbus' | 'Boeing';
  category: 'NARROWBODY' | 'WIDEBODY';
  photoUrl: string;
  tagline: string;
  seatsSummary: string;
  rangeKm: number;
  cruiseKmh: number;
  engine: string;
  listPriceCr: number;
  monthlyLeaseCr: number;
  upfrontLeaseEstCr: number;
}

export const AIRCRAFT_MEDIA_CATALOG: Record<string, AircraftVisualSpec> = {
  A320neo: {
    modelCode: 'A320neo',
    manufacturer: 'Airbus',
    category: 'NARROWBODY',
    photoUrl: '/fleet/a320neo.jpg',
    tagline: 'Day-0 Startup Workhorse — Domestic Trunk & Gulf Corridor',
    seatsSummary: '180 Seats (12 Biz · 18 Prem · 150 Eco)',
    rangeKm: 6300,
    cruiseKmh: 840,
    engine: 'CFM LEAP-1A',
    listPriceCr: 920,
    monthlyLeaseCr: 3.1,
    upfrontLeaseEstCr: 41,
  },
  A321XLR: {
    modelCode: 'A321XLR',
    manufacturer: 'Airbus',
    category: 'NARROWBODY',
    photoUrl: '/fleet/a321xlr.jpg',
    tagline: 'Long-Range Narrowbody — SE Asia & Secondary Europe',
    seatsSummary: '196 Seats (16 Suites · 24 Prem · 156 Eco)',
    rangeKm: 8700,
    cruiseKmh: 845,
    engine: 'PW1133G GTF',
    listPriceCr: 1180,
    monthlyLeaseCr: 3.95,
    upfrontLeaseEstCr: 45,
  },
  'B737 MAX 8': {
    modelCode: 'B737 MAX 8',
    manufacturer: 'Boeing',
    category: 'NARROWBODY',
    photoUrl: '/fleet/b737max8.jpg',
    tagline: 'High-Frequency Metro Shuttle & Middle East Specialist',
    seatsSummary: '174 Seats (12 Biz · 18 Prem · 144 Eco)',
    rangeKm: 6570,
    cruiseKmh: 839,
    engine: 'CFM LEAP-1B',
    listPriceCr: 950,
    monthlyLeaseCr: 3.2,
    upfrontLeaseEstCr: 42,
  },
  'B787-9': {
    modelCode: 'B787-9',
    manufacturer: 'Boeing',
    category: 'WIDEBODY',
    photoUrl: '/fleet/b787_9.jpg',
    tagline: 'Flagship Long-Haul — London, Sydney & Hub Banks',
    seatsSummary: '281 Seats (30 Suites · 35 Prem · 216 Eco)',
    rangeKm: 14010,
    cruiseKmh: 903,
    engine: 'GEnx-1B',
    listPriceCr: 2480,
    monthlyLeaseCr: 8.2,
    upfrontLeaseEstCr: 120,
  },
  'A350-900': {
    modelCode: 'A350-900',
    manufacturer: 'Airbus',
    category: 'WIDEBODY',
    photoUrl: '/fleet/a350_900.jpg',
    tagline: 'Ultra-Long-Range Crown Jewel — Europe & Global Prestige',
    seatsSummary: '315 Seats (36 Suites · 36 Prem · 243 Eco)',
    rangeKm: 15000,
    cruiseKmh: 905,
    engine: 'Rolls-Royce Trent XWB-84',
    listPriceCr: 2740,
    monthlyLeaseCr: 8.9,
    upfrontLeaseEstCr: 132,
  },
};

export function getAircraftPhoto(modelCode?: string): string {
  if (!modelCode) return '/fleet/a320neo.jpg';
  return AIRCRAFT_MEDIA_CATALOG[modelCode]?.photoUrl ?? '/fleet/a320neo.jpg';
}
