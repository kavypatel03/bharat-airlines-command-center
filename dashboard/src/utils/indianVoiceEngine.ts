export interface AgentVoiceSpec {
  agentId: string;
  voiceProfile?: {
    pitch?: number;
    rate?: number;
    gender?: 'M' | 'F';
    lang?: string;
    voiceSlot?: number;
    personaTone?: string;
  };
}

let cachedVoices: SpeechSynthesisVoice[] = [];
let listenerAttached = false;

export function getInstalledVoices(): SpeechSynthesisVoice[] {
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) return [];
  if (!listenerAttached) {
    listenerAttached = true;
    window.speechSynthesis.addEventListener('voiceschanged', () => {
      cachedVoices = window.speechSynthesis.getVoices();
    });
  }
  const live = window.speechSynthesis.getVoices();
  if (live.length > 0) cachedVoices = live;
  return cachedVoices;
}

export function getIndianEnglishVoicesSummary(): { totalVoices: number; indianEnglishVoices: string[] } {
  const voices = getInstalledVoices();
  const indian = voices.filter(
    (v) => v.lang.toLowerCase().startsWith('en-in') || /india|neerja|prabhat|heera|ravi|kavya|rishi/i.test(v.name)
  );
  return {
    totalVoices: voices.length,
    indianEnglishVoices: indian.map((v) => `${v.name} (${v.lang})`),
  };
}

const FEMALE_NAME_HINTS = /neerja|heera|kavya|swara|zira|hazel|susan|aria|jenny|libby|sonia|natasha|female|woman/i;
const MALE_NAME_HINTS = /prabhat|ravi|rishi|arjun|madhur|david|mark|george|ryan|guy|william|male|man/i;

const ONES = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine'];
const TEENS = ['ten', 'eleven', 'twelve', 'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen'];
const TENS = ['', '', 'twenty', 'thirty', 'forty', 'fifty', 'sixty', 'seventy', 'eighty', 'ninety'];
const INDIAN_SCALES: Array<[number, string]> = [
  [1_000_000_000_000_000, 'padma'],
  [10_000_000_000_000, 'neel'],
  [100_000_000_000, 'kharab'],
  [1_000_000_000, 'arab'],
  [10_000_000, 'crore'],
  [100_000, 'lakh'],
  [1_000, 'thousand'],
];

function underThousandToWords(value: number): string {
  const words: string[] = [];
  if (value >= 100) {
    words.push(`${ONES[Math.floor(value / 100)]} hundred`);
    value %= 100;
  }
  if (value >= 20) {
    words.push(TENS[Math.floor(value / 10)]);
    value %= 10;
  } else if (value >= 10) {
    words.push(TEENS[value - 10]);
    return words.join(' ');
  }
  if (value > 0) words.push(ONES[value]);
  return words.join(' ');
}

function indianNumberToWords(value: number): string {
  if (!Number.isFinite(value) || value < 0 || value > Number.MAX_SAFE_INTEGER) return String(value);
  if (value === 0) return 'zero';
  let remainder = Math.floor(value);
  const words: string[] = [];
  for (const [scale, label] of INDIAN_SCALES) {
    if (remainder >= scale) {
      const count = Math.floor(remainder / scale);
      words.push(`${underThousandToWords(count)} ${label}`);
      remainder %= scale;
    }
  }
  if (remainder > 0) words.push(underThousandToWords(remainder));
  return words.join(' ');
}

function amountToSpeech(value: number, includeRupees: boolean): string {
  if (!Number.isFinite(value) || value < 0 || value > Number.MAX_SAFE_INTEGER) return String(value);
  const totalPaise = Math.round(value * 100);
  const rupees = Math.floor(totalPaise / 100);
  const paise = totalPaise % 100;
  const words = `${indianNumberToWords(rupees)}${includeRupees ? ' rupees' : ''}`;
  return paise > 0
    ? `${words} and ${indianNumberToWords(paise)} paise`
    : words;
}

function currencyMultiplier(unit = ''): number {
  const normalized = unit.toLowerCase();
  if (/^(crore|cr)/.test(normalized)) return 10_000_000;
  if (/^(lakh|lac|l$)/.test(normalized)) return 100_000;
  if (/^(thousand|k$)/.test(normalized)) return 1_000;
  if (normalized === 'million') return 1_000_000;
  if (normalized === 'billion') return 1_000_000_000;
  return 1;
}

function scaledAmountToSpeech(amount: number, unit: string): string {
  const normalized = unit.toLowerCase();
  if (Number.isInteger(amount) && /^(crore|cr)/.test(normalized)) {
    return `${indianNumberToWords(amount)} crore rupees`;
  }
  if (Number.isInteger(amount) && /^(lakh|lac|l$)/.test(normalized)) {
    return `${indianNumberToWords(amount)} lakh rupees`;
  }
  return amountToSpeech(amount * currencyMultiplier(unit), true);
}

export function pickDistinctIndianVoice(agent?: AgentVoiceSpec): {
  voice: SpeechSynthesisVoice | null;
  pitch: number;
  rate: number;
  lang: string;
  assignedLabel: string;
} {
  const voices = getInstalledVoices();
  const vp = agent?.voiceProfile;
  const gender = vp?.gender ?? 'M';
  const slot = vp?.voiceSlot ?? 0;

  if (voices.length === 0) {
    return {
      voice: null,
      pitch: vp?.pitch ?? 1.0,
      rate: vp?.rate ?? 1.0,
      lang: 'en-IN',
      assignedLabel: `Indian English (${gender === 'F' ? 'Female' : 'Male'} #${slot + 1})`,
    };
  }

  // Score voices prioritizing Indian English + Gender Match + Natural/Online quality
  const scored = voices
    .filter((v) => v.lang.toLowerCase().startsWith('en'))
    .map((v) => {
      let score = 0;
      const nm = v.name.toLowerCase();
      const lg = v.lang.toLowerCase();
      if (lg.startsWith('en-in') || /india|neerja|prabhat|heera|ravi/.test(nm)) score += 120;
      else if (lg.startsWith('en-gb') || lg.startsWith('en-au')) score += 45;
      else score += 20;

      if (/natural|online|neural|google/.test(nm)) score += 35;

      if (gender === 'F' && FEMALE_NAME_HINTS.test(nm)) score += 50;
      if (gender === 'M' && MALE_NAME_HINTS.test(nm)) score += 50;
      if (gender === 'F' && MALE_NAME_HINTS.test(nm)) score -= 45;
      if (gender === 'M' && FEMALE_NAME_HINTS.test(nm)) score -= 45;

      return { v, score };
    })
    .sort((a, b) => b.score - a.score);

  // Pick top matching pool to spread the AI officers across available en-IN / English voices
  const topScore = scored[0]?.score ?? 0;
  const bestPool = scored.filter((s) => s.score >= topScore - 35).map((s) => s.v);
  const chosen = bestPool.length > 0 ? bestPool[slot % bestPool.length] : voices[slot % voices.length];

  return {
    voice: chosen ?? null,
    pitch: vp?.pitch ?? 1.0,
    rate: vp?.rate ?? 1.0,
    lang: chosen?.lang?.toLowerCase().startsWith('en-in') ? chosen.lang : 'en-IN',
    assignedLabel: chosen ? `${chosen.name} · pitch ${(vp?.pitch ?? 1).toFixed(2)}` : `en-IN Profile #${slot + 1}`,
  };
}

/** Formats currency values and airline acronyms into fluent Indian English pronunciation. */
export function formatTextForIndianSpeech(raw: string): string {
  const withCurrencyPrefix = raw.replace(
    /(₹|INR\b|Rs\.?)\s*([\d,]+(?:\.\d+)?)(?:\s*(crores?|cr|lakhs?|lacs?|l|thousands?|k|million|billion))?/gi,
    (_match, _currency: string, amount: string, unit = '') =>
      unit
        ? scaledAmountToSpeech(Number(amount.replace(/,/g, '')), unit)
        : amountToSpeech(Number(amount.replace(/,/g, '')), true)
  );
  const withCurrencyScale = withCurrencyPrefix.replace(
    /\b([\d,]+(?:\.\d+)?)\s*(crores?|cr|lakhs?|lacs?|thousands?|k|million|billion)(?:\s*(?:INR|rupees?))?\b/gi,
    (_match, amount: string, unit: string) =>
      scaledAmountToSpeech(Number(amount.replace(/,/g, '')), unit)
  );
  const withCurrencySuffix = withCurrencyScale.replace(
    /\b([\d,]+(?:\.\d+)?)\s*(?:INR|rupees?)\b/gi,
    (_match, amount: string) => amountToSpeech(Number(amount.replace(/,/g, '')), true)
  );
  return withCurrencySuffix
    .replace(/\b\d[\d,]{5,}\b/g, (amount) => {
      const value = Number(amount.replace(/,/g, ''));
      return value >= 100_000 ? amountToSpeech(value, false) : amount;
    })
    .replace(/\bMD\b/g, 'M.D.')
    .replace(/\bCFO\b/g, 'C.F.O.')
    .replace(/\bCCO\b/g, 'C.C.O.')
    .replace(/\bCOO\b/g, 'C.O.O.')
    .replace(/\bCSO\b/g, 'C.S.O.')
    .replace(/\bCHRO\b/g, 'C.H.R.O.')
    .replace(/\bSLF\b/g, 'load factor')
    .replace(/\bDSCR\b/g, 'debt service coverage ratio')
    .replace(/\bDGCA\b/g, 'D.G.C.A.')
    .replace(/\bRBI\b/g, 'R.B.I.')
    .replace(/—/g, ', ');
}

export function stopAllSpeech() {
  if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
    window.speechSynthesis.cancel();
  }
}

export function speakBoardroomSequence(params: {
  entries: Array<{ speakerId: string; speakerName: string; text: string }>;
  agents: AgentVoiceSpec[];
  enabled: boolean;
  onSpeakerStart?: (speakerId: string | null) => void;
  onSpeechError?: (speakerName: string, reason: string) => void;
}) {
  const { entries, agents, enabled, onSpeakerStart, onSpeechError } = params;
  if (!enabled || typeof window === 'undefined' || !('speechSynthesis' in window) || entries.length === 0) {
    onSpeakerStart?.(null);
    return;
  }

  window.speechSynthesis.cancel();
  window.speechSynthesis.resume();
  let idx = 0;

  const playNext = () => {
    if (idx >= entries.length) {
      onSpeakerStart?.(null);
      return;
    }
    const entry = entries[idx++];
    const ag = agents.find((a) => a.agentId === entry.speakerId);
    const prof = pickDistinctIndianVoice(ag);

    onSpeakerStart?.(entry.speakerId);
    const spokenText = formatTextForIndianSpeech(entry.text);
    const utter = new SpeechSynthesisUtterance(spokenText);
    if (prof.voice) utter.voice = prof.voice;
    utter.lang = prof.lang;
    utter.pitch = prof.pitch;
    utter.rate = prof.rate;
    let completed = false;
    const advance = () => {
      if (completed) return;
      completed = true;
      playNext();
    };
    utter.onend = advance;
    utter.onerror = (event) => {
      onSpeechError?.(entry.speakerName, event.error || 'Speech playback failed.');
      advance();
    };
    try {
      window.speechSynthesis.speak(utter);
    } catch (error) {
      onSpeechError?.(
        entry.speakerName,
        error instanceof Error ? error.message : 'Speech playback failed.'
      );
      advance();
    }
  };

  playNext();
}
