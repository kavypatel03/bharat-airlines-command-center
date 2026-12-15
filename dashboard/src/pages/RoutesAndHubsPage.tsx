import React, { useEffect, useState } from 'react';
import { Calendar, Compass, Layers, ArrowRightLeft, AlertTriangle, CheckCircle2 } from 'lucide-react';
import { apiGet, apiPost, formatINR } from '../api/client.js';
import { TermTooltip } from '../components/AviationUi.js';
import { FlightCountdown, useSimulatedNow, type SimClock, type TrackedFlight } from '../components/FlightTracking.js';

interface RouteRow {
  _id: string;
  routeCode: string;
  originIata: string;
  destinationIata: string;
  distanceKm: number;
  outboundFlightTimeMin: number;
  bankWave: string;
  isDomesticFeeder: boolean;
  competitors: Array<{ airline: string; flightNumber: string; departureTimeLocal: string; fareMinINR: number; aircraft: string }>;
  partnerInterlineOptions: Array<{ partnerAirline: string; partnerRoute: string; partnerAddonFareINR: number }>;
  baseFaresINR: { economy: number; premiumEconomy: number; business: number };
}

interface HubScore {
  iata: string;
  city: string;
  isActiveHub: boolean;
  freeSlotsPerHour: number;
  landingFeeWidebodyINR: number;
  weatherRisk: string;
  examplePairings: string;
  scores: { localDemandScore: number; connectingDemandScore: number; slotAndCostScore: number; totalScore: number };
}

interface AdvisorSuggestion {
  odPair: string;
  dailyPaxMarket: number;
  recommendedHub: string;
  score: number;
  detourPct: number;
  totalJourneyHours: number;
  proposedBharatFareINR: number;
  competitorAvgFareINR: number;
  bestCaseMonthlyMarginINR: number;
  worstCaseMonthlyMarginINR: number;
  reasoning: string;
}

export const RoutesAndHubsPage: React.FC<{
  initialTab: 'ROUTES' | 'HUBS';
  onRefreshGlobal: () => void;
  simClock?: SimClock;
}> = ({ initialTab, onRefreshGlobal, simClock: liveClock }) => {
  const [tab, setTab] = useState<'ROUTES' | 'HUBS' | 'ADVISOR' | 'TRANSIT'>(initialTab);
  const [routes, setRoutes] = useState<RouteRow[]>([]);
  const [templateRoutes, setTemplateRoutes] = useState<RouteRow[]>([]);
  const [hubScores, setHubScores] = useState<HubScore[]>([]);
  const [activeHubs, setActiveHubs] = useState<string[]>(['DEL', 'BOM', 'BLR']);
  const [suggestions, setSuggestions] = useState<AdvisorSuggestion[]>([]);
  const [banks, setBanks] = useState<Record<string, TrackedFlight[]>>({});
  const [scheduleClock, setScheduleClock] = useState<SimClock>();
  const [fleet, setFleet] = useState<Array<{ _id: string; registration: string; modelCode: string; status: string }>>([]);
  const [schedForm, setSchedForm] = useState({ flightNumber: 'BH915', routeId: '', aircraftId: '', depIso: '2026-12-15T22:00:00Z', bankWave: 'NIGHT_INTL_BANK' });
  const [schedNotice, setSchedNotice] = useState<{ ok: boolean; text: string } | null>(null);
  const [connQuery, setConnQuery] = useState({ origin: 'FRA', dest: 'DEL' });
  const [connections, setConnections] = useState<Array<{ itinerary: string; mctMinutes: number; transitVisaNote: string; layoverTier: { tier: string; benefit: string }; bundledOneTicketFareINR: number; directCompetitorEstimateINR: number }>>([]);
  const simNow = useSimulatedNow(liveClock ?? scheduleClock);

  const loadAll = async () => {
    const [rData, hData, advData, schData, fData] = await Promise.all([
      apiGet<{ routes: RouteRow[]; templateRoutes?: RouteRow[]; activeHubs: string[] }>('/routes'),
      apiGet<{ hubScores: HubScore[]; activeHubs: string[] }>('/routes/hubs/scores'),
      apiGet<{ suggestions: AdvisorSuggestion[] }>('/routes/advisor'),
      apiGet<{ banks: typeof banks; simClock: SimClock }>('/routes/schedule'),
      apiGet<{ fleet: typeof fleet }>('/fleet'),
    ]);
    setRoutes(rData.routes);
    setTemplateRoutes(rData.templateRoutes ?? []);
    setHubScores(hData.hubScores);
    setActiveHubs(hData.activeHubs);
    setSuggestions(advData.suggestions);
    setBanks(schData.banks);
    setScheduleClock(schData.simClock);
    setFleet(fData.fleet);
    setSchedForm((p) => ({
      ...p,
      routeId: rData.routes.some((r) => r._id === p.routeId) ? p.routeId : (rData.routes[0]?._id ?? ''),
      aircraftId: fData.fleet.some((f) => f._id === p.aircraftId) ? p.aircraftId : (fData.fleet[0]?._id ?? ''),
    }));
  };

  const activateRoute = async (routeId: string, routeCode: string) => {
    setSchedNotice(null);
    try {
      await apiPost(`/routes/${routeId}/activate`, {});
      setSchedNotice({ ok: true, text: `Activated route ${routeCode}. You can now assign an aircraft and add flight slots.` });
      await loadAll();
      onRefreshGlobal();
    } catch (err) {
      setSchedNotice({ ok: false, text: (err as Error).message });
    }
  };

  useEffect(() => {
    setTab(initialTab);
  }, [initialTab]);

  useEffect(() => {
    void loadAll();
  }, []);

  const createScheduledFlight = async () => {
    setSchedNotice(null);
    try {
      await apiPost('/routes/schedule/create', {
        flightNumber: schedForm.flightNumber,
        routeId: schedForm.routeId,
        aircraftId: schedForm.aircraftId,
        scheduledDepartureIso: schedForm.depIso,
        bankWave: schedForm.bankWave,
      });
      setSchedNotice({ ok: true, text: `Flight ${schedForm.flightNumber} passed all Safety, Range, Curfew, Slot & Crew checks and entered Timetable!` });
      await loadAll();
      onRefreshGlobal();
    } catch (err) {
      setSchedNotice({ ok: false, text: (err as Error).message });
    }
  };

  const toggleHub = async (iata: string) => {
    const next = activeHubs.includes(iata) ? activeHubs.filter((h) => h !== iata) : [...activeHubs, iata];
    if (next.length < 1 || next.length > 3) {
      setSchedNotice({ ok: false, text: 'Hub rule: select 1 to 3 primary international hubs.' });
      return;
    }
    try {
      const res = await apiPost<{ activeHubs: string[] }>('/routes/hubs/change', { activeHubs: next });
      setActiveHubs(res.activeHubs);
      setSchedNotice({ ok: true, text: `Updated active hubs to ${res.activeHubs.join(', ')}` });
      await loadAll();
    } catch (err) {
      setSchedNotice({ ok: false, text: (err as Error).message });
    }
  };

  const searchConnections = async () => {
    const res = await apiGet<{ connections: typeof connections }>(`/routes/connections?origin=${connQuery.origin}&destination=${connQuery.dest}`);
    setConnections(res.connections);
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-heading text-3xl font-bold">Routes, Schedule &amp; Hub Strategy</h1>
          <p className="text-xs opacity-75">Hourly competitor comparisons, bank scheduling waves, hub scoring, detour checks &amp; one-ticket transit.</p>
        </div>
        <div className="flex flex-wrap gap-2">
          {(['ROUTES', 'HUBS', 'ADVISOR', 'TRANSIT'] as const).map((t) => (
            <button key={t} onClick={() => setTab(t)} className={`px-3.5 py-2 rounded-xl text-xs font-semibold ${tab === t ? 'bh-btn-primary' : 'bh-btn-outline'}`}>
              {t === 'ROUTES' ? 'Routes & Timetable' : t === 'HUBS' ? 'Hub Scorer & Banks' : t === 'ADVISOR' ? 'AI Route Advisor' : 'One-Ticket Transit'}
            </button>
          ))}
        </div>
      </div>

      {schedNotice && (
        <div className={`p-3.5 rounded-xl border text-xs flex items-center gap-2 ${schedNotice.ok ? 'bg-[#2D6A4F]/15 border-[#2D6A4F]/40' : 'bg-[#8F2438]/15 border-[#8F2438]/40'}`}>
          {schedNotice.ok ? <CheckCircle2 className="w-4 h-4 text-[#2D6A4F]" /> : <AlertTriangle className="w-4 h-4 text-[#8F2438]" />}
          <span>{schedNotice.text}</span>
        </div>
      )}

      {tab === 'ROUTES' && (
        <div className="space-y-6">
          <div className="bh-card p-5 space-y-3">
            <h2 className="font-heading text-xl font-bold flex items-center gap-2">
              <Calendar className="w-5 h-5 text-[#C9A24B]" /> Schedule Builder (With Automatic Safety, Range, Curfew &amp; Turnaround Validation)
            </h2>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3 text-xs">
              <input value={schedForm.flightNumber} onChange={(e) => setSchedForm((p) => ({ ...p, flightNumber: e.target.value }))} placeholder="Flight No (BH915)" className="p-2.5 rounded-xl border border-[#C9A24B]/40 bg-transparent" />
              <select value={schedForm.routeId} onChange={(e) => setSchedForm((p) => ({ ...p, routeId: e.target.value }))} className="p-2.5 rounded-xl border border-[#C9A24B]/40 bg-transparent">
                {routes.length === 0 ? (
                  <option value="" className="text-black">0 Active Routes (Activate a route below)</option>
                ) : (
                  routes.map((r) => <option key={r._id} value={r._id} className="text-black">{r.routeCode} ({r.distanceKm} km)</option>)
                )}
              </select>
              <select value={schedForm.aircraftId} onChange={(e) => setSchedForm((p) => ({ ...p, aircraftId: e.target.value }))} className="p-2.5 rounded-xl border border-[#C9A24B]/40 bg-transparent">
                {fleet.length === 0 ? (
                  <option value="" className="text-black">0 Aircraft Yet (Order in Fleet Showroom)</option>
                ) : (
                  fleet.map((f) => <option key={f._id} value={f._id} className="text-black">{f.registration} · {f.modelCode} ({f.status})</option>)
                )}
              </select>
              <select value={schedForm.bankWave} onChange={(e) => setSchedForm((p) => ({ ...p, bankWave: e.target.value }))} className="p-2.5 rounded-xl border border-[#C9A24B]/40 bg-transparent">
                <option value="MORNING_BANK" className="text-black">Morning Hub Bank</option>
                <option value="MIDDAY_BANK" className="text-black">Midday Hub Bank</option>
                <option value="NIGHT_INTL_BANK" className="text-black">Night Intl Hub Bank</option>
              </select>
              <button onClick={createScheduledFlight} disabled={fleet.length === 0 || routes.length === 0} className="bh-btn-primary py-2.5 font-semibold disabled:opacity-50">Validate &amp; Add Slot</button>
            </div>
          </div>

          {routes.length === 0 ? (
            <div className="bh-card p-6 text-xs space-y-2">
              <div className="font-heading text-lg font-bold">No Active Routes Currently</div>
              <p className="opacity-75">Your airline has 0 active routes right now. Activate a corridor below or launch one from AI Route Advisor / Boardroom.</p>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {routes.map((r) => (
                <div key={r._id} className="bh-card p-5 space-y-2 text-xs">
                  <div className="flex items-center justify-between">
                    <span className="font-heading text-xl font-bold">{r.routeCode}</span>
                    <span className="px-2 py-0.5 rounded-full bg-[#47143D]/10 font-semibold">{r.isDomesticFeeder ? 'Domestic Hub Feeder' : 'International Trunk'}</span>
                  </div>
                  <div className="opacity-80">{r.distanceKm} km · {(r.outboundFlightTimeMin / 60).toFixed(1)}h block · Bank: {r.bankWave}</div>
                  <div className="font-mono-code">Economy Base: {formatINR(r.baseFaresINR.economy)} · Biz: {formatINR(r.baseFaresINR.business)}</div>
                  <div className="pt-2 border-t border-[#C9A24B]/20">
                    <strong className="text-[#C9A24B]">Hourly Competitors:</strong>{' '}
                    {r.competitors.map((c) => `${c.airline} ${c.flightNumber} @ ${c.departureTimeLocal} (${formatINR(c.fareMinINR)})`).join(' · ') || 'None'}
                  </div>
                </div>
              ))}
            </div>
          )}

          {templateRoutes.length > 0 && (
            <div className="bh-card p-5 space-y-3 text-xs">
              <h3 className="font-heading text-lg font-bold">Available Corridor Templates ({templateRoutes.length} Inactive)</h3>
              <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                {templateRoutes.map((r) => (
                  <div key={r._id} className="p-3.5 rounded-xl border border-[#C9A24B]/30 flex items-center justify-between gap-2">
                    <div>
                      <div className="font-bold">{r.routeCode}</div>
                      <div className="opacity-75">{r.distanceKm} km · {(r.outboundFlightTimeMin / 60).toFixed(1)}h</div>
                    </div>
                    <button onClick={() => activateRoute(r._id, r.routeCode)} className="bh-btn-outline px-3 py-1.5 font-semibold">Activate</button>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {tab === 'HUBS' && (
        <div className="space-y-6">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {hubScores.map((h) => (
              <div key={h.iata} className={`bh-card p-5 space-y-3 text-xs ${h.isActiveHub ? 'ring-2 ring-[#C9A24B]' : ''}`}>
                <div className="flex items-center justify-between">
                  <div>
                    <div className="font-heading text-2xl font-bold">{h.city} ({h.iata})</div>
                    <div className="opacity-75">Free Slots/hr: {h.freeSlotsPerHour} · Widebody Fee: {formatINR(h.landingFeeWidebodyINR)}</div>
                  </div>
                  <div className="text-right">
                    <div className="text-2xl font-bold font-mono-code text-[#C9A24B]">{h.scores.totalScore}/100</div>
                    <button onClick={() => void toggleHub(h.iata)} className="mt-1 bh-btn-outline px-2.5 py-1 text-[11px]">
                      {h.isActiveHub ? 'Active Hub ✓' : 'Select as Hub'}
                    </button>
                  </div>
                </div>
                <div className="grid grid-cols-3 gap-2">
                  <div className="p-2 rounded-lg bg-black/5 dark:bg-white/5">Local: <strong>{h.scores.localDemandScore}/40</strong></div>
                  <div className="p-2 rounded-lg bg-black/5 dark:bg-white/5">Connect: <strong>{h.scores.connectingDemandScore}/35</strong></div>
                  <div className="p-2 rounded-lg bg-black/5 dark:bg-white/5">Slots/Cost: <strong>{h.scores.slotAndCostScore}/25</strong></div>
                </div>
                <div className="opacity-80">{h.examplePairings}</div>
              </div>
            ))}
          </div>

          <div className="bh-card p-5 space-y-3">
            <h3 className="font-heading text-xl font-bold flex items-center gap-2">
              <Layers className="w-5 h-5 text-[#C9A24B]" /> <TermTooltip term="Bank Scheduling">Hub Bank Scheduling Waves</TermTooltip>
            </h3>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4 text-xs">
              {Object.entries(banks).map(([wave, list]) => (
                <div key={wave} className="p-3.5 rounded-xl border border-[#C9A24B]/30 space-y-2">
                  <div className="font-bold text-[#C9A24B]">{wave.replace(/_/g, ' ')}</div>
                  {(list ?? []).slice(0, 6).map((fl, i) => (
                    <div key={fl._id ?? i} className="p-2 rounded-lg bg-black/5 dark:bg-white/5 space-y-1">
                      <div className="flex justify-between gap-2">
                        <span><strong>{fl.flightNumber}</strong> ({fl.routeCode}) · {fl.aircraftRegistration}</span>
                        <span>{fl.delayMinutes > 0 ? `+${fl.delayMinutes}m` : fl.status}</span>
                      </div>
                      <FlightCountdown flight={fl} simNow={simNow} compact />
                    </div>
                  ))}
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {tab === 'ADVISOR' && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {suggestions.map((s) => (
            <div key={s.odPair} className="bh-card p-5 space-y-2.5 text-xs">
              <div className="flex items-center justify-between">
                <span className="font-heading text-xl font-bold flex items-center gap-1.5"><Compass className="w-4 h-4 text-[#C9A24B]" /> {s.odPair} via {s.recommendedHub}</span>
                <span className="font-mono-code font-bold text-[#C9A24B]">Score {s.score}/100</span>
              </div>
              <div>Detour: <strong>+{s.detourPct}%</strong> · Total Journey: {s.totalJourneyHours}h · Market: {s.dailyPaxMarket} pax/day</div>
              <div>Proposed Fare: <strong>{formatINR(s.proposedBharatFareINR)}</strong> vs Incumbent {formatINR(s.competitorAvgFareINR)}</div>
              <div className="flex gap-4 font-mono-code">
                <span className="text-[#2D6A4F]">Best/Mo: {formatINR(s.bestCaseMonthlyMarginINR, true)}</span>
                <span className="text-[#8F2438]">Worst/Mo: {formatINR(s.worstCaseMonthlyMarginINR, true)}</span>
              </div>
              <p className="opacity-85">{s.reasoning}</p>
            </div>
          ))}
        </div>
      )}

      {tab === 'TRANSIT' && (
        <div className="bh-card p-5 space-y-4">
          <h2 className="font-heading text-xl font-bold flex items-center gap-2"><ArrowRightLeft className="w-5 h-5 text-[#C9A24B]" /> One-Ticket Partner Interline &amp; Transit Experience</h2>
          <div className="flex flex-wrap gap-2 text-xs">
            <input value={connQuery.origin} onChange={(e) => setConnQuery((p) => ({ ...p, origin: e.target.value }))} className="p-2 rounded-xl border border-[#C9A24B]/40 bg-transparent w-24 uppercase" />
            <input value={connQuery.dest} onChange={(e) => setConnQuery((p) => ({ ...p, dest: e.target.value }))} className="p-2 rounded-xl border border-[#C9A24B]/40 bg-transparent w-24 uppercase" />
            <button onClick={searchConnections} className="bh-btn-primary px-4 py-2 font-semibold">Search Interline &amp; Layover Tiers</button>
          </div>
          <div className="space-y-3 text-xs">
            {connections.map((c, idx) => (
              <div key={idx} className="p-4 rounded-xl border border-[#C9A24B]/30 space-y-1">
                <div className="font-bold text-sm">{c.itinerary}</div>
                <div><TermTooltip term="MCT">MCT</TermTooltip>: {c.mctMinutes} mins · Through Baggage: Yes · One-Ticket: <strong>{formatINR(c.bundledOneTicketFareINR)}</strong> (vs Direct {formatINR(c.directCompetitorEstimateINR)})</div>
                <div>Layover Tier: <strong>{c.layoverTier.tier}</strong> — {c.layoverTier.benefit}</div>
                <div className="opacity-75">Visa Rule: {c.transitVisaNote}</div>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
};
