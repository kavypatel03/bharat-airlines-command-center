import React, { useEffect, useRef, useState } from 'react';
import { Mic, MicOff, Volume2, VolumeX, X, Users, CheckCircle2, AlertTriangle, Sparkles, Send, PhoneOff, RotateCcw } from 'lucide-react';
import { apiGet, apiPost } from '../api/client.js';
import {
  formatTextForIndianSpeech,
  pickDistinctIndianVoice,
  speakBoardroomSequence,
  type AgentVoiceSpec,
} from '../utils/indianVoiceEngine.js';

interface BriefingData {
  assistantName: string;
  waitingForYou: string;
  urgentNow: string;
  recommendedNext: string;
  safeToIgnore: string;
  spokenSummary: string;
}

interface VoiceCommandPreview {
  commandId: string;
  intent: string;
  summary: string;
  requiresPassword: boolean;
  expiresAt: string;
  identityCheck: string;
  currentCashBalanceINR: number;
}

interface AssistantChatResponse {
  reply: string;
  navigateTo?: 'ROUTES';
  actionRequired?: boolean;
}

interface AssistantChatMessage {
  role: 'assistant' | 'md';
  text: string;
}

interface VoiceRecognition {
  lang: string;
  continuous?: boolean;
  interimResults?: boolean;
  onresult: ((event: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
  onerror: ((event?: { error?: string }) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
}

type VoiceRecognitionConstructor = new () => VoiceRecognition;

interface AgentItem {
  agentId: string;
  name: string;
  roleTitle: string;
  tier: string;
  voiceProfile: NonNullable<AgentVoiceSpec['voiceProfile']>;
}

const PORTRAIT_PALETTES = [
  { background: '#243B53', clothing: '#9E3A4B', hair: '#241B24', skin: '#C88762' },
  { background: '#3B3150', clothing: '#1C6A68', hair: '#19171D', skin: '#A96E4F' },
  { background: '#24483F', clothing: '#C27B32', hair: '#32231C', skin: '#E0A77D' },
  { background: '#51402F', clothing: '#514F91', hair: '#292020', skin: '#8E5B44' },
  { background: '#344453', clothing: '#9A5F78', hair: '#211D20', skin: '#D69A73' },
  { background: '#4C3240', clothing: '#467C65', hair: '#35251C', skin: '#B77B58' },
];

function portraitPalette(identity: string) {
  let hash = 0;
  for (const character of identity) hash = (hash * 31 + character.charCodeAt(0)) | 0;
  return PORTRAIT_PALETTES[(hash >>> 0) % PORTRAIT_PALETTES.length];
}

const GeneratedMemberPortrait: React.FC<{ name: string; identity: string; gender?: 'M' | 'F' }> = ({
  name,
  identity,
  gender,
}) => {
  const palette = portraitPalette(identity);
  const id = identity.replace(/[^a-zA-Z0-9]/g, '');
  const feminineStyle = gender === 'F';
  return (
    <svg
      viewBox="0 0 160 160"
      role="img"
      aria-label={`${name} illustrated portrait`}
      className="h-full w-full"
    >
      <defs>
        <linearGradient id={`portrait-${id}`} x1="0" x2="1" y1="0" y2="1">
          <stop offset="0%" stopColor={palette.background} />
          <stop offset="100%" stopColor="#171625" />
        </linearGradient>
      </defs>
      <rect width="160" height="160" rx="22" fill={`url(#portrait-${id})`} />
      <circle cx="128" cy="27" r="36" fill="#ffffff" opacity=".07" />
      <path d="M22 160c3-35 22-53 58-53s55 18 58 53" fill={palette.clothing} />
      <path d="M65 98h30v25c-8 9-22 9-30 0z" fill={palette.skin} />
      <ellipse cx="80" cy="70" rx="34" ry="42" fill={palette.skin} />
      <path
        d={feminineStyle
          ? 'M45 73c-8-43 13-60 36-60 29 0 42 21 34 65l-8-17-2-20c-18 7-35 7-52 2l-1 27-7 12z'
          : 'M47 58c-2-28 15-44 35-44 25 0 38 18 32 43-12-10-19-20-21-26-10 12-25 19-46 21z'}
        fill={palette.hair}
      />
      {feminineStyle && (
        <>
          <path d="M49 61c-8 18-7 47 4 62l10-9-5-51zM111 58c8 21 8 48-3 64l-10-9 5-53z" fill={palette.hair} />
          <path d="M69 121l11 15 11-15-2-8H71z" fill="#ffffff" opacity=".9" />
        </>
      )}
      <path d="M62 71h10M88 71h10" stroke="#38251f" strokeWidth="3" strokeLinecap="round" />
      <circle cx="67" cy="78" r="2.5" fill="#24191b" />
      <circle cx="93" cy="78" r="2.5" fill="#24191b" />
      <path d="M77 80l-3 12 7 1" fill="none" stroke="#8F5949" strokeWidth="2" strokeLinecap="round" />
      <path d="M70 101c6 5 14 5 20 0" fill="none" stroke="#793D42" strokeWidth="2.5" strokeLinecap="round" />
      <path d="M54 158c3-19 13-27 26-27s23 8 26 27" fill="#ffffff" opacity=".12" />
    </svg>
  );
};

interface TranscriptEntry {
  speakerId: string;
  speakerName: string;
  speakerRole: string;
  text: string;
  disagreesWith?: string;
}

interface RouteCandidateSummary {
  routeCode: string;
  destCity: string;
  recommendedModel: string;
  ecoFareINR: number;
}

interface BoardroomContextState {
  lastTopic?: string;
  pendingProposal?: {
    type: string;
    summary: string;
  };
  candidatesDiscussed?: RouteCandidateSummary[];
  lastExecutedAction?: string;
}

interface MeetingObj {
  _id: string;
  meetingCode: string;
  title: string;
  attendeeIds: string[];
  transcript: TranscriptEntry[];
  proposedActionItems: Array<{ description: string; ownerAgent: string; confirmedByMd: boolean }>;
  contextState?: BoardroomContextState;
  status: string;
}

export function speakText(text: string, onError?: (reason: string) => void, onEnd?: () => void) {
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) {
    onError?.('not-supported');
    onEnd?.();
    return;
  }
  window.speechSynthesis.cancel();
  const personalAssistantVoice = pickDistinctIndianVoice({
    agentId: 'agent-pa',
    voiceProfile: { pitch: 1.08, rate: 0.98, gender: 'F', lang: 'en-IN', voiceSlot: 0 },
  });
  const utter = new SpeechSynthesisUtterance(formatTextForIndianSpeech(text));
  if (personalAssistantVoice.voice) utter.voice = personalAssistantVoice.voice;
  utter.lang = personalAssistantVoice.lang;
  utter.pitch = personalAssistantVoice.pitch;
  utter.rate = personalAssistantVoice.rate;
  utter.onerror = (event) => {
    if (event.error === 'canceled' || event.error === 'interrupted') return;
    onError?.(event.error || 'unknown');
  };
  utter.onend = onEnd ?? null;
  window.speechSynthesis.speak(utter);
}

export const PersonalAssistantModal: React.FC<{
  open: boolean;
  onClose: () => void;
  onNavigate?: (page: 'ROUTES') => void;
}> = ({ open, onClose, onNavigate }) => {
  const [data, setData] = useState<BriefingData | null>(null);
  const [loading, setLoading] = useState(false);
  const [briefingError, setBriefingError] = useState('');
  const [commandText, setCommandText] = useState('');
  const [commandPreview, setCommandPreview] = useState<VoiceCommandPreview | null>(null);
  const [commandResult, setCommandResult] = useState('');
  const [commandError, setCommandError] = useState('');
  const [mdPassword, setMdPassword] = useState('');
  const [commandBusy, setCommandBusy] = useState(false);
  const [listening, setListening] = useState(false);
  const [chatText, setChatText] = useState('');
  const [chatBusy, setChatBusy] = useState(false);
  const [chatListening, setChatListening] = useState(false);
  const [chatVoiceError, setChatVoiceError] = useState('');
  const [speechError, setSpeechError] = useState('');
  const [chatMessages, setChatMessages] = useState<AssistantChatMessage[]>([
    { role: 'assistant', text: 'Namaste. I am Aanya. I can brief you on today, discuss an issue, or help plan a route. What would you like to know?' },
  ]);
  const recognitionRef = useRef<VoiceRecognition | null>(null);
  const chatRecognitionRef = useRef<VoiceRecognition | null>(null);

  const speakAssistant = (text: string, onEnd?: () => void) => {
    setSpeechError('');
    let finished = false;
    const finish = () => {
      if (finished) return;
      finished = true;
      onEnd?.();
    };
    speakText(
      text,
      (reason) => {
        setSpeechError(`Voice playback failed (${reason}). Check your browser audio settings, then use Replay voice.`);
        finish();
      },
      finish,
    );
  };

  useEffect(() => {
    if (!open) return;
    setLoading(true);
    setBriefingError('');
    apiGet<BriefingData>('/assistant/briefing')
      .then((d) => setData(d))
      .catch((error: unknown) => setBriefingError(error instanceof Error ? error.message : 'Briefing is unavailable.'))
      .finally(() => setLoading(false));
  }, [open]);

  useEffect(() => {
    if (open) return;
    recognitionRef.current?.stop();
    recognitionRef.current = null;
    chatRecognitionRef.current?.stop();
    chatRecognitionRef.current = null;
    setListening(false);
    setChatListening(false);
    window.speechSynthesis?.cancel();
  }, [open]);
  useEffect(() => () => {
    recognitionRef.current?.stop();
    chatRecognitionRef.current?.stop();
  }, []);

  const previewCommand = async (requestedCommand = commandText): Promise<string | null> => {
    if (!requestedCommand.trim() || commandBusy) return null;
    setCommandBusy(true);
    setCommandError('');
    setCommandResult('');
    setCommandPreview(null);
    try {
      const preview = await apiPost<VoiceCommandPreview>('/assistant/commands/preview', { command: requestedCommand.trim() });
      setCommandPreview(preview);
      setMdPassword('');
      speakAssistant(preview.summary);
      return null;
    } catch (error) {
      const message = error instanceof Error ? error.message : 'The command could not be previewed.';
      setCommandError(message);
      speakAssistant(message);
      return message;
    } finally {
      setCommandBusy(false);
    }
  };

  const sendChat = async (message = chatText) => {
    const text = message.trim();
    if (!text || chatBusy) return;
    setChatBusy(true);
    setChatText('');
    setChatMessages((current) => [...current, { role: 'md', text }]);
    try {
      const response = await apiPost<AssistantChatResponse>('/assistant/chat', {
        message: text,
        history: chatMessages.slice(-8),
      });
      setChatMessages((current) => [...current, { role: 'assistant', text: response.reply }]);
      const navigationTarget = response.navigateTo;
      if (navigationTarget) {
        speakAssistant(response.reply, () => {
          onNavigate?.(navigationTarget);
          onClose();
        });
        return;
      }
      if (response.actionRequired) {
        const previewError = await previewCommand(text);
        if (previewError) {
          setChatMessages((current) => [...current, { role: 'assistant', text: previewError }]);
        }
      } else {
        speakAssistant(response.reply);
      }
    } catch (error) {
      const messageText = error instanceof Error ? error.message : 'I could not respond just now.';
      setChatMessages((current) => [...current, { role: 'assistant', text: messageText }]);
    } finally {
      setChatBusy(false);
    }
  };

  const toggleChatMic = () => {
    if (chatListening) {
      chatRecognitionRef.current?.stop();
      setChatListening(false);
      return;
    }
    const speechWindow = window as Window & {
      SpeechRecognition?: VoiceRecognitionConstructor;
      webkitSpeechRecognition?: VoiceRecognitionConstructor;
    };
    const Recognition = speechWindow.SpeechRecognition ?? speechWindow.webkitSpeechRecognition;
    if (!Recognition) {
      setChatVoiceError('Voice input is not supported in this browser. You can still type to Aanya.');
      return;
    }
    const recognition = new Recognition();
    recognition.lang = 'en-IN';
    recognition.onresult = (event) => {
      const spoken = event.results[0]?.[0]?.transcript;
      if (spoken) void sendChat(spoken);
      setChatListening(false);
    };
    recognition.onerror = (event) => {
      setChatListening(false);
      setChatVoiceError(event?.error === 'not-allowed'
        ? 'Microphone access was denied. Allow microphone access in your browser to speak with Aanya.'
        : 'I could not hear that clearly. Check your microphone or type your message instead.');
    };
    recognition.onend = () => setChatListening(false);
    chatRecognitionRef.current = recognition;
    setChatVoiceError('');
    setChatListening(true);
    recognition.start();
  };

  const confirmCommand = async () => {
    if (!commandPreview || commandBusy) return;
    setCommandBusy(true);
    setCommandError('');
    try {
      const result = await apiPost<{ resultSummary: string }>(
        `/assistant/commands/${commandPreview.commandId}/confirm`,
        commandPreview.requiresPassword ? { password: mdPassword } : {}
      );
      setCommandResult(result.resultSummary);
      setCommandPreview(null);
      setCommandText('');
      setMdPassword('');
      speakAssistant(result.resultSummary);
    } catch (error) {
      const message = error instanceof Error ? error.message : 'The command was not executed.';
      setCommandError(message);
      speakAssistant(message);
    } finally {
      setCommandBusy(false);
    }
  };

  const toggleCommandMic = () => {
    if (listening) {
      recognitionRef.current?.stop();
      setListening(false);
      return;
    }
    const speechWindow = window as Window & {
      SpeechRecognition?: VoiceRecognitionConstructor;
      webkitSpeechRecognition?: VoiceRecognitionConstructor;
    };
    const Recognition = speechWindow.SpeechRecognition ?? speechWindow.webkitSpeechRecognition;
    if (!Recognition) {
      setCommandError('Voice recognition is not available in this browser. You can still type the command.');
      return;
    }
    const recognition = new Recognition();
    recognition.lang = 'en-IN';
    recognition.onresult = (event) => {
      const spoken = event.results[0]?.[0]?.transcript;
      if (spoken) setCommandText(spoken);
      setListening(false);
    };
    recognition.onerror = () => setListening(false);
    recognition.onend = () => setListening(false);
    recognitionRef.current = recognition;
    setCommandError('');
    setListening(true);
    recognition.start();
  };

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 backdrop-blur-xs p-4">
      <div className="bh-card max-w-3xl w-full p-6 relative max-h-[92vh] overflow-y-auto">
        <button onClick={() => { window.speechSynthesis?.cancel(); onClose(); }} className="absolute top-4 right-4 p-1.5 rounded-lg hover:bg-black/10">
          <X className="w-5 h-5" />
        </button>
        <div className="flex items-center justify-between mb-4 pr-8">
          <div>
            <div className="text-xs uppercase tracking-widest text-[#C9A24B] font-semibold">MD Personal Briefing Assistant</div>
            <h3 className="font-heading text-2xl font-bold">{data?.assistantName ?? 'Aanya Sharma'}</h3>
          </div>
          {data && (
            <button
              onClick={() => speakAssistant(data.spokenSummary)}
              className="bh-btn-primary px-4 py-2 text-sm font-semibold inline-flex items-center gap-2"
            >
              <Volume2 className="w-4 h-4 text-[#C9A24B]" /> Listen Briefing
            </button>
          )}
        </div>

        {loading ? (
          <p className="text-sm opacity-75">Reading inbox, cash runway &amp; operations telemetry...</p>
        ) : data ? (
          <div className="space-y-3 text-sm">
            <div className="p-3.5 rounded-xl bg-[#47143D]/8 border border-[#C9A24B]/30">
              <div className="font-semibold text-[#C9A24B] text-xs uppercase mb-1">1. Waiting For You</div>
              <p>{data.waitingForYou}</p>
            </div>
            <div className="p-3.5 rounded-xl bg-[#8F2438]/10 border border-[#8F2438]/30">
              <div className="font-semibold text-[#8F2438] dark:text-[#EB6E82] text-xs uppercase mb-1">2. What Is Urgent</div>
              <p>{data.urgentNow}</p>
            </div>
            <div className="p-3.5 rounded-xl bg-[#2D6A4F]/10 border border-[#2D6A4F]/30">
              <div className="font-semibold text-[#2D6A4F] dark:text-[#58B987] text-xs uppercase mb-1">3. What I Suggest You Do Next</div>
              <p>{data.recommendedNext}</p>
            </div>
            <div className="p-3.5 rounded-xl bg-black/5 dark:bg-white/5 border border-[#C9A24B]/20">
              <div className="font-semibold opacity-80 text-xs uppercase mb-1">4. What You Can Safely Ignore</div>
              <p>{data.safeToIgnore}</p>
            </div>
          </div>
        ) : briefingError ? (
          <p role="alert" className="text-sm text-[#8F2438] dark:text-[#EB6E82]">{briefingError}</p>
        ) : null}

        <section className="mt-6 pt-5 border-t border-[#C9A24B]/30 space-y-3">
          <div className="flex items-center gap-2">
            <Sparkles className="w-4 h-4 text-[#C9A24B]" />
            <h4 className="font-heading text-lg font-bold">Talk with Aanya</h4>
          </div>
          <div className="max-h-52 overflow-y-auto rounded-xl border border-[#C9A24B]/25 bg-black/[.03] dark:bg-white/[.03] p-3 space-y-2" aria-live="polite">
            {chatMessages.map((message, index) => (
              <div key={`${index}-${message.role}`} className={`max-w-[90%] rounded-xl px-3 py-2 text-sm ${message.role === 'md' ? 'ml-auto bg-[#47143D] text-white' : 'bg-[#C9A24B]/15'}`}>
                <span className="block text-[10px] uppercase tracking-wide opacity-65">{message.role === 'md' ? 'You' : 'Aanya'}</span>
                <span>{message.text}</span>
                {message.role === 'assistant' && (
                  <button
                    type="button"
                    onClick={() => speakAssistant(message.text)}
                    className="ml-2 inline-flex items-center rounded-md p-1 align-middle opacity-75 hover:opacity-100"
                    aria-label="Replay voice response"
                    title="Replay voice"
                  >
                    <Volume2 className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>
            ))}
          </div>
          {chatVoiceError && <p role="alert" className="text-xs text-[#8F2438] dark:text-[#EB6E82]">{chatVoiceError}</p>}
          {speechError && <p role="alert" className="text-xs text-[#8F2438] dark:text-[#EB6E82]">{speechError}</p>}
          <div className="flex gap-2">
            <button type="button" onClick={toggleChatMic} className={`px-3 py-2 rounded-xl border ${chatListening ? 'bg-[#8F2438] text-white' : 'border-[#C9A24B]'}`} aria-label={chatListening ? 'Stop conversation voice input' : 'Speak to Aanya'}>
              {chatListening ? <MicOff className="w-4 h-4" /> : <Mic className="w-4 h-4" />}
            </button>
            <input
              value={chatText}
              onChange={(event) => setChatText(event.target.value)}
              onKeyDown={(event) => event.key === 'Enter' && void sendChat()}
              maxLength={1000}
              placeholder='Ask "what is new today?" or "open Routes and show the latest route"'
              className="flex-1 min-w-0 px-3 py-2 rounded-xl border border-[#C9A24B]/45 bg-transparent text-sm"
              aria-label="Message Aanya"
            />
            <button type="button" onClick={() => void sendChat()} disabled={chatBusy || !chatText.trim()} className="bh-btn-primary px-4 py-2 text-sm font-semibold disabled:opacity-50">
              <Send className="w-4 h-4" />
            </button>
          </div>
          {chatBusy && <p className="text-xs opacity-70">Checking current company records…</p>}
        </section>

        <section className="mt-6 pt-5 border-t border-[#C9A24B]/30 space-y-3">
          <div className="flex items-center gap-2">
            <Mic className="w-4 h-4 text-[#C9A24B]" />
            <h4 className="font-heading text-lg font-bold">Secure voice command desk</h4>
          </div>
          <p className="text-xs opacity-75">
            Routine route and fleet actions run under your authenticated MD session. High-impact actions, including pausing or restarting autopilot, cancelling scheduled flights, and applying for a loan, require your MD password.
            Voice recognition transcribes speech only; it does not verify your identity.
          </p>
          <div className="flex gap-2">
            <button type="button" onClick={toggleCommandMic} className={`px-3 py-2 rounded-xl border ${listening ? 'bg-[#8F2438] text-white' : 'border-[#C9A24B]'}`} aria-label={listening ? 'Stop voice capture' : 'Start voice capture'}>
              {listening ? <MicOff className="w-4 h-4" /> : <Mic className="w-4 h-4" />}
            </button>
            <input
              value={commandText}
              onChange={(event) => setCommandText(event.target.value)}
              onKeyDown={(event) => event.key === 'Enter' && void previewCommand()}
              maxLength={500}
              placeholder='Try "start an international route" or "cancel all future scheduled flights"'
              className="flex-1 min-w-0 px-3 py-2 rounded-xl border border-[#C9A24B]/45 bg-transparent text-sm"
            />
            <button type="button" onClick={() => void previewCommand()} disabled={commandBusy || !commandText.trim()} className="bh-btn-primary px-4 py-2 text-sm font-semibold">
              {commandBusy ? 'Checking…' : 'Preview'}
            </button>
          </div>
          {commandPreview && (
            <div className="rounded-xl border border-[#C9A24B] bg-[#C9A24B]/10 p-4 space-y-3 text-sm">
              <div className="text-[11px] uppercase tracking-wider font-bold text-[#9C6B19]">Action preview · expires {new Date(commandPreview.expiresAt).toLocaleTimeString()}</div>
              <p>{commandPreview.summary}</p>
              <p className="text-xs opacity-75">{commandPreview.identityCheck}</p>
              {commandPreview.requiresPassword && (
                <label className="block text-xs font-semibold">
                  MD account password
                  <input type="password" autoComplete="current-password" value={mdPassword} onChange={(event) => setMdPassword(event.target.value)} className="w-full mt-1 px-3 py-2 rounded-lg border border-[#C9A24B]/50 bg-transparent" />
                </label>
              )}
              <button type="button" onClick={() => void confirmCommand()} disabled={commandBusy || (commandPreview.requiresPassword && !mdPassword)} className="bh-btn-primary px-4 py-2 text-sm font-semibold disabled:opacity-50">
                {commandBusy ? 'Executing…' : commandPreview.requiresPassword ? 'Verify password & execute' : 'Execute action'}
              </button>
            </div>
          )}
          {commandError && <p role="alert" className="text-xs text-[#8F2438] dark:text-[#EB6E82]">{commandError}</p>}
          {commandResult && <div role="status" className="rounded-xl border border-[#2D6A4F]/40 bg-[#2D6A4F]/10 p-3 text-sm">{commandResult}</div>}
        </section>
      </div>
    </div>
  );
};

export const VoiceBoardroomModal: React.FC<{
  open: boolean;
  onClose: () => void;
  agents: AgentItem[];
  onActionExecuted?: () => void;
}> = ({ open, onClose, agents, onActionExecuted }) => {
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [meeting, setMeeting] = useState<MeetingObj | null>(null);
  const [utterance, setUtterance] = useState('');
  const [repeatBack, setRepeatBack] = useState('');
  const [executedNote, setExecutedNote] = useState('');
  const [voiceEnabled, setVoiceEnabled] = useState(true);
  const [listening, setListening] = useState(false);
  const [busy, setBusy] = useState(false);
  const [speakingAgentId, setSpeakingAgentId] = useState<string | null>(null);
  const [meetingError, setMeetingError] = useState('');
  const [speechNotice, setSpeechNotice] = useState('');
  const transcriptRef = useRef<HTMLDivElement | null>(null);
  const activeSpeakerTileRef = useRef<HTMLDivElement | null>(null);
  const recognitionRef = useRef<VoiceRecognition | null>(null);
  const lastAgentRepliesRef = useRef<TranscriptEntry[]>([]);

  useEffect(() => {
    if (open && !meeting && agents.length > 0) {
      setSelectedIds(agents.map((agent) => agent.agentId));
    }
  }, [open, agents, meeting]);

  useEffect(() => {
    if (transcriptRef.current) {
      transcriptRef.current.scrollTop = transcriptRef.current.scrollHeight;
    }
  }, [meeting?.transcript.length]);

  useEffect(() => {
    activeSpeakerTileRef.current?.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'smooth' });
  }, [speakingAgentId]);

  useEffect(() => {
    if (open) return;
    recognitionRef.current?.stop();
    recognitionRef.current = null;
    setListening(false);
    setSpeakingAgentId(null);
    window.speechSynthesis?.cancel();
  }, [open]);

  useEffect(() => () => {
    recognitionRef.current?.stop();
    window.speechSynthesis?.cancel();
  }, []);

  if (!open) return null;

  const applyPreset = (ids: string[]) => {
    const valid = ids.filter((id) => agents.some((a) => a.agentId === id));
    if (valid.length > 0) setSelectedIds(valid);
  };

  const playReplies = (entries: TranscriptEntry[]) => {
    const agentEntries = entries.filter((entry) => entry.speakerId !== 'md-ceo');
    lastAgentRepliesRef.current = agentEntries;
    setSpeechNotice('');
    window.speechSynthesis?.resume();
    speakBoardroomSequence({
      entries: agentEntries,
      agents,
      enabled: voiceEnabled,
      onSpeakerStart: setSpeakingAgentId,
      onSpeechError: (speakerName, reason) => {
        setSpeechNotice(`Audio could not play for ${speakerName}: ${reason}. Try Replay audio or check your browser's voice settings.`);
      },
    });
  };

  const replayReplies = () => {
    window.speechSynthesis?.resume();
    playReplies(lastAgentRepliesRef.current);
  };

  const startMeeting = async () => {
    setBusy(true);
    setMeetingError('');
    setExecutedNote('');
    setRepeatBack('');
    setSpeechNotice('');
    window.speechSynthesis?.resume();
    try {
      const res = await apiPost<{ meeting: MeetingObj }>('/meetings/start', {
        title: 'MD Executive Boardroom Session',
        attendeeIds: selectedIds.length > 0 ? selectedIds : agents.map((agent) => agent.agentId),
      });
      setMeeting(res.meeting);
      playReplies(res.meeting.transcript.slice(-1));
    } catch (error) {
      setMeetingError(error instanceof Error ? error.message : 'The boardroom could not be started.');
    } finally {
      setBusy(false);
    }
  };

  const sendTurn = async (textOverride?: string) => {
    const text = (textOverride ?? utterance).trim();
    if (!text || !meeting || busy) return;
    setBusy(true);
    setMeetingError('');
    setUtterance('');
    setSpeakingAgentId('md-ceo');
    window.speechSynthesis?.resume();
    const previousTranscriptLength = meeting.transcript.length;
    try {
      const res = await apiPost<{
        meeting: MeetingObj;
        screenConfirmationRepeat?: string;
        executedActionSummary?: string;
      }>(`/meetings/${meeting._id}/turn`, {
        utterance: text,
      });
      setMeeting(res.meeting);
      setRepeatBack(res.screenConfirmationRepeat ?? '');
      if (res.executedActionSummary) {
        setExecutedNote(res.executedActionSummary);
        onActionExecuted?.();
      }
      const newAgentMsgs = res.meeting.transcript
        .slice(previousTranscriptLength)
        .filter((entry) => entry.speakerId !== 'md-ceo');
      playReplies(newAgentMsgs);
    } catch (error) {
      setSpeakingAgentId(null);
      setMeetingError(error instanceof Error ? error.message : 'Your boardroom turn could not be sent.');
    } finally {
      setBusy(false);
    }
  };

  const toggleVoiceMic = () => {
    if (listening) {
      recognitionRef.current?.stop();
      recognitionRef.current = null;
      setListening(false);
      return;
    }
    const speechWindow = window as Window & {
      SpeechRecognition?: VoiceRecognitionConstructor;
      webkitSpeechRecognition?: VoiceRecognitionConstructor;
    };
    const SpeechRec = speechWindow.SpeechRecognition ?? speechWindow.webkitSpeechRecognition;
    if (!SpeechRec) {
      setMeetingError('Live speech recognition is unavailable in this browser. Type your message and press Send instead.');
      return;
    }
    const rec = new SpeechRec();
    rec.lang = 'en-IN';
    rec.continuous = false;
    rec.interimResults = false;
    rec.onresult = (e: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => {
      const spoken = e.results[0]?.[0]?.transcript?.trim();
      if (spoken) {
        setUtterance(spoken);
        void sendTurn(spoken);
      }
      setListening(false);
    };
    rec.onerror = (event) => {
      setListening(false);
      setMeetingError(`Voice capture failed${event?.error ? ` (${event.error})` : ''}. You can still type your message.`);
    };
    rec.onend = () => {
      setListening(false);
      recognitionRef.current = null;
    };
    recognitionRef.current = rec;
    setMeetingError('');
    setListening(true);
    try {
      rec.start();
    } catch (error) {
      setListening(false);
      recognitionRef.current = null;
      setMeetingError(error instanceof Error ? error.message : 'The microphone could not be started.');
    }
  };

  const concludeAndSave = async () => {
    if (!meeting) return;
    try {
      await apiPost(`/meetings/${meeting._id}/conclude`, { confirmToInbox: true });
      recognitionRef.current?.stop();
      recognitionRef.current = null;
      window.speechSynthesis?.cancel();
      onActionExecuted?.();
      setMeeting(null);
      setSpeakingAgentId(null);
      setRepeatBack('');
      setExecutedNote('');
      setSpeechNotice('');
      onClose();
    } catch (error) {
      setMeetingError(error instanceof Error ? error.message : 'Meeting minutes could not be saved.');
    }
  };

  const pendingProposal = meeting?.contextState?.pendingProposal;
  const candidates = meeting?.contextState?.candidatesDiscussed ?? [];
  const activeSpeakerName = speakingAgentId === 'md-ceo'
    ? 'Managing Director (You)'
    : agents.find((agent) => agent.agentId === speakingAgentId)?.name ?? '';

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-xs p-4">
      <div className="w-full max-w-[1480px] h-[min(94vh,980px)] rounded-2xl overflow-hidden border border-white/10 bg-[#15131c] text-white shadow-2xl flex flex-col">
        <header className="shrink-0 flex items-center justify-between gap-3 px-5 py-3 border-b border-white/10 bg-[#1d1925]">
          <div className="min-w-0">
            <div className="flex items-center gap-2 text-[10px] uppercase tracking-[0.2em] text-[#D5B45A] font-bold">
              <Users className="w-4 h-4" /> Bharat Airlines · Boardroom
              {meeting && <span className="ml-1 rounded-full bg-rose-500/15 text-rose-300 px-2 py-0.5 tracking-wider">LIVE</span>}
            </div>
            <h3 className="mt-1 truncate font-heading text-lg sm:text-xl font-bold">
              {meeting ? meeting.title : 'Convene the executive board'}
            </h3>
          </div>
          {meeting && (
            <div className="flex items-center gap-2">
              <span className="hidden sm:inline text-xs text-white/55">{meeting.meetingCode} · {meeting.attendeeIds.length + 1} participants</span>
              <button
                type="button"
                onClick={() => {
                  const next = !voiceEnabled;
                  setVoiceEnabled(next);
                  if (!next) {
                    window.speechSynthesis?.cancel();
                    setSpeakingAgentId(null);
                  } else {
                    window.speechSynthesis?.resume();
                  }
                }}
                aria-label={voiceEnabled ? 'Mute meeting voices' : 'Enable meeting voices'}
                className="grid place-items-center h-10 w-10 rounded-xl border border-white/10 bg-white/5 hover:bg-white/10"
              >
                {voiceEnabled ? <Volume2 className="w-4 h-4 text-[#D5B45A]" /> : <VolumeX className="w-4 h-4" />}
              </button>
            </div>
          )}
          <button
            type="button"
            aria-label="Close boardroom"
            onClick={() => {
              recognitionRef.current?.stop();
              window.speechSynthesis?.cancel();
              setSpeakingAgentId(null);
              onClose();
            }}
            className="grid place-items-center h-9 w-9 rounded-lg text-white/60 hover:bg-white/10 hover:text-white"
          >
            <X className="w-5 h-5" />
          </button>
        </header>

        {!meeting ? (
          <div className="flex-1 min-h-0 overflow-y-auto p-5 sm:p-7 space-y-5">
            <div className="max-w-3xl">
              <p className="text-sm text-white/65">
                Invite everyone or select a focused group. Your MD assistant is always included. Each participant has a distinct illustrated portrait and voice profile; spoken audio uses the voices available in your browser.
              </p>
            </div>
            <div className="flex flex-wrap gap-2 text-xs">
              <button
                type="button"
                onClick={() => setSelectedIds(agents.map((agent) => agent.agentId))}
                className="rounded-full border border-[#D5B45A]/60 bg-[#D5B45A]/10 px-3 py-1.5 font-semibold hover:bg-[#D5B45A]/20"
              >
                All members ({agents.length})
              </button>
              <button type="button" onClick={() => applyPreset(['csuite-cfo', 'csuite-cco', 'csuite-cso', 'agent-bank'])} className="rounded-full border border-white/15 px-3 py-1.5 hover:bg-white/5">
                C-Suite + Bank
              </button>
              <button type="button" onClick={() => applyPreset(['csuite-cco', 'agent-route', 'agent-pricing', 'csuite-cfo', 'csuite-coo'])} className="rounded-full border border-white/15 px-3 py-1.5 hover:bg-white/5">
                Network &amp; Route
              </button>
              <button type="button" onClick={() => applyPreset(['csuite-cfo', 'agent-cashflow', 'agent-bank', 'agent-fuel', 'csuite-chro'])} className="rounded-full border border-white/15 px-3 py-1.5 hover:bg-white/5">
                Finance &amp; Funding
              </button>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-3">
              {agents.map((agent) => {
                const checked = selectedIds.includes(agent.agentId);
                return (
                  <label
                    key={agent.agentId}
                    className={`flex items-center gap-3 rounded-xl border p-3 cursor-pointer transition ${
                      checked ? 'border-[#D5B45A]/80 bg-[#D5B45A]/10' : 'border-white/10 bg-white/[0.03] hover:bg-white/[0.06]'
                    }`}
                  >
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() => setSelectedIds((previous) =>
                        previous.includes(agent.agentId)
                          ? previous.filter((id) => id !== agent.agentId)
                          : [...previous, agent.agentId]
                      )}
                      className="accent-[#D5B45A]"
                    />
                    <div className="h-12 w-12 shrink-0 overflow-hidden rounded-xl border border-white/10">
                      <GeneratedMemberPortrait name={agent.name} identity={agent.agentId} gender={agent.voiceProfile?.gender} />
                    </div>
                    <div className="min-w-0">
                      <div className="truncate text-sm font-semibold">{agent.name}</div>
                      <div className="truncate text-xs text-white/55">{agent.roleTitle}</div>
                    </div>
                  </label>
                );
              })}
            </div>
            {meetingError && <p role="alert" className="text-sm text-rose-300">{meetingError}</p>}
            <button
              type="button"
              onClick={() => void startMeeting()}
              disabled={busy || selectedIds.length === 0}
              className="rounded-xl bg-[#D5B45A] px-5 py-3 text-sm font-bold text-[#1d1925] hover:brightness-110 disabled:opacity-50"
            >
              {busy ? 'Connecting participants…' : `Join meeting · ${selectedIds.length} AI members`}
            </button>
          </div>
        ) : (
          <>
            <div className="flex-1 min-h-0 grid md:grid-cols-[minmax(0,1fr)_320px]">
              <section className="flex min-h-0 flex-col border-b border-white/10 md:border-b-0 md:border-r">
                <div className="shrink-0 flex items-center justify-between gap-3 px-4 py-3 border-b border-white/10">
                  <div className="min-w-0">
                    <div className="text-xs font-semibold text-white/80">Executive meeting · {meeting.attendeeIds.length + 1} participants</div>
                    <div aria-live="polite" className="mt-0.5 truncate text-xs text-emerald-300">
                      {activeSpeakerName ? `Speaking now · ${activeSpeakerName}` : listening ? 'Listening to the MD…' : busy ? 'Boardroom is preparing responses…' : 'Everyone is connected'}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={replayReplies}
                    disabled={lastAgentRepliesRef.current.length === 0 || !voiceEnabled}
                    className="shrink-0 inline-flex items-center gap-2 rounded-lg border border-white/10 bg-white/5 px-3 py-2 text-xs font-semibold hover:bg-white/10 disabled:opacity-40"
                  >
                    <RotateCcw className="h-3.5 w-3.5" /> Replay audio
                  </button>
                </div>

                <div className="flex-1 min-h-0 overflow-y-auto p-3 sm:p-4">
                  <div className="grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-4 gap-3">
                    <div ref={speakingAgentId === 'md-ceo' || listening ? activeSpeakerTileRef : null} className={`relative min-h-[145px] overflow-hidden rounded-xl border p-2 transition-all ${
                      speakingAgentId === 'md-ceo' || listening
                        ? 'border-emerald-400 bg-emerald-950/55 shadow-[0_0_22px_rgba(52,211,153,0.28)] ring-2 ring-emerald-400/70'
                        : 'border-white/10 bg-[#24212c]'
                    }`}>
                      <div className="absolute inset-2 bottom-10 overflow-hidden rounded-lg">
                        <GeneratedMemberPortrait name="Managing Director" identity="md-ceo" gender="M" />
                      </div>
                      <div className="absolute inset-x-2 bottom-2 flex items-center justify-between gap-1">
                        <span className="truncate text-xs font-semibold">You · MD</span>
                        <span className={`rounded-full px-2 py-0.5 text-[10px] ${listening || speakingAgentId === 'md-ceo' ? 'bg-emerald-400 text-emerald-950' : 'bg-white/10 text-white/60'}`}>
                          {listening ? 'Mic live' : speakingAgentId === 'md-ceo' ? 'Speaking' : 'Host'}
                        </span>
                      </div>
                    </div>
                    {meeting.attendeeIds.map((agentId) => {
                      const agent = agents.find((candidate) => candidate.agentId === agentId);
                      const name = agent?.name ?? agentId;
                      const isSpeaking = speakingAgentId === agentId;
                      return (
                        <div
                          key={agentId}
                          ref={isSpeaking ? activeSpeakerTileRef : null}
                          aria-label={`${name}${isSpeaking ? ', speaking now' : ''}`}
                          className={`relative min-h-[145px] overflow-hidden rounded-xl border p-2 transition-all ${
                            isSpeaking
                              ? 'border-emerald-400 bg-emerald-950/55 shadow-[0_0_22px_rgba(52,211,153,0.28)] ring-2 ring-emerald-400/70'
                              : 'border-white/10 bg-[#24212c]'
                          }`}
                        >
                          <div className="absolute inset-2 bottom-10 overflow-hidden rounded-lg">
                            <GeneratedMemberPortrait name={name} identity={agentId} gender={agent?.voiceProfile?.gender} />
                          </div>
                          <div className="absolute inset-x-2 bottom-2 flex items-center justify-between gap-1">
                            <span className="truncate text-xs font-semibold">{name}</span>
                            <span className={`rounded-full px-2 py-0.5 text-[10px] ${isSpeaking ? 'bg-emerald-400 text-emerald-950' : 'bg-white/10 text-white/60'}`}>
                              {isSpeaking ? 'Speaking' : 'AI'}
                            </span>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              </section>

              <aside className="flex min-h-0 flex-col bg-[#1b1822]">
                <div className="shrink-0 flex items-center justify-between px-4 py-3 border-b border-white/10">
                  <h4 className="text-sm font-bold">Live captions</h4>
                  <span className="text-[10px] uppercase tracking-wider text-white/45">Meeting transcript</span>
                </div>
                <div ref={transcriptRef} aria-live="polite" className="flex-1 min-h-0 overflow-y-auto space-y-3 p-3">
                  {meeting.transcript.slice(-12).map((entry, index) => {
                    const isMd = entry.speakerId === 'md-ceo';
                    const speaker = agents.find((agent) => agent.agentId === entry.speakerId);
                    return (
                      <article
                        key={`${entry.speakerId}-${index}`}
                        className={`rounded-xl border p-3 text-xs ${
                          speakingAgentId === entry.speakerId
                            ? 'border-emerald-400/70 bg-emerald-400/10'
                            : isMd ? 'border-[#D5B45A]/30 bg-[#D5B45A]/[0.06]' : 'border-white/10 bg-white/[0.03]'
                        }`}
                      >
                        <div className="mb-1.5 flex items-center gap-2">
                          <div className="h-7 w-7 shrink-0 overflow-hidden rounded-full">
                            <GeneratedMemberPortrait name={entry.speakerName} identity={entry.speakerId} gender={speaker?.voiceProfile?.gender ?? (isMd ? 'M' : undefined)} />
                          </div>
                          <div className="min-w-0">
                            <div className="truncate font-bold">{entry.speakerName}</div>
                            <div className="truncate text-[10px] text-white/45">{entry.speakerRole}</div>
                          </div>
                          {speakingAgentId === entry.speakerId && <span className="ml-auto shrink-0 text-[10px] font-bold text-emerald-300">SPEAKING</span>}
                          {entry.disagreesWith && <AlertTriangle className="ml-auto h-3.5 w-3.5 shrink-0 text-amber-300" aria-label={`Debates ${entry.disagreesWith}`} />}
                        </div>
                        <p className="leading-relaxed text-white/80">{entry.text}</p>
                      </article>
                    );
                  })}
                </div>

                {pendingProposal && (
                  <div className="shrink-0 border-t border-white/10 p-3">
                    <div className="mb-2 flex items-start gap-2 text-xs">
                      <Sparkles className="mt-0.5 h-4 w-4 shrink-0 text-[#D5B45A]" />
                      <span><strong className="text-[#D5B45A]">Active proposal:</strong> {pendingProposal.summary}</span>
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {candidates.length >= 2 ? candidates.map((candidate, index) => (
                        <button
                          key={candidate.routeCode}
                          type="button"
                          disabled={busy}
                          onClick={() => void sendTurn(`Okay I confirm Option ${index + 1} (${candidate.routeCode}) and proceed to work on it`)}
                          className="rounded-lg bg-[#D5B45A] px-2.5 py-1.5 text-[10px] font-bold text-[#1d1925] disabled:opacity-50"
                        >
                          Confirm {candidate.routeCode}
                        </button>
                      )) : (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void sendTurn('Okay I confirm the idea and proceed to work on that')}
                          className="rounded-lg bg-[#D5B45A] px-2.5 py-1.5 text-[10px] font-bold text-[#1d1925] disabled:opacity-50"
                        >
                          Confirm &amp; proceed
                        </button>
                      )}
                    </div>
                  </div>
                )}
              </aside>
            </div>

            <footer className="shrink-0 border-t border-white/10 bg-[#1d1925] px-3 py-3 sm:px-5">
              {(meetingError || speechNotice || executedNote || repeatBack) && (
                <div className="mb-2 space-y-1">
                  {meetingError && <p role="alert" className="text-xs text-rose-300">{meetingError}</p>}
                  {speechNotice && <p role="status" className="text-xs text-amber-200">{speechNotice}</p>}
                  {(executedNote || repeatBack) && (
                    <p role="status" className="flex items-center gap-2 text-xs text-emerald-300">
                      <CheckCircle2 className="h-3.5 w-3.5 shrink-0" /> {executedNote || repeatBack}
                    </p>
                  )}
                </div>
              )}
              <div className="mb-2 flex flex-wrap gap-1.5">
                {[
                  'Think about a new international route we should open',
                  'Should we dry-lease or buy an A320neo at current cash?',
                  'How should we fund from ₹0 without losing ownership?',
                ].map((prompt) => (
                  <button
                    key={prompt}
                    type="button"
                    disabled={busy}
                    onClick={() => void sendTurn(prompt)}
                    className="rounded-full border border-white/10 px-2.5 py-1 text-[10px] text-white/65 hover:border-[#D5B45A]/70 hover:text-white disabled:opacity-40"
                  >
                    {prompt}
                  </button>
                ))}
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={toggleVoiceMic}
                  disabled={busy}
                  aria-label={listening ? 'Stop speaking' : 'Speak to the board'}
                  className={`grid h-11 w-11 shrink-0 place-items-center rounded-full transition ${
                    listening ? 'bg-rose-500 text-white ring-4 ring-rose-500/20' : 'bg-white/10 text-white hover:bg-white/20'
                  } disabled:opacity-50`}
                >
                  {listening ? <MicOff className="h-5 w-5" /> : <Mic className="h-5 w-5" />}
                </button>
                <input
                  value={utterance}
                  onChange={(event) => setUtterance(event.target.value)}
                  onKeyDown={(event) => event.key === 'Enter' && void sendTurn()}
                  placeholder={listening ? 'Listening in Indian English…' : 'Speak to the board or type your question'}
                  aria-label="Your message to the board"
                  className="min-w-0 flex-1 rounded-xl border border-white/10 bg-black/20 px-3.5 py-3 text-sm text-white placeholder:text-white/35 focus:border-[#D5B45A]/60 focus:outline-none"
                />
                <button
                  type="button"
                  onClick={() => void sendTurn()}
                  disabled={busy || !utterance.trim()}
                  className="inline-flex h-11 shrink-0 items-center gap-2 rounded-xl bg-[#D5B45A] px-4 text-sm font-bold text-[#1d1925] hover:brightness-110 disabled:opacity-40"
                >
                  <Send className="h-4 w-4" /><span className="hidden sm:inline">{busy ? 'Thinking…' : 'Send'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => void concludeAndSave()}
                  disabled={busy}
                  aria-label="Save minutes and leave meeting"
                  title="Save minutes & leave"
                  className="grid h-11 w-11 shrink-0 place-items-center rounded-full bg-rose-600 text-white hover:bg-rose-500 disabled:opacity-40"
                >
                  <PhoneOff className="h-4 w-4" />
                </button>
              </div>
              <div className="mt-2 flex items-center justify-between gap-2 text-[10px] text-white/40">
                <span>MD voice input auto-submits; AI replies play one at a time and highlight the active speaker.</span>
                <span>{speakingAgentId ? 'Voice active' : voiceEnabled ? 'Voice enabled' : 'Muted'}</span>
              </div>
            </footer>
          </>
        )}
      </div>
    </div>
  );
};
