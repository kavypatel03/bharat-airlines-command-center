import React, { useState } from 'react';
import {
  TrendingUp,
  Plane,
  Users,
  Clock,
  AlertTriangle,
  CheckCircle2,
  XCircle,
  Edit3,
  EyeOff,
  Globe2,
  Sparkles,
  MessageSquareMore,
  Calculator,
  Rocket,
  RotateCcw,
  Landmark,
  UserPlus,
  Route as RouteIcon,
} from 'lucide-react';
import { LiveWorldMap } from '../components/LiveWorldMap.js';
import { ProvenanceBadge, TermTooltip, type DrilldownPayload } from '../components/AviationUi.js';
import { apiPost, formatINR } from '../api/client.js';
import { FlightCountdown, useSimulatedNow, type AirportTrackingItem, type RouteTrackingItem, type TrackedFlight } from '../components/FlightTracking.js';

interface OverviewProps {
  overview: {
    simState: {
      simTime: string;
      speedMode: string;
      activeHubs: string[];
      cashBalanceINR: number;
      minimumCashWarningINR: number;
      autopilotEnabled: boolean;
    };
    kpis: {
      cashBalanceINR: number;
      cashRunwayLow: boolean;
      flightsInAirCount: number;
      totalScheduledFlights: number;
      fleetCount: number;
      staffCount?: number;
      activeRoutesCount?: number;
      isStartupMode?: boolean;
      groundedCount: number;
      loadFactorPct: number;
      onTimePct: number;
      monthlyProfitINR: number;
      pendingInboxCount: number;
    };
    formulas: { loadFactor: string; onTime: string; monthlyProfit: string };
    pendingInboxPreview: Array<{
      _id: string;
      inboxCode: string;
      title: string;
      moduleSection: string;
      urgency: string;
      raisedByAgentName: string;
      summary: string;
      amountINR: number;
      bestCaseINR: number;
      expectedCaseINR: number;
      worstCaseINR: number;
      recommendation: string;
      whatNotToDo: string;
      risks: string[];
      ifWaitConsequence: string;
      actionType?: string;
      actionPayload?: { proposedPriceINR?: number };
    }>;
    recentWebBookings: Array<{
      pnr: string;
      flightNumber: string;
      routeCode: string;
      cabin: string;
      source: string;
      pricing: { totalAmountINR: number };
      celebration?: { hasCelebration: boolean };
      doorToDoor?: { enabled: boolean; pickupCity?: string };
      createdAt: string;
    }>;
  } | null;
  networkData: { airports: AirportTrackingItem[]; routes: RouteTrackingItem[]; flights: TrackedFlight[] };
  simpleMode: boolean;
  darkMode?: boolean;
  onDrilldown: (payload: DrilldownPayload) => void;
  onRefresh: () => void;
  onOpenBoardroom: () => void;
  onNavigate?: (nav: 'FLEET' | 'ROUTES' | 'CREW' | 'FINANCE') => void;
}

export const HomeCommandPage: React.FC<OverviewProps> = ({
  overview,
  networkData,
  simpleMode,
  darkMode = false,
  onDrilldown,
  onRefresh,
  onOpenBoardroom,
  onNavigate,
}) => {
  const [busyId, setBusyId] = useState<string | null>(null);
  const [noteInputs, setNoteInputs] = useState<Record<string, string>>({});
  const [modifiedFareInputs, setModifiedFareInputs] = useState<Record<string, string>>({});
  const [startupBusy, setStartupBusy] = useState(false);
  const [inboxFeedback, setInboxFeedback] = useState<{ ok: boolean; text: string } | null>(null);
  const simNow = useSimulatedNow(overview?.simState);

  if (!overview) return <div className="p-8 text-sm opacity-75">Loading Command Center telemetry...</div>;

  const { kpis, simState, pendingInboxPreview, recentWebBookings, formulas } = overview;
  const staffCount = kpis.staffCount ?? 0;
  const activeRoutesCount = kpis.activeRoutesCount ?? 0;
  const showLaunchpad = kpis.cashBalanceINR === 0 || kpis.fleetCount === 0 || staffCount === 0 || kpis.totalScheduledFlights === 0;
  const flightBoard = networkData.flights
    .filter((flight) => ['SCHEDULED', 'BOARDING', 'DELAYED', 'DEPARTED', 'IN_AIR', 'DIVERTED'].includes(flight.status))
    .sort((a, b) => {
      const aTime = new Date(['DEPARTED', 'IN_AIR', 'DIVERTED'].includes(a.status) ? a.estimatedArrival : a.estimatedDeparture).getTime();
      const bTime = new Date(['DEPARTED', 'IN_AIR', 'DIVERTED'].includes(b.status) ? b.estimatedArrival : b.estimatedDeparture).getTime();
      return aTime - bTime;
    })
    .slice(0, 8);

  const handleInboxAction = async (
    id: string,
    decision: 'APPROVED' | 'CHANGED' | 'REJECTED' | 'IGNORED',
    modifiedAmountINR?: number
  ) => {
    setBusyId(id);
    setInboxFeedback(null);
    try {
      const res = await apiPost<{
        item: unknown;
        executionSummary?: string;
        bankLoanStatus?: 'APPROVED' | 'APPROVED_HIGHER_RATE' | 'REJECTED';
      }>(`/inbox/${id}/respond`, { decision, mdNotes: noteInputs[id] || undefined, modifiedAmountINR });
      if (res.executionSummary) {
        setInboxFeedback({
          ok: res.bankLoanStatus !== 'REJECTED',
          text: res.executionSummary,
        });
      }
      onRefresh();
    } catch (err) {
      setInboxFeedback({ ok: false, text: (err as Error).message });
    } finally {
      setBusyId(null);
    }
  };

  const quickInjectSeedCapital = async () => {
    setStartupBusy(true);
    try {
      await apiPost('/finance/equity', {
        roundName: 'Founder Day-0 Seed Equity',
        instrument: 'SEED_CAPITAL',
        investorName: 'Promoter Family Office & Angel Aviation Fund',
        amountRaisedINR: 2500000000,
        equityDilutedPct: 100,
      });
      onRefresh();
    } finally {
      setStartupBusy(false);
    }
  };

  const resetWorld = async (mode: 'SCRATCH' | 'BENCHMARK') => {
    setStartupBusy(true);
    try {
      await apiPost('/sim/reset', { mode });
      onRefresh();
    } finally {
      setStartupBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Executive War-Room Header Banner */}
      <div className="bh-royal-banner p-6 flex flex-wrap items-center justify-between gap-4">
        <div>
          <div className="text-xs uppercase tracking-widest text-[#C9A24B] font-bold">
            Managing Director Executive War Room · {simState.speedMode} Clock
          </div>
          <h1 className="font-heading text-3xl sm:text-4xl font-bold mt-0.5">
            {kpis.isStartupMode ? 'Day-0 Startup Incorporation Cockpit' : 'Airline Command & Live Network Oversight'}
          </h1>
          <p className="text-xs opacity-85 mt-1">
            {kpis.isStartupMode
              ? 'Starting from zero. Autopilot will arrange simulated capital, lease a starter aircraft, recruit a qualified crew and prepare safe route service.'
              : 'Live airline operations, AI actions, finance and safety exceptions—under one executive view.'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 text-xs">
          <button
            onClick={() => void resetWorld('SCRATCH')}
            disabled={startupBusy}
            className="px-3 py-2 rounded-xl bg-white/10 hover:bg-white/20 border border-[#C9A24B]/45 font-semibold inline-flex items-center gap-1.5"
            title="Reset simulator cleanly back to ₹0 cash, 0 planes, and 0 staff"
          >
            <RotateCcw className="w-3.5 h-3.5 text-[#C9A24B]" /> Reset to ₹0 Scratch
          </button>
          <button
            onClick={() => void resetWorld('BENCHMARK')}
            disabled={startupBusy}
            className="px-3 py-2 rounded-xl bg-white/10 hover:bg-white/20 border border-[#C9A24B]/45 font-semibold"
            title="Optional: Load 6-aircraft mid-level benchmark airline scenario for comparative experiments"
          >
            Load Benchmark Preset
          </button>
          <button
            onClick={onOpenBoardroom}
            className="px-4 py-2 rounded-xl bg-[#C9A24B] text-[#2B0B24] font-bold inline-flex items-center gap-1.5 shadow-md hover:brightness-105 transition"
          >
            <MessageSquareMore className="w-4 h-4" /> Convene 26-Agent Boardroom
          </button>
        </div>
      </div>

      {/* Autonomous startup progress and intervention path */}
      {showLaunchpad && (
        <div className="bh-card p-5 sm:p-6 border-l-4 border-l-[#C9A24B] space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <div className="text-xs uppercase font-bold text-[#C9A24B] flex items-center gap-1.5">
                <Rocket className="w-4 h-4" /> Autonomous Startup Pipeline
              </div>
              <h2 className="font-heading text-2xl font-bold mt-0.5">
                {simState.autopilotEnabled ? 'AI team is preparing your airline' : 'Autopilot is paused'}
              </h2>
              <p className="text-xs opacity-75 mt-1">
                {simState.autopilotEnabled
                  ? 'Synthetic funding, procurement and recruitment stay inside the simulator. Dispatch remains blocked unless all crew and safety gates pass.'
                  : 'Resume autopilot to continue the automated funding, fleet, crew and route workflow; MD controls remain available.'}
              </p>
            </div>
            {kpis.cashBalanceINR === 0 && !simState.autopilotEnabled && (
              <button
                onClick={() => void quickInjectSeedCapital()}
                disabled={startupBusy}
                className="bh-btn-primary px-4 py-2 text-xs font-bold inline-flex items-center gap-1.5"
              >
                <Landmark className="w-3.5 h-3.5 text-[#C9A24B]" />
                {startupBusy ? 'Recording simulated equity...' : 'Manual override: add ₹250 Cr simulated equity'}
              </button>
            )}
          </div>

          <div className="grid grid-cols-1 md:grid-cols-4 gap-3 text-xs">
            <div className={`p-3.5 rounded-xl border ${kpis.cashBalanceINR > 0 ? 'bg-[#2D6A4F]/10 border-[#2D6A4F]/40' : 'border-[#C9A24B]/45 bg-black/[0.02]'}`}>
              <div className="font-bold flex items-center justify-between">
                <span>1. Simulated funding</span>
                {kpis.cashBalanceINR > 0 ? <CheckCircle2 className="w-4 h-4 text-[#2D6A4F]" /> : <span className="text-[#C9A24B]">₹0 Now</span>}
              </div>
              <p className="opacity-80 mt-1">{kpis.cashBalanceINR > 0 ? 'Cash ledger is funded and ready for bounded startup commitments.' : 'Autopilot assesses the approved synthetic funding pool and cash reserve.'}</p>
              <button onClick={() => onNavigate?.('FINANCE')} className="mt-2.5 text-[#C9A24B] font-bold hover:underline">
                Review Finance &amp; Equity →
              </button>
            </div>

            <div className={`p-3.5 rounded-xl border ${kpis.fleetCount > 0 ? 'bg-[#2D6A4F]/10 border-[#2D6A4F]/40' : 'border-[#C9A24B]/45 bg-black/[0.02]'}`}>
              <div className="font-bold flex items-center justify-between">
                <span>2. Fleet procurement</span>
                {kpis.fleetCount > 0 ? <CheckCircle2 className="w-4 h-4 text-[#2D6A4F]" /> : <span className="text-[#C9A24B]">0 Planes</span>}
              </div>
              <p className="opacity-80 mt-1">AI selects a startup lease within the equity cap and protects a working-cash reserve.</p>
              <button onClick={() => onNavigate?.('FLEET')} className="mt-2.5 text-[#C9A24B] font-bold hover:underline">
                Review Fleet →
              </button>
            </div>

            <div className={`p-3.5 rounded-xl border ${staffCount > 0 ? 'bg-[#2D6A4F]/10 border-[#2D6A4F]/40' : 'border-[#C9A24B]/45 bg-black/[0.02]'}`}>
              <div className="font-bold flex items-center justify-between">
                <span>3. Crew coverage</span>
                {staffCount > 0 ? <CheckCircle2 className="w-4 h-4 text-[#2D6A4F]" /> : <span className="text-[#C9A24B]">0 Staff</span>}
              </div>
              <p className="opacity-80 mt-1">Crew planning targets route hours, type ratings, licence/medical validity and cabin staffing.</p>
              <button onClick={() => onNavigate?.('CREW')} className="mt-2.5 text-[#C9A24B] font-bold hover:underline inline-flex items-center gap-1">
                <UserPlus className="w-3 h-3" /> Review Crew &amp; HR →
              </button>
            </div>

            <div className={`p-3.5 rounded-xl border ${kpis.totalScheduledFlights > 0 ? 'bg-[#2D6A4F]/10 border-[#2D6A4F]/40' : 'border-[#C9A24B]/45 bg-black/[0.02]'}`}>
              <div className="font-bold flex items-center justify-between">
                <span>4. Route &amp; schedule</span>
                {kpis.totalScheduledFlights > 0 ? <CheckCircle2 className="w-4 h-4 text-[#2D6A4F]" /> : <span className="text-[#C9A24B]">0 Flights</span>}
              </div>
              <p className="opacity-80 mt-1">ML ranks feasible routes, then schedules a rolling 7-day roster after safety, crew, demand and seat-quota checks pass. One flight leg is one sector; an out-and-back rotation is two sectors.</p>
              <button onClick={() => onNavigate?.('ROUTES')} className="mt-2.5 text-[#C9A24B] font-bold hover:underline inline-flex items-center gap-1">
                <RouteIcon className="w-3 h-3" /> Review Routes &amp; Schedule →
              </button>
            </div>
          </div>
        </div>
      )}

      {kpis.cashRunwayLow && (
        <div className="p-4 rounded-2xl bg-[#8F2438]/15 border border-[#8F2438]/40 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 text-sm">
            <AlertTriangle className="w-5 h-5 text-[#8F2438] dark:text-[#EB6E82] shrink-0" />
            <div>
              <strong>Cash Runway Warning:</strong> Cash balance ({formatINR(kpis.cashBalanceINR, true)}) is below safe minimum ({formatINR(simState.minimumCashWarningINR, true)}). {simState.autopilotEnabled ? 'Autopilot is checking capped synthetic funding capacity; review the finance ledger for each action.' : 'Autopilot is paused; visit Finance or resume automation.'}
            </div>
          </div>
        </div>
      )}

      {/* Home Glance KPI Grid (Every number clickable for Formula Drilldown!) */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6 gap-4">
        <button
          onClick={() =>
            onDrilldown({
              title: 'Daily Cash Balance',
              valueDisplay: formatINR(kpis.cashBalanceINR, true),
              formula: 'Opening Equity Capital + Cumulative Ticket/Loan/Sale Inflows − Cumulative Fuel/Lease/CapEx/Payroll Outflows',
              provenance: 'SIMULATED',
              notes: `Active Threshold: ${formatINR(simState.minimumCashWarningINR, true)}`,
            })
          }
          className="bh-card p-4 text-left border-l-4 border-l-[#C9A24B] hover:-translate-y-0.5 hover:shadow-xl transition"
        >
          <div className="text-xs opacity-75 flex items-center justify-between">
            <span>Cash Balance Today</span>
            <TrendingUp className="w-4 h-4 text-[#C9A24B]" />
          </div>
          <div className="text-2xl font-bold font-mono-code mt-1">{formatINR(kpis.cashBalanceINR, true)}</div>
          <div className="mt-2 flex items-center justify-between">
            <ProvenanceBadge type="SIMULATED" />
            <Calculator className="w-3.5 h-3.5 opacity-45" />
          </div>
        </button>

        <button
          onClick={() =>
            onDrilldown({
              title: 'Fleet & Workforce Size',
              valueDisplay: `${kpis.fleetCount} Planes · ${staffCount} Staff`,
              formula: `Delivered Fleet Count (${kpis.fleetCount}) · Active Workforce (${staffCount}) · Active Routes (${activeRoutesCount})`,
              provenance: 'SIMULATED',
            })
          }
          className="bh-card p-4 text-left border-l-4 border-l-[#47143D] hover:-translate-y-0.5 hover:shadow-xl transition"
        >
          <div className="text-xs opacity-75 flex items-center justify-between">
            <span>Fleet &amp; Flights In Air</span>
            <Plane className="w-4 h-4 text-[#C9A24B]" />
          </div>
          <div className="text-2xl font-bold font-mono-code mt-1">
            {kpis.fleetCount} Planes
          </div>
          <div className="text-[11px] opacity-75 mt-1">
            {kpis.flightsInAirCount} airborne / {kpis.totalScheduledFlights} flight legs in next 7 days · {staffCount} staff
          </div>
        </button>

        <button
          onClick={() =>
            onDrilldown({
              title: 'System Seat Load Factor (SLF)',
              valueDisplay: `${kpis.loadFactorPct}%`,
              formula: formulas.loadFactor,
              provenance: 'SIMULATED',
            })
          }
          className="bh-card p-4 text-left border-l-4 border-l-[#2D6A4F] hover:-translate-y-0.5 hover:shadow-xl transition"
        >
          <div className="text-xs opacity-75 flex items-center justify-between">
            <TermTooltip term="SLF">Load Factor</TermTooltip>
            <Users className="w-4 h-4 text-[#C9A24B]" />
          </div>
          <div className="text-2xl font-bold font-mono-code mt-1">{kpis.loadFactorPct}%</div>
          <div className="w-full h-1.5 rounded-full bg-black/10 dark:bg-white/10 mt-2 overflow-hidden">
            <div className="h-full bg-[#2D6A4F] dark:bg-[#58B987] rounded-full" style={{ width: `${kpis.loadFactorPct}%` }} />
          </div>
          <div className="text-[11px] opacity-75 mt-1 flex items-center justify-between">
            <span>Click to inspect math</span>
            <Calculator className="w-3.5 h-3.5 opacity-45" />
          </div>
        </button>

        <button
          onClick={() =>
            onDrilldown({
              title: 'On-Time Performance (OTP)',
              valueDisplay: `${kpis.onTimePct}%`,
              formula: formulas.onTime,
              provenance: 'SIMULATED',
            })
          }
          className="bh-card p-4 text-left border-l-4 border-l-[#C9A24B] hover:-translate-y-0.5 hover:shadow-xl transition"
        >
          <div className="text-xs opacity-75 flex items-center justify-between">
            <span>On-Time %</span>
            <Clock className="w-4 h-4 text-[#C9A24B]" />
          </div>
          <div className="text-2xl font-bold font-mono-code mt-1">{kpis.onTimePct}%</div>
          <div className="w-full h-1.5 rounded-full bg-black/10 dark:bg-white/10 mt-2 overflow-hidden">
            <div className="h-full bg-[#C9A24B] rounded-full" style={{ width: `${kpis.onTimePct}%` }} />
          </div>
          <div className="text-[11px] opacity-75 mt-1">DGCA ≤15 min standard</div>
        </button>

        <button
          onClick={() =>
            onDrilldown({
              title: 'Net Profit / Loss This Cycle',
              valueDisplay: formatINR(kpis.monthlyProfitINR, true),
              formula: formulas.monthlyProfit,
              provenance: 'SIMULATED',
            })
          }
          className="bh-card p-4 text-left border-l-4 border-l-[#58B987] hover:-translate-y-0.5 hover:shadow-xl transition"
        >
          <div className="text-xs opacity-75 flex items-center justify-between">
            <span>Operating P&amp;L</span>
            <Calculator className="w-3.5 h-3.5 opacity-55" />
          </div>
          <div className={`text-2xl font-bold font-mono-code mt-1 ${kpis.monthlyProfitINR >= 0 ? 'text-[#2D6A4F] dark:text-[#58B987]' : 'text-[#8F2438] dark:text-[#EB6E82]'}`}>
            {formatINR(kpis.monthlyProfitINR, true)}
          </div>
          <div className="text-[11px] opacity-75 mt-2">Revenue minus OpEx</div>
        </button>

        <div className="bh-royal-banner p-4 flex flex-col justify-between">
          <div className="text-xs text-[#C9A24B] font-bold uppercase tracking-wider">Exceptions &amp; MD Review</div>
          <div className="text-4xl font-bold font-mono-code text-[#F6E2A8]">{kpis.pendingInboxCount}</div>
          <div className="text-[11px] opacity-85">Safety stops, exceptions and manual reviews</div>
        </div>
      </div>

      {/* Live World CARTO Radar */}
      <div className="bh-card p-5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="font-heading text-2xl font-bold flex items-center gap-2">
              <Globe2 className="w-5 h-5 text-[#C9A24B]" /> Network &amp; Simulated Flight Tracking
            </h2>
            <p className="text-xs opacity-75">
              Active Hubs: {simState.activeHubs.length > 0 ? simState.activeHubs.join(', ') : 'None Launched Yet (Select hub upon scheduling Flight #1)'}
            </p>
          </div>
          <ProvenanceBadge type="SIMULATED" />
        </div>
        <LiveWorldMap
          airports={networkData.airports}
          routes={networkData.routes}
          flights={networkData.flights}
          activeHubs={simState.activeHubs}
          simClock={simState}
          darkMode={darkMode}
        />
      </div>

      <section className="bh-card p-5 space-y-3" aria-labelledby="flight-board-title">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 id="flight-board-title" className="font-heading text-xl font-bold">Upcoming &amp; Airborne Flights</h2>
            <p className="text-[11px] opacity-70">Each leg is one sector; return rotations use two. Countdown follows simulator time, while the header shows current wall-clock IST.</p>
          </div>
          <span className="rounded-full bg-[#47143D]/10 px-2.5 py-1 text-[10px] font-semibold">
            {flightBoard.filter((flight) => ['DEPARTED', 'IN_AIR', 'DIVERTED'].includes(flight.status)).length} airborne · {flightBoard.length} tracked
          </span>
        </div>
        {flightBoard.length === 0 ? (
          <div className="rounded-xl border border-dashed border-[var(--bh-border)] p-4 text-xs opacity-70">
            No active or scheduled flights are in the current tracking window.
          </div>
        ) : (
          <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-4">
            {flightBoard.map((flight) => (
              <article key={flight._id} className="rounded-xl border border-[var(--bh-border)] bg-[var(--bh-surface-muted)] p-3 space-y-1.5">
                <div className="flex items-center justify-between gap-2 text-xs">
                  <strong className="font-mono-code">{flight.flightNumber}</strong>
                  <span className="opacity-65">{flight.aircraftRegistration}</span>
                </div>
                <div className="text-xs font-semibold">{flight.originIata} → {flight.destinationIata}</div>
                <FlightCountdown flight={flight} simNow={simNow} compact />
                <div className="text-[10px] opacity-65">{flight.status.replace(/_/g, ' ')} · {flight.routeCode}</div>
              </article>
            ))}
          </div>
        )}
      </section>

      <div className="grid grid-cols-1 xl:grid-cols-3 gap-6">
        {/* Autopilot exception and MD review inbox */}
        <div className="xl:col-span-2 bh-card p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="font-heading text-2xl font-bold">Exceptions &amp; MD Review</h2>
              <p className="text-xs opacity-75">
                Routine simulator operations run within policy. Safety holds, unusual costs, compliance flags and MD overrides stay visible here.
              </p>
            </div>
            <button onClick={onOpenBoardroom} className="bh-btn-outline px-3.5 py-2 text-xs font-semibold">
              Ask Agents in Boardroom
            </button>
          </div>

          {inboxFeedback && (
            <div
              className={`p-3.5 rounded-xl border text-xs font-semibold flex items-center gap-2 ${
                inboxFeedback.ok
                  ? 'bg-[#2D6A4F]/15 border-[#2D6A4F]/45 text-[#2D6A4F] dark:text-[#58B987]'
                  : 'bg-[#8F2438]/15 border-[#8F2438]/45 text-[#8F2438] dark:text-[#EB6E82]'
              }`}
            >
              {inboxFeedback.ok ? <CheckCircle2 className="w-4 h-4 shrink-0" /> : <AlertTriangle className="w-4 h-4 shrink-0" />}
              <span>{inboxFeedback.text}</span>
            </div>
          )}

          {pendingInboxPreview.length === 0 ? (
            <div className="p-6 text-center text-sm opacity-75 border border-dashed border-[#C9A24B]/40 rounded-xl">
              All pending items resolved! Autonomous C-Suite officers are monitoring daily ops within your spending limits.
            </div>
          ) : (
            <div className="space-y-3.5">
              {pendingInboxPreview.map((item) => (
                <div key={item._id} className="p-4 rounded-2xl border border-[#C9A24B]/45 bg-black/[0.02] dark:bg-white/[0.03] space-y-2.5">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div>
                      <span className="inline-block px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-[#47143D] text-[#C9A24B] mr-2">
                        {item.urgency} · {item.moduleSection}
                      </span>
                      <span className="text-xs opacity-70">Raised by {item.raisedByAgentName}</span>
                      <h3 className="font-bold text-base mt-1">{item.title}</h3>
                    </div>
                    {item.amountINR > 0 && (
                      <div className="font-mono-code font-bold text-sm px-2.5 py-1 rounded-lg bg-[#C9A24B]/15 text-[#47143D] dark:text-[#C9A24B]">
                        {formatINR(item.amountINR, true)}
                      </div>
                    )}
                  </div>

                  <p className="text-sm opacity-90">{item.summary}</p>

                  {!simpleMode && item.actionType === 'FARE_REVIEW' && (
                    <div className="p-2.5 rounded-xl border border-[#C9A24B]/30 bg-[#C9A24B]/10 text-xs">
                      The model range is a fare estimate, not projected profit or booked revenue. No cash impact is assumed.
                    </div>
                  )}

                  {!simpleMode && item.actionType !== 'FARE_REVIEW' && (
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 text-xs">
                      <div className="p-2.5 rounded-xl bg-[#2D6A4F]/10 border border-[#2D6A4F]/25">
                        <span className="opacity-70 block">Best Case Impact</span>
                        <strong className="font-mono-code text-[#2D6A4F] dark:text-[#58B987]">{formatINR(item.bestCaseINR, true)}</strong>
                      </div>
                      <div className="p-2.5 rounded-xl bg-[#C9A24B]/10 border border-[#C9A24B]/30">
                        <span className="opacity-70 block">Expected Case</span>
                        <strong className="font-mono-code">{formatINR(item.expectedCaseINR, true)}</strong>
                      </div>
                      <div className="p-2.5 rounded-xl bg-[#8F2438]/10 border border-[#8F2438]/25">
                        <span className="opacity-70 block">Worst Case Downside</span>
                        <strong className="font-mono-code text-[#8F2438] dark:text-[#EB6E82]">{formatINR(item.worstCaseINR, true)}</strong>
                      </div>
                    </div>
                  )}

                  <div className="text-xs space-y-1 opacity-85">
                    <div><strong className="text-[#C9A24B]">AI Recommends:</strong> {item.recommendation}</div>
                    <div><strong>What Not To Do:</strong> {item.whatNotToDo}</div>
                    <div><strong>If You Wait:</strong> {item.ifWaitConsequence}</div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 pt-2">
                    {item.actionType === 'FARE_REVIEW' && (
                      <label className="min-w-[190px] flex-1 text-[11px] font-semibold">
                        Your fare (INR) for Change
                        <input
                          type="number"
                          min="1"
                          step="1"
                          value={modifiedFareInputs[item._id] ?? String(item.actionPayload?.proposedPriceINR ?? '')}
                          onChange={(e) =>
                            setModifiedFareInputs((prev) => ({ ...prev, [item._id]: e.target.value }))
                          }
                          className="mt-1 w-full px-3 py-2 rounded-xl border border-[#C9A24B]/35 bg-transparent text-xs"
                        />
                      </label>
                    )}
                    <input
                      value={noteInputs[item._id] ?? ''}
                      onChange={(e) => setNoteInputs((prev) => ({ ...prev, [item._id]: e.target.value }))}
                      placeholder="Optional MD instruction / modification note..."
                      className="flex-1 min-w-[180px] px-3 py-2 rounded-xl border border-[#C9A24B]/35 bg-transparent text-xs"
                    />
                    <button
                      disabled={busyId === item._id}
                      onClick={() => void handleInboxAction(item._id, 'APPROVED')}
                      className="bh-btn-primary px-3.5 py-2 text-xs font-semibold inline-flex items-center gap-1"
                    >
                      <CheckCircle2 className="w-3.5 h-3.5 text-[#C9A24B]" /> Do It / Approve
                    </button>
                    <button
                      disabled={
                        busyId === item._id ||
                        (item.actionType === 'FARE_REVIEW' &&
                          (!Number.isFinite(Number(modifiedFareInputs[item._id] ?? item.actionPayload?.proposedPriceINR)) ||
                            Number(modifiedFareInputs[item._id] ?? item.actionPayload?.proposedPriceINR) <= 0 ||
                            Number(modifiedFareInputs[item._id] ?? item.actionPayload?.proposedPriceINR) ===
                              item.actionPayload?.proposedPriceINR))
                      }
                      onClick={() =>
                        void handleInboxAction(
                          item._id,
                          'CHANGED',
                          item.actionType === 'FARE_REVIEW'
                            ? Number(modifiedFareInputs[item._id] ?? item.actionPayload?.proposedPriceINR)
                            : undefined
                        )
                      }
                      className="bh-btn-outline px-3 py-2 text-xs font-semibold inline-flex items-center gap-1"
                    >
                      <Edit3 className="w-3.5 h-3.5" /> Change It
                    </button>
                    <button
                      disabled={busyId === item._id}
                      onClick={() => void handleInboxAction(item._id, 'REJECTED')}
                      className="px-3 py-2 text-xs font-semibold rounded-xl border border-[#8F2438]/40 text-[#8F2438] dark:text-[#EB6E82] inline-flex items-center gap-1"
                    >
                      <XCircle className="w-3.5 h-3.5" /> Reject
                    </button>
                    <button
                      disabled={busyId === item._id}
                      onClick={() => void handleInboxAction(item._id, 'IGNORED')}
                      className="px-3 py-2 text-xs opacity-70 hover:opacity-100 inline-flex items-center gap-1"
                    >
                      <EyeOff className="w-3.5 h-3.5" /> Ignore
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Live Customer Website Bookings Feed */}
        <div className="bh-card p-5 space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="font-heading text-2xl font-bold">Live Website Bookings</h2>
            <span className="inline-flex items-center gap-1 text-[10px] font-bold px-2.5 py-0.5 rounded-full bg-[#2D6A4F]/15 text-[#2D6A4F] dark:text-[#58B987]">
              ● LIVE SYNC
            </span>
          </div>
          <p className="text-xs opacity-75">
            Tickets booked in the separate Customer Web app stream into the Command Center via REST + SSE.
          </p>
          <div className="space-y-2.5 max-h-[460px] overflow-y-auto pr-1">
            {recentWebBookings.length === 0 ? (
              <div className="p-4 text-xs opacity-70 border border-dashed border-[#C9A24B]/30 rounded-xl">
                No website bookings yet. Launch your first route schedule and book a trip in Customer Web (port 5174) to see live arrival here!
              </div>
            ) : (
              recentWebBookings.map((b) => (
                <div key={b.pnr} className="p-3.5 rounded-xl border border-[#C9A24B]/35 bg-black/[0.02] dark:bg-white/[0.03] text-xs space-y-1">
                  <div className="flex items-center justify-between font-bold">
                    <span className="font-mono-code text-[#47143D] dark:text-[#C9A24B]">{b.pnr} · {b.flightNumber}</span>
                    <span className="font-mono-code">{formatINR(b.pricing.totalAmountINR)}</span>
                  </div>
                  <div className="opacity-80">{b.routeCode} · {b.cabin} ({b.source})</div>
                  {b.celebration?.hasCelebration && (
                    <div className="inline-flex items-center gap-1 text-[10px] font-semibold px-2 py-0.5 rounded-full bg-[#C9A24B]/20 text-[#9C6B19] dark:text-[#E8B954]">
                      <Sparkles className="w-3 h-3" /> Birthday/Anniv Cake &amp; Crew Alert Loaded
                    </div>
                  )}
                  {b.doorToDoor?.enabled && (
                    <div className="text-[11px] opacity-75">Door-to-Door from {b.doorToDoor.pickupCity || 'City'}</div>
                  )}
                </div>
              ))
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
