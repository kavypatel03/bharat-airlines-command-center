import React, { useEffect, useState } from 'react';
import { Radio, CloudFog, Utensils, ShieldAlert, Bot, Camera, History } from 'lucide-react';
import { apiGet, apiPost, formatINR } from '../api/client.js';
import { FlightCountdown, useSimulatedNow, type SimClock, type TrackedFlight } from '../components/FlightTracking.js';

interface ControlRoomData {
  flights: Array<TrackedFlight & {
    turnaround: { gate: string; totalMinutesElapsed: number; targetTurnaroundMin: number; steps: Array<{ name: string; status: string }> };
    catering: { catererName: string; qualityTier: string; mealsOrdered: number; celebrationCakesLoaded: number };
  }>;
  simClock: SimClock;
  airports: Array<{
    iata: string;
    city: string;
    weatherProfile: { currentCondition: string; visibilityMeters: number; windKnots: number; tempCelsius: number; delayRiskPct: number };
    gseInventory: { pushbackTugs: number; baggageTrucks: number; passengerStairs: number; cateringTrucks: number };
  }>;
  safetyLogs: Array<{ eventCode: string; aircraftRegistration: string; category: string; severity: string; description: string }>;
  careCases: Array<{ caseCode: string; flightNumber: string; applicableLaw: string; compensationINR: number; status: string; notes: string }>;
  caterers: Array<{ name: string; hubIata: string; qualityTier: string; costPerMealINR: number; foodSafetyRating: number; passengerFeedbackScore: number }>;
}

interface MlModelMetrics {
  source: string;
  models: {
    customer_choice?: {
      logistic_regression_accuracy?: number;
      samples_trained?: number;
      provenance?: string;
    };
    route_hub_scorer?: {
      xgboost_mae_lf_pct?: number;
      samples_trained?: number;
    };
    dynamic_pricing?: {
      ridge_mae_multiplier?: number;
    };
  };
}

export const OperationsAndReportsPages: React.FC<{
  activeSection: 'OPERATIONS' | 'REPORTS';
  onRefreshGlobal: () => void;
  flights: TrackedFlight[];
  simClock?: SimClock;
}> = ({
  activeSection,
  onRefreshGlobal,
  flights: trackedFlights,
  simClock,
}) => {
  const [ops, setOps] = useState<ControlRoomData | null>(null);
  const [agents, setAgents] = useState<
    Array<{
      agentId: string;
      name: string;
      roleTitle: string;
      tier: string;
      department?: string;
      lastActivitySummary: string;
      activityLog?: Array<{
        timestamp: string;
        action: string;
        reason: string;
        autonomousExecuted: boolean;
        amountINR?: number;
      }>;
    }>
  >([]);
  const [cycleBusy, setCycleBusy] = useState(false);
  const [cycleMessage, setCycleMessage] = useState('');
  const [ledger, setLedger] = useState<Array<{ entryNumber: number; simDate: string; section: string; subSection: string; actorName: string; amountINR: number; reason: string; mdDecision: string }>>([]);
  const [snapshots, setSnapshots] = useState<Array<{ name: string; simTime: string; cashBalanceINR: number; fleetCount: number; activeHubs: string[]; loadFactorPct: number }>>([]);
  const [snapName, setSnapName] = useState('Baseline 3-Hub Strategy');
  const [limits, setLimits] = useState<Record<string, number>>({});
  const [mlMetrics, setMlMetrics] = useState<MlModelMetrics | null>(null);
  const [eventFlightId, setEventFlightId] = useState('');
  const [eventType, setEventType] = useState('GO_AROUND');
  const simNow = useSimulatedNow(simClock ?? ops?.simClock);

  const loadOps = async () => {
    const d = await apiGet<ControlRoomData>('/operations/control-room');
    setOps(d);
    if (!eventFlightId && d.flights[0]) setEventFlightId(d.flights[0]._id);
  };

  const loadReports = async () => {
    const [ag, led, sn, st, ml] = await Promise.all([
      apiGet<{ agents: typeof agents }>('/agents'),
      apiGet<{ entries: typeof ledger }>('/sim/ledger'),
      apiGet<{ snapshots: typeof snapshots }>('/sim/snapshots'),
      apiGet<{ agentSpendingLimits: Record<string, number> }>('/sim/settings'),
      apiGet<MlModelMetrics>('/ml/metrics'),
    ]);
    setAgents(ag.agents);
    setLedger(led.entries);
    setSnapshots(sn.snapshots);
    setLimits(st.agentSpendingLimits ?? {});
    setMlMetrics(ml);
  };

  useEffect(() => {
    if (activeSection === 'OPERATIONS') void loadOps();
    else void loadReports();
  }, [activeSection]);

  const triggerEvent = async () => {
    if (!eventFlightId) return;
    await apiPost('/operations/trigger-event', { flightId: eventFlightId, eventType });
    await loadOps();
    onRefreshGlobal();
  };

  const syncOpenWeather = async () => {
    await apiPost('/operations/weather/sync', {});
    await loadOps();
  };

  const saveSnapshot = async () => {
    await apiPost('/sim/snapshots', { name: snapName, notes: '5-10 Year Simulator Research Checkpoint' });
    await loadReports();
  };

  const runAgentsNow = async () => {
    setCycleBusy(true);
    setCycleMessage('');
    try {
      const res = await apiPost<{
        report: { updatedCount: number; autonomousActionsExecuted: number; highlights: string[] };
        agents: typeof agents;
      }>('/agents/run-cycle', {});
      setAgents(res.agents);
      setCycleMessage(
        `${res.report.updatedCount} AI officers reviewed simulator telemetry. No fares, cash balances, or airworthiness records were changed automatically. ${res.report.highlights[0] ?? ''}`
      );
      await loadReports();
      onRefreshGlobal();
    } finally {
      setCycleBusy(false);
    }
  };

  if (activeSection === 'OPERATIONS' && ops) {
    const displayedFlights = trackedFlights.length > 0 ? trackedFlights : ops.flights;
    return (
      <div className="space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="font-heading text-3xl font-bold">Operations Control Room, Turnaround &amp; Safety</h1>
            <p className="text-xs opacity-75">Safety always beats profit. Simulated flight countdowns, gate turnaround clocks, weather delays, rare events &amp; catering.</p>
          </div>
          <button onClick={syncOpenWeather} className="bh-btn-outline px-4 py-2 text-xs font-semibold inline-flex items-center gap-1.5">
            <CloudFog className="w-4 h-4 text-[#C9A24B]" /> Sync Live Open-Meteo Weather
          </button>
        </div>

        <div className="bh-card p-5 space-y-3 text-xs">
          <div className="font-bold text-sm flex items-center gap-2"><Radio className="w-4 h-4 text-[#C9A24B]" /> Rare Operational &amp; Weather Event Simulator</div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <select value={eventFlightId} onChange={(e) => setEventFlightId(e.target.value)} className="p-2.5 rounded-xl border border-[#C9A24B]/40 bg-transparent">
              {displayedFlights.slice(0, 15).map((f) => (
                <option key={f._id} value={f._id} className="text-black">{f.flightNumber} ({f.routeCode} · {f.aircraftRegistration})</option>
              ))}
            </select>
            <select value={eventType} onChange={(e) => setEventType(e.target.value)} className="p-2.5 rounded-xl border border-[#C9A24B]/40 bg-transparent">
              {['GO_AROUND', 'BIRD_STRIKE', 'MEDICAL_EMERGENCY', 'TECH_FAULT', 'WEATHER_DELAY', 'ATC_HOLD', 'RUNWAY_CLOSURE', 'SECURITY_ALERT', 'LOST_BAGGAGE'].map((ev) => (
                <option key={ev} value={ev} className="text-black">{ev}</option>
              ))}
            </select>
            <button onClick={triggerEvent} className="bh-btn-primary font-semibold py-2.5">Simulate Event &amp; Delay Chain</button>
          </div>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
          <div className="bh-card p-5 space-y-3 text-xs">
            <h2 className="font-heading text-xl font-bold">Live Flights &amp; 10-Step Gate Turnaround Clock</h2>
            <div className="space-y-2.5 max-h-96 overflow-y-auto pr-1">
              {displayedFlights.slice(0, 12).map((f) => (
                <div key={f._id} className="p-3 rounded-xl border border-[#C9A24B]/30 space-y-1">
                  <div className="flex justify-between font-bold">
                    <span>{f.flightNumber} ({f.routeCode}) · {f.aircraftRegistration}</span>
                    <span className={f.status === 'DELAYED' ? 'text-[#8F2438]' : 'text-[#2D6A4F]'}>{f.status} {f.delayMinutes > 0 ? `+${f.delayMinutes}m` : ''}</span>
                  </div>
                  <FlightCountdown flight={f} simNow={simNow} />
                  {f.delayReason && <div className="text-[#8F2438] dark:text-[#EB6E82]">{f.delayReason}</div>}
                  <div className="opacity-75">Gate {f.turnaround?.gate} · Turnaround {f.turnaround?.totalMinutesElapsed ?? 0}/{f.turnaround?.targetTurnaroundMin ?? 65}m · Catering: {f.catering?.catererName} ({f.catering?.mealsOrdered} meals, 🎂 {f.catering?.celebrationCakesLoaded})</div>
                </div>
              ))}
            </div>
          </div>

          <div className="space-y-5">
            <div className="bh-card p-5 space-y-2 text-xs">
              <h2 className="font-heading text-xl font-bold flex items-center gap-2"><Utensils className="w-5 h-5 text-[#C9A24B]" /> Airline Caterers &amp; Quality Tiers</h2>
              {ops.caterers.map((c) => (
                <div key={c.name} className="p-2.5 rounded-xl bg-black/5 dark:bg-white/5 flex justify-between">
                  <div>
                    <div className="font-bold">{c.name} ({c.hubIata})</div>
                    <div>Tier: {c.qualityTier.replace(/_/g, ' ')} · Safety {c.foodSafetyRating}/100 · Feedback {c.passengerFeedbackScore}/5</div>
                  </div>
                  <div className="font-mono-code font-bold">{formatINR(c.costPerMealINR)}/meal</div>
                </div>
              ))}
            </div>

            <div className="bh-card p-5 space-y-2 text-xs">
              <h2 className="font-heading text-xl font-bold flex items-center gap-2"><ShieldAlert className="w-5 h-5 text-[#C9A24B]" /> Safety Log &amp; Passenger Care Desk</h2>
              {ops.safetyLogs.slice(0, 4).map((s) => (
                <div key={s.eventCode} className="p-2 rounded-lg bg-[#8F2438]/10 border border-[#8F2438]/30">
                  <strong>{s.aircraftRegistration} [{s.severity}]</strong>: {s.description}
                </div>
              ))}
              {ops.careCases.slice(0, 4).map((c) => (
                <div key={c.caseCode} className="p-2 rounded-lg bg-black/5 dark:bg-white/5">
                  <strong>{c.caseCode} ({c.applicableLaw})</strong>: {c.flightNumber} · Care Comp {formatINR(c.compensationINR)}
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <h1 className="font-heading text-3xl font-bold">AI Team Activity, Research Snapshots &amp; Immutable Audit Accounts</h1>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        <div className="bh-card p-5 space-y-3 text-xs">
          <h2 className="font-heading text-xl font-bold flex items-center gap-2"><Camera className="w-5 h-5 text-[#C9A24B]" /> 5–10 Year Research Snapshots</h2>
          <div className="flex gap-2">
            <input value={snapName} onChange={(e) => setSnapName(e.target.value)} className="flex-1 p-2 rounded-xl border border-[#C9A24B]/40 bg-transparent" />
            <button onClick={saveSnapshot} className="bh-btn-primary px-4 py-2 font-semibold">Save Snapshot</button>
          </div>
          {snapshots.map((sn, i) => (
            <div key={i} className="p-2.5 rounded-xl bg-black/5 dark:bg-white/5 flex justify-between">
              <div><strong>{sn.name}</strong> ({sn.activeHubs.join('-')}, {sn.fleetCount} planes)</div>
              <div className="font-mono-code">{formatINR(sn.cashBalanceINR, true)} · {sn.loadFactorPct}% LF</div>
            </div>
          ))}
        </div>

        <div className="bh-card p-5 space-y-3 text-xs">
          <h2 className="font-heading text-xl font-bold">Autonomous Agent Spending Limits (MD Governance)</h2>
          <div className="grid grid-cols-2 gap-2">
            {Object.entries(limits).map(([k, v]) => (
              <div key={k} className="p-2.5 rounded-xl bg-black/5 dark:bg-white/5">
                <div className="opacity-70">{k}</div>
                <div className="font-mono-code font-bold">{formatINR(v, true)}</div>
              </div>
            ))}
          </div>
        </div>
      </div>

      <div className="bh-card p-5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="font-heading text-xl font-bold flex items-center gap-2"><Bot className="w-5 h-5 text-[#C9A24B]" /> All 26 Autonomous AI Agents &amp; C-Suite Officers</h2>
            <p className="text-xs opacity-75">Agents review live simulator state on scheduled pulses. Advice is logged; MD approval and qualified engineering sign-off remain required for consequential actions.</p>
          </div>
          <button
            onClick={() => void runAgentsNow()}
            disabled={cycleBusy}
            className="bh-btn-primary px-4 py-2 text-xs font-semibold inline-flex items-center gap-1.5"
          >
            <Bot className="w-3.5 h-3.5 text-[#C9A24B]" />
            {cycleBusy ? 'Reviewing live telemetry...' : 'Run AI review cycle'}
          </button>
        </div>

        {cycleMessage && (
          <div className="p-3 rounded-xl bg-[#2D6A4F]/15 border border-[#2D6A4F]/40 text-xs font-semibold text-[#2D6A4F] dark:text-[#58B987]">
            {cycleMessage}
          </div>
        )}

        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3">
          <div className="rounded-xl border border-[#C9A24B]/35 bg-black/[0.02] dark:bg-white/[0.03] p-3">
            <div className="text-[10px] uppercase tracking-wider opacity-65">Model data</div>
            <div className="mt-1 font-semibold">Simulated benchmark</div>
            <div className="mt-1 text-[10px] opacity-70">{mlMetrics?.source.replace(/_/g, ' ') ?? 'Metrics unavailable'}</div>
          </div>
          <div className="rounded-xl border border-[#C9A24B]/35 bg-black/[0.02] dark:bg-white/[0.03] p-3">
            <div className="text-[10px] uppercase tracking-wider opacity-65">Customer choice</div>
            <div className="mt-1 font-semibold">
              {mlMetrics?.models.customer_choice?.logistic_regression_accuracy !== undefined
                ? `${(mlMetrics.models.customer_choice.logistic_regression_accuracy * 100).toFixed(1)}% benchmark accuracy`
                : 'Not available'}
            </div>
            <div className="mt-1 text-[10px] opacity-70">
              {mlMetrics?.models.customer_choice?.samples_trained?.toLocaleString() ?? '—'} synthetic training rows
            </div>
          </div>
          <div className="rounded-xl border border-[#C9A24B]/35 bg-black/[0.02] dark:bg-white/[0.03] p-3">
            <div className="text-[10px] uppercase tracking-wider opacity-65">Route / hub model</div>
            <div className="mt-1 font-semibold">
              {mlMetrics?.models.route_hub_scorer?.xgboost_mae_lf_pct !== undefined
                ? `${mlMetrics.models.route_hub_scorer.xgboost_mae_lf_pct.toFixed(2)} pt. benchmark MAE`
                : 'Not available'}
            </div>
            <div className="mt-1 text-[10px] opacity-70">Synthetic load-factor estimate, not live demand</div>
          </div>
          <div className="rounded-xl border border-[#C9A24B]/35 bg-black/[0.02] dark:bg-white/[0.03] p-3">
            <div className="text-[10px] uppercase tracking-wider opacity-65">Pricing model</div>
            <div className="mt-1 font-semibold">
              {mlMetrics?.models.dynamic_pricing?.ridge_mae_multiplier !== undefined
                ? `${mlMetrics.models.dynamic_pricing.ridge_mae_multiplier.toFixed(3)} multiplier MAE`
                : 'Not available'}
            </div>
            <div className="mt-1 text-[10px] opacity-70">A model benchmark is not a market-price feed</div>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 text-xs">
          {agents.map((ag) => {
            const latestLog = ag.activityLog && ag.activityLog.length > 0 ? ag.activityLog[ag.activityLog.length - 1] : null;
            return (
              <div key={ag.agentId} className="p-3.5 rounded-xl border border-[#C9A24B]/30 space-y-1.5">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="font-bold text-[#47143D] dark:text-[#C9A24B]">{ag.name}</div>
                    <div className="font-semibold opacity-85">{ag.roleTitle}</div>
                  </div>
                  <span className="px-2 py-0.5 rounded-full bg-[#47143D]/10 dark:bg-white/10 text-[10px] font-semibold shrink-0">
                    {ag.department ?? ag.tier}
                  </span>
                </div>
                <div className="opacity-85 leading-relaxed">{ag.lastActivitySummary}</div>
                {latestLog && (
                  <div className="pt-1.5 border-t border-[#C9A24B]/20 text-[10px] opacity-75 flex items-center justify-between gap-2">
                    <span className="font-semibold truncate">{latestLog.action}</span>
                    <span className="shrink-0">
                      {latestLog.autonomousExecuted ? 'AUTO' : 'REVIEW'} · {new Date(latestLog.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                    </span>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>

      <div className="bh-card p-5 space-y-3 text-xs">
        <div className="flex items-center justify-between">
          <h2 className="font-heading text-xl font-bold flex items-center gap-2"><History className="w-5 h-5 text-[#C9A24B]" /> Permanent Append-Only Accounting &amp; Decision History</h2>
          <a href="/api/v1/sim/ledger?format=csv" className="bh-btn-outline px-3 py-1.5 font-semibold">Export Full CSV</a>
        </div>
        <div className="space-y-1.5 max-h-72 overflow-y-auto">
          {ledger.slice(0, 40).map((e) => (
            <div key={e.entryNumber} className="p-2.5 rounded-lg border border-[#C9A24B]/20 flex justify-between gap-3">
              <div>
                <span className="font-mono-code font-bold mr-2">#{e.entryNumber}</span>
                <span className="font-semibold mr-2">[{e.section}/{e.subSection}]</span>
                <span>{e.reason}</span>
              </div>
              <div className="font-mono-code font-bold shrink-0">{formatINR(e.amountINR, true)}</div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
};
