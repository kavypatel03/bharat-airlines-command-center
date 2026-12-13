import React, { useEffect, useRef, useState } from 'react';
import { Mic, MicOff, Volume2, VolumeX, X, Users, CheckCircle2, AlertTriangle, Sparkles, Send } from 'lucide-react';
import { apiGet, apiPost } from '../api/client.js';

interface BriefingData {
  assistantName: string;
  waitingForYou: string;
  urgentNow: string;
  recommendedNext: string;
  safeToIgnore: string;
  spokenSummary: string;
}

interface AgentItem {
  agentId: string;
  name: string;
  roleTitle: string;
  tier: string;
  voiceProfile: { pitch: number; rate: number };
}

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

export function speakText(text: string, pitch = 1.0, rate = 1.0) {
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) return;
  window.speechSynthesis.cancel();
  const utter = new SpeechSynthesisUtterance(text);
  utter.pitch = pitch;
  utter.rate = rate;
  window.speechSynthesis.speak(utter);
}

export const PersonalAssistantModal: React.FC<{ open: boolean; onClose: () => void }> = ({ open, onClose }) => {
  const [data, setData] = useState<BriefingData | null>(null);
  const [loading, setLoading] = useState(false);

  React.useEffect(() => {
    if (!open) return;
    setLoading(true);
    apiGet<BriefingData>('/assistant/briefing')
      .then((d) => setData(d))
      .finally(() => setLoading(false));
  }, [open]);

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 backdrop-blur-xs p-4">
      <div className="bh-card max-w-2xl w-full p-6 relative">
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
              onClick={() => speakText(data.spokenSummary, 1.12, 1.0)}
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
        ) : null}
      </div>
    </div>
  );
};

function speakSequence(
  items: Array<{ text: string; pitch: number; rate: number }>,
  enabled: boolean
) {
  if (!enabled || typeof window === 'undefined' || !('speechSynthesis' in window) || items.length === 0) return;
  window.speechSynthesis.cancel();
  let idx = 0;
  const playNext = () => {
    if (idx >= items.length) return;
    const item = items[idx++];
    const utter = new SpeechSynthesisUtterance(item.text);
    utter.pitch = item.pitch;
    utter.rate = item.rate;
    utter.onend = playNext;
    window.speechSynthesis.speak(utter);
  };
  playNext();
}

export const VoiceBoardroomModal: React.FC<{
  open: boolean;
  onClose: () => void;
  agents: AgentItem[];
  onActionExecuted?: () => void;
}> = ({ open, onClose, agents, onActionExecuted }) => {
  const [selectedIds, setSelectedIds] = useState<string[]>(['csuite-cfo', 'csuite-cco', 'csuite-cso', 'agent-bank']);
  const [meeting, setMeeting] = useState<MeetingObj | null>(null);
  const [utterance, setUtterance] = useState('');
  const [repeatBack, setRepeatBack] = useState('');
  const [executedNote, setExecutedNote] = useState('');
  const [voiceEnabled, setVoiceEnabled] = useState(true);
  const [listening, setListening] = useState(false);
  const [busy, setBusy] = useState(false);
  const transcriptRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (transcriptRef.current) {
      transcriptRef.current.scrollTop = transcriptRef.current.scrollHeight;
    }
  }, [meeting?.transcript.length]);

  if (!open) return null;

  const applyPreset = (ids: string[]) => {
    const valid = ids.filter((id) => agents.some((a) => a.agentId === id));
    if (valid.length > 0) setSelectedIds(valid);
  };

  const startMeeting = async () => {
    setBusy(true);
    setExecutedNote('');
    setRepeatBack('');
    try {
      const res = await apiPost<{ meeting: MeetingObj }>('/meetings/start', {
        title: 'MD Executive Boardroom Session',
        attendeeIds: selectedIds,
      });
      setMeeting(res.meeting);
    } finally {
      setBusy(false);
    }
  };

  const sendTurn = async (textOverride?: string) => {
    const text = (textOverride ?? utterance).trim();
    if (!text || !meeting || busy) return;
    setBusy(true);
    if (!textOverride) setUtterance('');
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
      const newAgentMsgs = res.meeting.transcript.slice(-selectedIds.length).filter((t) => t.speakerId !== 'md-ceo');
      speakSequence(
        newAgentMsgs.slice(0, 3).map((reply) => {
          const ag = agents.find((a) => a.agentId === reply.speakerId);
          return {
            text: `${reply.speakerName.split(' ')[0]} says: ${reply.text}`,
            pitch: ag?.voiceProfile?.pitch ?? 1.0,
            rate: ag?.voiceProfile?.rate ?? 1.0,
          };
        }),
        voiceEnabled
      );
    } finally {
      setBusy(false);
    }
  };

  const toggleVoiceMic = () => {
    const SpeechRec =
      (window as unknown as { SpeechRecognition?: new () => unknown; webkitSpeechRecognition?: new () => unknown }).SpeechRecognition ||
      (window as unknown as { webkitSpeechRecognition?: new () => unknown }).webkitSpeechRecognition;
    if (!SpeechRec) {
      alert('Browser voice recognition unavailable in this context — type your command in the box below.');
      return;
    }
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const rec = new (SpeechRec as any)();
    rec.lang = 'en-IN';
    rec.onresult = (e: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => {
      const spoken = e.results[0][0].transcript;
      setUtterance(spoken);
      setListening(false);
    };
    rec.onerror = () => setListening(false);
    rec.onend = () => setListening(false);
    setListening(true);
    rec.start();
  };

  const concludeAndSave = async () => {
    if (!meeting) return;
    await apiPost(`/meetings/${meeting._id}/conclude`, { confirmToInbox: true });
    window.speechSynthesis?.cancel();
    onActionExecuted?.();
    setMeeting(null);
    setRepeatBack('');
    setExecutedNote('');
    onClose();
  };

  const pendingProposal = meeting?.contextState?.pendingProposal;
  const candidates = meeting?.contextState?.candidatesDiscussed ?? [];

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-xs p-4">
      <div className="bh-card max-w-4xl w-full p-6 max-h-[90vh] flex flex-col relative">
        <div className="flex items-center justify-between gap-2 mb-3 pr-8">
          <div>
            <div className="flex items-center gap-2 text-xs uppercase tracking-widest text-[#C9A24B] font-semibold">
              <Users className="w-4 h-4" /> Interactive AI Boardroom · Live Debate &amp; Execution
            </div>
            <h3 className="font-heading text-2xl font-bold">
              {meeting ? meeting.title : 'Select AI Officers & Bank to Convene'}
            </h3>
          </div>
          {meeting && (
            <button
              onClick={() => {
                const next = !voiceEnabled;
                setVoiceEnabled(next);
                if (!next) window.speechSynthesis?.cancel();
              }}
              className="bh-btn-outline px-3 py-1.5 text-xs font-semibold inline-flex items-center gap-1.5"
            >
              {voiceEnabled ? <Volume2 className="w-3.5 h-3.5 text-[#C9A24B]" /> : <VolumeX className="w-3.5 h-3.5" />}
              {voiceEnabled ? 'Voice On' : 'Muted'}
            </button>
          )}
        </div>
        <button onClick={() => { window.speechSynthesis?.cancel(); onClose(); }} className="absolute top-4 right-4 p-1.5 rounded-lg hover:bg-black/10">
          <X className="w-5 h-5" />
        </button>

        {!meeting ? (
          <div className="space-y-4">
            <div className="flex flex-wrap gap-2 text-xs">
              <button
                type="button"
                onClick={() => applyPreset(['csuite-cfo', 'csuite-cco', 'csuite-cso', 'agent-bank'])}
                className="px-3 py-1 rounded-full border border-[#C9A24B]/50 hover:bg-[#47143D]/15 font-semibold"
              >
                C-Suite + Bank
              </button>
              <button
                type="button"
                onClick={() => applyPreset(['csuite-cco', 'agent-route', 'agent-pricing', 'csuite-cfo', 'csuite-coo'])}
                className="px-3 py-1 rounded-full border border-[#C9A24B]/50 hover:bg-[#47143D]/15 font-semibold"
              >
                Network &amp; Route Pitch
              </button>
              <button
                type="button"
                onClick={() => applyPreset(['csuite-cfo', 'agent-cashflow', 'agent-bank', 'agent-fuel', 'csuite-chro'])}
                className="px-3 py-1 rounded-full border border-[#C9A24B]/50 hover:bg-[#47143D]/15 font-semibold"
              >
                Finance &amp; Funding Desk
              </button>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 max-h-64 overflow-y-auto pr-1">
              {agents.map((ag) => {
                const checked = selectedIds.includes(ag.agentId);
                return (
                  <label
                    key={ag.agentId}
                    className={`flex items-center gap-2.5 p-2.5 rounded-xl border cursor-pointer text-sm ${
                      checked ? 'border-[#C9A24B] bg-[#47143D]/10' : 'border-[#E3D6BA] dark:border-[#57214C]'
                    }`}
                  >
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() =>
                        setSelectedIds((prev) => (prev.includes(ag.agentId) ? prev.filter((x) => x !== ag.agentId) : [...prev, ag.agentId]))
                      }
                    />
                    <div>
                      <div className="font-semibold">{ag.name}</div>
                      <div className="text-xs opacity-70">{ag.roleTitle}</div>
                    </div>
                  </label>
                );
              })}
            </div>
            <button onClick={startMeeting} disabled={busy || selectedIds.length === 0} className="bh-btn-primary px-5 py-2.5 text-sm font-semibold">
              {busy ? 'Convening Boardroom...' : `Start Boardroom (${selectedIds.length} Attendees)`}
            </button>
          </div>
        ) : (
          <div className="flex-1 flex flex-col min-h-0 space-y-3">
            <div ref={transcriptRef} className="flex-1 overflow-y-auto space-y-2.5 pr-1 max-h-[42vh]">
              {meeting.transcript.map((t, idx) => (
                <div
                  key={idx}
                  className={`p-3 rounded-xl border text-sm ${
                    t.speakerId === 'md-ceo'
                      ? 'bg-[#47143D] text-white border-[#C9A24B]'
                      : 'bg-black/5 dark:bg-white/5 border-[#C9A24B]/30'
                  }`}
                >
                  <div className="flex items-center justify-between text-xs mb-1 gap-2 flex-wrap">
                    <span className="font-bold text-[#C9A24B]">{t.speakerName} · {t.speakerRole}</span>
                    {t.disagreesWith && (
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-[#9C6B19]/20 text-[#9C6B19] dark:text-[#E8B954] text-[10px] font-semibold">
                        <AlertTriangle className="w-3 h-3" /> Debates {t.disagreesWith}
                      </span>
                    )}
                  </div>
                  <p className="leading-relaxed">{t.text}</p>
                </div>
              ))}
            </div>

            {pendingProposal && (
              <div className="p-3 rounded-xl bg-[#47143D]/12 dark:bg-[#47143D]/45 border border-[#C9A24B] text-xs flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Sparkles className="w-4 h-4 text-[#C9A24B] shrink-0" />
                  <span>
                    <strong className="text-[#C9A24B]">Active Proposal:</strong> {pendingProposal.summary}
                  </span>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {candidates.length >= 2 ? (
                    candidates.map((c, idx) => (
                      <button
                        key={c.routeCode}
                        type="button"
                        disabled={busy}
                        onClick={() => void sendTurn(`Okay I confirm Option ${idx + 1} (${c.routeCode}) and proceed to work on it`)}
                        className="bh-btn-primary px-3 py-1.5 text-[11px] font-semibold"
                      >
                        Confirm Option {idx + 1}: {c.routeCode}
                      </button>
                    ))
                  ) : (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void sendTurn('Okay I confirm the idea and proceed to work on that')}
                      className="bh-btn-primary px-3 py-1.5 text-[11px] font-semibold"
                    >
                      Confirm &amp; Proceed Now
                    </button>
                  )}
                </div>
              </div>
            )}

            {(executedNote || repeatBack) && (
              <div className="p-3 rounded-xl bg-[#2D6A4F]/15 border border-[#2D6A4F]/40 text-xs flex items-center gap-2">
                <CheckCircle2 className="w-4 h-4 text-[#2D6A4F] shrink-0" />
                <span>{executedNote || repeatBack}</span>
              </div>
            )}

            <div className="flex flex-wrap gap-1.5 text-[11px]">
              {[
                'Think about a new international route we should open',
                'Should we dry-lease or buy an A320neo at current cash?',
                'How should we fund from ₹0 without losing ownership?',
                'Okay I confirm the idea and proceed to work on that',
              ].map((prompt) => (
                <button
                  key={prompt}
                  type="button"
                  disabled={busy}
                  onClick={() => void sendTurn(prompt)}
                  className="px-2.5 py-1 rounded-full border border-[#C9A24B]/35 hover:border-[#C9A24B] hover:bg-[#47143D]/10 transition text-left"
                >
                  {prompt}
                </button>
              ))}
            </div>

            <div className="flex gap-2">
              <button
                onClick={toggleVoiceMic}
                className={`px-3 py-2 rounded-xl border ${listening ? 'bg-[#8F2438] text-white' : 'border-[#C9A24B]'}`}
                title="Speak command via free browser speech recognition"
              >
                {listening ? <MicOff className="w-4 h-4" /> : <Mic className="w-4 h-4" />}
              </button>
              <input
                value={utterance}
                onChange={(e) => setUtterance(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && void sendTurn()}
                placeholder='Ask "think about a new route", challenge CFO, or say "confirm and proceed to work on that"...'
                className="flex-1 px-3.5 py-2 rounded-xl border border-[#C9A24B]/40 bg-transparent text-sm"
              />
              <button onClick={() => void sendTurn()} disabled={busy || !utterance.trim()} className="bh-btn-primary px-4 py-2 text-sm font-semibold inline-flex items-center gap-1.5">
                <Send className="w-3.5 h-3.5" /> {busy ? 'Thinking...' : 'Ask / Speak'}
              </button>
            </div>

            <div className="flex items-center justify-between pt-2 border-t border-[#C9A24B]/25">
              <span className="text-xs opacity-75">Debate freely — confirm a proposal when ready so teams persist routes &amp; workplans immediately.</span>
              <button onClick={concludeAndSave} className="bh-btn-outline px-4 py-2 text-xs font-semibold">
                Save Minutes &amp; Close
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
