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

  // Pick top matching pool to spread 26 officers cleanly across available en-IN / English voices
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

/** Formats currency symbols and airline acronyms into fluent Indian English pronunciation. */
export function formatTextForIndianSpeech(raw: string): string {
  return raw
    .replace(/₹\s*([\d,.]+)\s*Cr\b/gi, '$1 crore rupees')
    .replace(/₹\s*([\d,.]+)\s*L\b/gi, '$1 lakh rupees')
    .replace(/₹\s*([\d,.]+)/g, '$1 rupees')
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
}) {
  const { entries, agents, enabled, onSpeakerStart } = params;
  if (!enabled || typeof window === 'undefined' || !('speechSynthesis' in window) || entries.length === 0) {
    onSpeakerStart?.(null);
    return;
  }

  window.speechSynthesis.cancel();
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
    utter.onend = () => playNext();
    utter.onerror = () => playNext();
    window.speechSynthesis.speak(utter);
  };

  playNext();
}
