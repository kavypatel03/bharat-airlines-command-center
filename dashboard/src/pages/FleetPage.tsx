import React, { useEffect, useState } from 'react';
import { Plane, Wrench, AlertOctagon, ShoppingBag, CheckCircle2, Sparkles, Landmark } from 'lucide-react';
import { LineChart, Line, XAxis, YAxis, Tooltip, ResponsiveContainer } from 'recharts';
import { apiGet, apiPost, formatINR } from '../api/client.js';
import { TermTooltip } from '../components/AviationUi.js';
import { AIRCRAFT_MEDIA_CATALOG, getAircraftPhoto } from '../config/aircraftMedia.js';
import { FlightCountdown, useSimulatedNow, type SimClock, type TrackedFlight } from '../components/FlightTracking.js';

interface AircraftItem {
  _id: string;
  registration: string;
  modelCode: string;
  manufacturer: string;
  category: string;
  totalSeats: number;
  seatLayout: {
    economy: { seats: number; layout: string; seatBrand: string; seatMaterial: string; ifeScreenInches: number };
    premiumEconomy: { seats: number; layout: string; seatBrand: string; seatMaterial: string; ifeScreenInches: number };
    business: { seats: number; layout: string; seatBrand: string; seatMaterial: string; ifeScreenInches: number };
  };
  currentFuelBurnLitersPerHr: number;
  baseFuelBurnLitersPerHr: number;
  currentMaintCostPerHrINR: number;
  currentValuationINR: number;
  monthlyLeaseINR: number;
  acquisitionMode: string;
  currentLocationIata: string;
  status: string;
  totalFlightHours: number;
  totalCycles: number;
  ageYears: number;
  retirementAgeYears: number;
  maintenance: {
    lastDailyCheckSimDate: string;
    hoursSinceWeeklyCheck: number;
    hoursSinceACheck: number;
    aCheckIntervalHours: number;
    lostRevenueDuringGroundINR: number;
    openDefects: Array<{ code: string; description: string; resolved: boolean }>;
  };
  wearHistory: Array<{ simDate: string; fuelBurnLitersPerHr: number; maintCostPerHrINR: number }>;
}

interface AdvisorQuote {
  pricingDisclosure: {
    estimateOnly: boolean;
    evidenceStatus: string;
    supplierQuoteAvailable: boolean;
    currentMarketPriceVerified: boolean;
    statement: string;
  };
  aiFleetAdvisor: {
    recommendedMode: string;
    reasoning: string;
    bestCase12MoProfitINR: number;
    worstCase12MoProfitINR: number;
    forecastBasis: string;
  };
  aiInteriorAdvisor: { benchmark: string; suggestion: string };
  typeRatingAssessment: { needsTypeRating: boolean; ratedCaptainsInFleet: number; simulatorBuyVsRent: { buySimulatorINR: number; rentSimulatorINR: number; recommendation: string } };
  planningEstimate: {
    baseAircraftINR: number;
    enginesINR: number;
    seatsAndCoversINR: number;
    lightingIfeGalleyINR: number;
    taxesGstINR: number;
    importDutyINR: number;
    deliveryINR: number;
    insuranceINR: number;
    financingCostINR: number;
    scenarioCashRequirementINR: number;
    monthlyLeaseOngoingINR: number;
  };
  scenarioCostReview: {
    evidenceStatus: string;
    topCostDrivers: string[];
    cheaperVendorAlternatives: Array<{ item: string; currentVendor: string; suggestedVendor: string; estSavingINR: number }>;
  };
}

interface DeploymentPlan {
  aircraftId: string;
  registration: string;
  modelCode: string;
  hubIata: string;
  hubActivationRequired: boolean;
  status: 'PROPOSED' | 'NO_FEASIBLE_ROUTE';
  selectedRoute: {
    routeCode: string;
    destinationIata: string;
    weeklyRoundTrips: number;
    predictedLoadFactorPct: number;
    loadFactorRangePct: { worst: number; best: number };
    modelSource: string;
    crewRequirements: Array<{
      role: string;
      required: number;
      qualifiedAvailable: number;
      shortfall: number;
    }>;
  } | null;
  reason?: string;
}

interface DeploymentProposal {
  _id: string;
  inboxCode: string;
  title: string;
  status: string;
  actionPayload: { plan: DeploymentPlan };
}

export const FleetPage: React.FC<{
  onRefreshGlobal: () => void;
  simpleMode: boolean;
  onGoFinance?: () => void;
  flights: TrackedFlight[];
  simClock?: SimClock;
}> = ({
  onRefreshGlobal,
  simpleMode,
  onGoFinance,
  flights,
  simClock,
}) => {
  const [fleet, setFleet] = useState<AircraftItem[]>([]);
  const [selectedId, setSelectedId] = useState<string>('');
  const [tab, setTab] = useState<'OVERVIEW' | 'BUY_LEASE' | 'MAINT_RETIRE'>('OVERVIEW');
  const [modelCode, setModelCode] = useState('A320neo');
  const [hubIata, setHubIata] = useState('DEL');
  const [qty, setQty] = useState(1);
  const [acqMode, setAcqMode] = useState<'LEASED' | 'PURCHASED' | 'USED'>('LEASED');
  const [interiorTier, setInteriorTier] = useState<'EMIRATES_SIA_BENCHMARK' | 'BHARAT_BENCHMARK' | 'VALUE_ECONOMY'>('BHARAT_BENCHMARK');
  const [useCheaperVendors, setUseCheaperVendors] = useState(true);
  const [quote, setQuote] = useState<AdvisorQuote | null>(null);
  const [msg, setMsg] = useState('');
  const [errMsg, setErrMsg] = useState('');
  const [deploymentProposals, setDeploymentProposals] = useState<DeploymentProposal[]>([]);
  const simNow = useSimulatedNow(simClock);

  const load = async () => {
    const [res, deploymentRes] = await Promise.all([
      apiGet<{ fleet: AircraftItem[] }>('/fleet'),
      apiGet<{ proposals: DeploymentProposal[] }>('/fleet/deployment-plans'),
    ]);
    setFleet(res.fleet);
    setDeploymentProposals(deploymentRes.proposals);
    if (res.fleet.length === 0) {
      setSelectedId('');
    } else if (!selectedId || !res.fleet.some((a) => a._id === selectedId)) {
      setSelectedId(res.fleet[0]._id);
    }
  };

  useEffect(() => {
    void load();
  }, []);

  const selected = fleet.find((f) => f._id === selectedId) ?? fleet[0];
  const selectedFlights = selected
    ? flights
        .filter((flight) => flight.aircraftId === selected._id && !['LANDED', 'CANCELLED'].includes(flight.status))
        .sort((a, b) => new Date(a.estimatedDeparture).getTime() - new Date(b.estimatedDeparture).getTime())
        .slice(0, 8)
    : [];
  const activeVisualSpec = AIRCRAFT_MEDIA_CATALOG[modelCode] ?? AIRCRAFT_MEDIA_CATALOG.A320neo;

  const runAdvisorQuote = async () => {
    setErrMsg('');
    const q = await apiPost<AdvisorQuote>('/fleet/advisor-quote', {
      modelCode,
      quantity: qty,
      acquisitionMode: acqMode,
      interiorTier,
      useCheaperVendors,
    });
    setQuote(q);
  };

  const executeAcquire = async () => {
    setErrMsg('');
    setMsg('');
    try {
      const res = await apiPost<{
        acquiredPlanes: Array<{ registration: string }>;
        deploymentPlans: DeploymentPlan[];
        executionMode: string;
        realPurchaseExecuted: boolean;
        statement: string;
      }>('/fleet/acquire', {
        modelCode,
        quantity: qty,
        acquisitionMode: acqMode,
        hubIata,
        useCheaperVendors,
      });
      const routePlans = res.deploymentPlans
        .filter((plan) => plan.selectedRoute)
        .map((plan) => `${plan.registration}: ${plan.selectedRoute!.routeCode} (${plan.selectedRoute!.predictedLoadFactorPct}% ML load estimate)`);
      const noRoutePlans = res.deploymentPlans.filter((plan) => !plan.selectedRoute);
      setMsg(
        `${res.statement} Scenario record: ${res.acquiredPlanes.map((p) => p.registration).join(', ')} (${modelCode}) at ${hubIata}. ${
          routePlans.length ? `Scenario route plans: ${routePlans.join('; ')}. Enabled autopilot updates scenario plans after internal cash, crew, and safety checks; this does not authorize or operate a real flight.` : ''
        } ${noRoutePlans.length ? noRoutePlans.map((plan) => `${plan.registration}: ${plan.reason}`).join(' ') : ''}`
      );
      setTab('OVERVIEW');
      await load();
      onRefreshGlobal();
    } catch (err) {
      setErrMsg((err as Error).message);
    }
  };

  const performCheck = async (id: string, checkType: 'DAILY' | 'WEEKLY' | 'A_CHECK' | 'C_CHECK' | 'D_CHECK' | 'FAULT_REPAIR') => {
    await apiPost(`/fleet/${id}/check`, { checkType });
    setMsg(`${checkType} scenario event recorded. This is not a real maintenance sign-off or airworthiness release.`);
    await load();
    onRefreshGlobal();
  };

  const retirePlane = async (id: string, action: 'SELL' | 'LEASE_OUT' | 'CARGO_CONVERT' | 'RETIRE_PARTS') => {
    const res = await apiPost<{ proceedsINR: number }>(`/fleet/${id}/retire`, { action });
    setMsg(`Scenario retirement decision (${action}) recorded. Modelled proceeds: ${formatINR(res.proceedsINR, true)}; no real sale or payment occurred.`);
    await load();
    onRefreshGlobal();
  };

  return (
    <div className="space-y-6">
      <div className="bh-royal-banner p-5 flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="text-xs uppercase tracking-widest text-[#C9A24B] font-bold">
            Scenario Fleet: {fleet.length} Aircraft Records
          </div>
          <h1 className="font-heading text-3xl sm:text-4xl font-bold">Fleet Management &amp; Aircraft Showroom</h1>
          <p className="text-xs opacity-85">
            Aircraft planning data and internal scenarios. No aircraft orders, supplier quotes, real transactions, or CAR-145 certifications are connected.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          {(['OVERVIEW', 'BUY_LEASE', 'MAINT_RETIRE'] as const).map((t) => (
            <button
              key={t}
              onClick={() => setTab(t)}
              className={`px-3.5 py-2 rounded-xl text-xs font-semibold transition ${
                tab === t ? 'bg-[#C9A24B] text-[#2B0B24] shadow-md' : 'bg-white/10 text-[#F8F3E8] hover:bg-white/20'
              }`}
            >
              {t === 'OVERVIEW' ? 'Scenario Fleet & Wear' : t === 'BUY_LEASE' ? 'Cost Assumptions' : 'Maintenance Scenarios'}
            </button>
          ))}
        </div>
      </div>

      {msg && (
        <div className="p-3.5 rounded-xl bg-[#2D6A4F]/15 border border-[#2D6A4F]/40 text-xs flex items-center gap-2 font-semibold">
          <CheckCircle2 className="w-4 h-4 text-[#2D6A4F]" /> {msg}
        </div>
      )}

      {errMsg && (
        <div className="p-3.5 rounded-xl bg-[#8F2438]/15 border border-[#8F2438]/40 text-xs flex flex-wrap items-center justify-between gap-2 font-semibold text-[#8F2438] dark:text-[#EB6E82]">
          <span>⚠ {errMsg}</span>
          {onGoFinance && (
            <button type="button" onClick={onGoFinance} className="bh-btn-primary px-3 py-1.5 text-[11px] inline-flex items-center gap-1">
              <Landmark className="w-3.5 h-3.5 text-[#C9A24B]" /> Go to Finance &amp; Seed Equity
            </button>
          )}
        </div>
      )}

      {deploymentProposals.length > 0 && (
        <section className="bh-card p-4 sm:p-5 space-y-3" aria-labelledby="fleet-deployment-title">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 id="fleet-deployment-title" className="font-heading text-xl font-bold">AI Route &amp; Crew Deployment Plans</h2>
              <p className="text-xs opacity-75">Scenario recommendations ranked by internal demand and constraint models. Autopilot updates scenario records only; it does not reserve real slots, hire crew, or dispatch aircraft.</p>
            </div>
            <span className="text-[10px] uppercase tracking-wider font-bold text-[#C9A24B]">Decision Inbox linked</span>
          </div>
          <div className="grid gap-3 lg:grid-cols-2">
            {deploymentProposals.map((proposal) => {
              const plan = proposal.actionPayload.plan;
              const route = plan.selectedRoute;
              return (
                <article key={proposal._id} className="rounded-xl border border-[#C9A24B]/35 p-3.5 space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h3 className="font-semibold text-sm">{plan.registration} · {route?.routeCode ?? 'No feasible route'}</h3>
                    <span className="rounded-full bg-black/5 dark:bg-white/10 px-2 py-1 text-[10px] font-bold">{proposal.status.replaceAll('_', ' ')}</span>
                  </div>
                  {route ? (
                    <>
                      <p className="text-xs opacity-80">
                        {route.weeklyRoundTrips} modelled round trips/week · {route.predictedLoadFactorPct}% scenario load estimate
                        ({route.loadFactorRangePct.worst}–{route.loadFactorRangePct.best}%) · {route.modelSource}
                      </p>
                      {plan.hubActivationRequired && <p className="text-[11px] font-semibold text-[#8F2438] dark:text-[#EB6E82]">Scenario approval will also mark {plan.hubIata} as a planned hub (within the model&apos;s 3-hub limit).</p>}
                      <div className="flex flex-wrap gap-1.5">
                        {route.crewRequirements.map((need) => (
                          <span key={need.role} className={`rounded-md px-2 py-1 text-[10px] ${need.shortfall ? 'bg-[#8F2438]/10 text-[#8F2438] dark:text-[#EB6E82]' : 'bg-[#2D6A4F]/10 text-[#2D6A4F]'}`}>
                            {need.role.replaceAll('_', ' ')}: {need.qualifiedAvailable}/{need.required}{need.shortfall ? ` · gap ${need.shortfall}` : ''}
                          </span>
                        ))}
                      </div>
                      <p className="text-[10px] opacity-70">Approving runs internal scenario checks only. It does not confirm licences, medical fitness, crew duty, airport slots, or a real flight schedule.</p>
                    </>
                  ) : (
                    <p className="text-xs opacity-80">{plan.reason ?? 'No route recommendation is available.'}</p>
                  )}
                  <span className="text-[10px] opacity-60">Inbox {proposal.inboxCode}</span>
                </article>
              );
            })}
          </div>
        </section>
      )}

      {tab === 'OVERVIEW' && (
        fleet.length === 0 ? (
          <div className="space-y-6">
            <div className="bh-card p-6 sm:p-8 flex flex-wrap items-center justify-between gap-4 border-l-4 border-l-[#C9A24B]">
              <div className="space-y-1 max-w-2xl">
                <div className="text-xs uppercase font-bold text-[#C9A24B]">Scenario Fleet: 0 Aircraft Records</div>
                <h2 className="font-heading text-3xl font-bold">Start an Aircraft Planning Scenario</h2>
                <p className="text-xs opacity-80">
                  Add a model to the internal scenario fleet to explore route and crew planning. The catalog amounts are unverified assumptions; this will not place an order, create a real aircraft, or move real money.
                </p>
              </div>
              <button onClick={() => setTab('BUY_LEASE')} className="bh-btn-primary px-5 py-3 text-xs font-bold inline-flex items-center gap-2">
                <ShoppingBag className="w-4 h-4 text-[#C9A24B]" /> Open Buy / Lease Showroom →
              </button>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 lg:grid-cols-5 gap-4">
              {Object.values(AIRCRAFT_MEDIA_CATALOG).map((item) => (
                <div key={item.modelCode} className="bh-card overflow-hidden flex flex-col justify-between">
                  <div>
                    <div className="relative h-32 bg-[#1A0616]">
                      <img src={item.photoUrl} alt={item.modelCode} className="w-full h-full object-cover" />
                      <span className="absolute top-2 left-2 px-2 py-0.5 rounded-md bg-[#1A0616]/85 text-[#F6E2A8] text-[10px] font-bold">
                        {item.category}
                      </span>
                    </div>
                    <div className="p-3.5 text-xs space-y-1">
                      <div className="font-bold text-sm">{item.manufacturer} {item.modelCode}</div>
                      <div className="opacity-75">{item.seatsSummary}</div>
                      <div className="font-mono-code text-[#C9A24B] font-bold">
                        Lease: ~₹{item.monthlyLeaseCr} Cr/mo
                      </div>
                    </div>
                  </div>
                  <div className="px-3.5 pb-3.5">
                    <button
                      onClick={() => {
                        setModelCode(item.modelCode);
                        setTab('BUY_LEASE');
                      }}
                      className="w-full bh-btn-outline py-1.5 text-xs font-bold"
                    >
                      Configure &amp; Order
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        ) : (
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
            <div className="space-y-3">
              {fleet.map((ac) => (
                <button
                  key={ac._id}
                  onClick={() => setSelectedId(ac._id)}
                  className={`w-full text-left overflow-hidden bh-card transition ${
                    selected?._id === ac._id ? 'ring-2 ring-[#C9A24B]' : 'opacity-90 hover:opacity-100'
                  }`}
                >
                  <div className="flex items-center gap-3 p-3">
                    <img
                      src={getAircraftPhoto(ac.modelCode)}
                      alt={ac.modelCode}
                      className="w-20 h-14 rounded-xl object-cover border border-[#C9A24B]/40 shrink-0"
                    />
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-mono-code font-bold text-[#47143D] dark:text-[#C9A24B]">{ac.registration}</span>
                        <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-[#47143D]/12">{ac.status}</span>
                      </div>
                      <div className="font-semibold text-sm truncate">{ac.modelCode} · {ac.totalSeats} seats · {ac.currentLocationIata}</div>
                      <div className="text-[11px] opacity-75">
                        Age: {ac.ageYears}y · {ac.totalFlightHours.toLocaleString()}h · {ac.totalCycles.toLocaleString()} cyc
                      </div>
                    </div>
                  </div>
                  {ac.ageYears >= 19.5 && (
                    <div className="px-3 pb-2.5 text-[11px] text-[#8F2438] dark:text-[#EB6E82] font-semibold flex items-center gap-1">
                      <AlertOctagon className="w-3.5 h-3.5" /> Retirement decision required (≥20 yrs)
                    </div>
                  )}
                </button>
              ))}
            </div>

            {selected && (
              <div className="lg:col-span-2 bh-card overflow-hidden space-y-5 pb-6">
                {/* Real Aircraft Flight Banner Photo */}
                <div className="relative h-56 sm:h-64 bg-[#1A0616] overflow-hidden">
                  <img src={getAircraftPhoto(selected.modelCode)} alt={selected.modelCode} className="w-full h-full object-cover" />
                  <div className="absolute inset-0 bg-gradient-to-t from-[#47143D] via-[#47143D]/35 to-transparent" />
                  <div className="absolute bottom-4 left-6 right-6 flex flex-wrap items-end justify-between gap-3 text-[#F8F3E8]">
                    <div>
                      <span className="px-2.5 py-0.5 rounded-full bg-[#C9A24B] text-[#2B0B24] text-[10px] font-bold uppercase">
                        {selected.acquisitionMode} · Stationed {selected.currentLocationIata}
                      </span>
                      <h2 className="font-heading text-3xl font-bold mt-1">
                        {selected.registration} — {selected.manufacturer} {selected.modelCode}
                      </h2>
                      <p className="text-xs opacity-85">
                        Modelled valuation: {formatINR(selected.currentValuationINR, true)} · Assumed monthly lease: {formatINR(selected.monthlyLeaseINR, true)}
                      </p>
                    </div>
                    <Plane className="w-7 h-7 text-[#C9A24B]" />
                  </div>
                </div>

                <div className="px-6 space-y-5">
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
                    <div className="p-3 rounded-xl bg-black/5 dark:bg-white/5">
                      <span className="opacity-70 block">Fuel Burn / Hr</span>
                      <strong className="font-mono-code text-sm">{selected.currentFuelBurnLitersPerHr} L</strong>
                      <span className="block text-[10px] opacity-65">Base: {selected.baseFuelBurnLitersPerHr} L</span>
                    </div>
                    <div className="p-3 rounded-xl bg-black/5 dark:bg-white/5">
                      <span className="opacity-70 block">Maint Cost / Hr</span>
                      <strong className="font-mono-code text-sm">{formatINR(selected.currentMaintCostPerHrINR)}</strong>
                    </div>
                    <div className="p-3 rounded-xl bg-black/5 dark:bg-white/5">
                      <span className="opacity-70 block">A-Check Counter</span>
                      <strong className="font-mono-code text-sm">{Math.round(selected.maintenance.hoursSinceACheck)} / {selected.maintenance.aCheckIntervalHours} h</strong>
                    </div>
                    <div className="p-3 rounded-xl bg-black/5 dark:bg-white/5">
                      <span className="opacity-70 block">Ground Lost Rev</span>
                      <strong className="font-mono-code text-sm">{formatINR(selected.maintenance.lostRevenueDuringGroundINR, true)}</strong>
                    </div>
                  </div>

                  <section className="rounded-xl border border-[var(--bh-border)] p-3.5 space-y-2" aria-label="Aircraft flight rotation">
                    <div className="flex items-center justify-between gap-2">
                      <h3 className="text-xs font-semibold uppercase tracking-wider text-[#C9A24B]">Flight rotation &amp; status</h3>
                      <span className="text-[10px] opacity-65">Simulator time</span>
                    </div>
                    {selectedFlights.length === 0 ? (
                      <p className="text-xs opacity-70">No scheduled flight legs are available for this aircraft.</p>
                    ) : (
                      <div className="grid gap-2 sm:grid-cols-2">
                        {selectedFlights.map((flight) => (
                          <article key={flight._id} className="rounded-lg bg-[var(--bh-surface-muted)] p-2.5 space-y-1">
                            <div className="flex items-center justify-between gap-2 text-xs">
                              <strong className="font-mono-code">{flight.flightNumber} · {flight.routeCode}</strong>
                              <span className="text-[10px] opacity-70">{flight.status.replace(/_/g, ' ')}</span>
                            </div>
                            <div className="text-[11px]">{flight.originIata} → {flight.destinationIata}</div>
                            <FlightCountdown flight={flight} simNow={simNow} compact />
                          </article>
                        ))}
                      </div>
                    )}
                  </section>

                  {!simpleMode && (
                    <>
                      <div>
                        <h3 className="text-xs font-semibold uppercase tracking-wider text-[#C9A24B] mb-2">3-Class Cabin Configuration</h3>
                        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
                          {(['economy', 'premiumEconomy', 'business'] as const).map((cls) => {
                            const spec = selected.seatLayout[cls];
                            return (
                              <div key={cls} className="p-3 rounded-xl border border-[#C9A24B]/30">
                                <div className="font-bold uppercase">{cls} ({spec.seats} seats · {spec.layout})</div>
                                <div className="opacity-80 mt-1">{spec.seatBrand} · {spec.seatMaterial}</div>
                                <div className="opacity-70 mt-0.5">{spec.ifeScreenInches}&quot; IFE Screen</div>
                              </div>
                            );
                          })}
                        </div>
                      </div>

                      <div>
                        <h3 className="text-xs font-semibold uppercase tracking-wider text-[#C9A24B] mb-2">Aircraft Wear &amp; Fuel Degradation Curve</h3>
                        <div className="h-44">
                          <ResponsiveContainer width="100%" height="100%">
                            <LineChart data={selected.wearHistory}>
                              <XAxis dataKey="simDate" tick={{ fontSize: 11 }} />
                              <YAxis tick={{ fontSize: 11 }} />
                              <Tooltip />
                              <Line type="monotone" dataKey="fuelBurnLitersPerHr" stroke="#C9A24B" strokeWidth={2.5} name="Fuel Burn L/hr" />
                            </LineChart>
                          </ResponsiveContainer>
                        </div>
                      </div>
                    </>
                  )}
                </div>
              </div>
            )}
          </div>
        )
      )}

      {tab === 'BUY_LEASE' && (
        <div className="bh-card p-6 space-y-6">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="font-heading text-2xl sm:text-3xl font-bold flex items-center gap-2">
              <ShoppingBag className="w-6 h-6 text-[#C9A24B]" /> Aircraft Purchasing Showroom &amp; AI Advisors
            </h2>
            <span className="text-xs opacity-75">Select any aircraft photo below to inspect live economics &amp; order</span>
          </div>

          {/* Interactive Real-Flight Photo Model Cards */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3.5">
            {Object.values(AIRCRAFT_MEDIA_CATALOG).map((item) => {
              const active = modelCode === item.modelCode;
              return (
                <button
                  key={item.modelCode}
                  type="button"
                  onClick={() => {
                    setModelCode(item.modelCode);
                    setQuote(null);
                  }}
                  className={`rounded-2xl overflow-hidden text-left transition border-2 ${
                    active
                      ? 'border-[#C9A24B] ring-2 ring-[#47143D]/40 bg-[#47143D]/8 shadow-lg -translate-y-0.5'
                      : 'border-[#C9A24B]/30 hover:border-[#C9A24B]'
                  }`}
                >
                  <div className="relative h-28 bg-[#1A0616]">
                    <img src={item.photoUrl} alt={item.modelCode} className="w-full h-full object-cover" />
                    <div className="absolute inset-0 bg-gradient-to-t from-black/75 to-transparent" />
                    <span className="absolute bottom-2 left-2.5 text-[#F6E2A8] font-bold text-xs">{item.modelCode}</span>
                    <span className="absolute top-2 right-2 px-1.5 py-0.5 rounded bg-[#47143D]/90 text-[#F8F3E8] text-[9px] font-bold">
                      {item.rangeKm.toLocaleString()} km
                    </span>
                  </div>
                  <div className="p-2.5 text-[11px] space-y-0.5">
                    <div className="font-semibold">{item.manufacturer} · {item.category}</div>
                    <div className="opacity-75 truncate">{item.seatsSummary}</div>
                    <div className="font-mono-code font-bold text-[#47143D] dark:text-[#C9A24B]">
                      ~₹{item.upfrontLeaseEstCr} Cr Lease / ₹{item.listPriceCr} Cr Buy
                    </div>
                  </div>
                </button>
              );
            })}
          </div>

          {/* Selected Real Flight Showcase + Configurator */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-center p-4 rounded-2xl border border-[#C9A24B]/40 bg-black/[0.02] dark:bg-white/[0.03]">
            <div className="lg:col-span-5 rounded-2xl overflow-hidden relative h-52 bg-[#1A0616]">
              <img src={activeVisualSpec.photoUrl} alt={activeVisualSpec.modelCode} className="w-full h-full object-cover" />
              <div className="absolute inset-0 bg-gradient-to-t from-[#47143D]/90 via-transparent to-transparent" />
              <div className="absolute bottom-3 left-4 right-4 text-[#F8F3E8]">
                <div className="text-[10px] font-bold uppercase text-[#C9A24B]">
                  {activeVisualSpec.manufacturer} · {activeVisualSpec.engine}
                </div>
                <div className="font-heading text-2xl font-bold">{activeVisualSpec.modelCode}</div>
                <div className="text-[11px] opacity-85">{activeVisualSpec.tagline}</div>
              </div>
            </div>

            <div className="lg:col-span-7 space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
                <label className="space-y-1">
                  <span className="font-semibold">Acquisition Mode</span>
                  <select value={acqMode} onChange={(e) => setAcqMode(e.target.value as 'LEASED' | 'PURCHASED' | 'USED')} className="w-full p-2.5 rounded-xl border border-[#C9A24B]/40 bg-transparent">
                    <option value="LEASED" className="text-black">Operating Lease (Recommended)</option>
                    <option value="PURCHASED" className="text-black">Outright Purchase</option>
                    <option value="USED" className="text-black">Used Secondary Market</option>
                  </select>
                </label>
                <label className="space-y-1">
                  <span className="font-semibold">Station Base Hub</span>
                  <select value={hubIata} onChange={(e) => setHubIata(e.target.value)} className="w-full p-2.5 rounded-xl border border-[#C9A24B]/40 bg-transparent">
                    {['DEL', 'BOM', 'BLR', 'AMD', 'HYD'].map((h) => (
                      <option key={h} value={h} className="text-black">{h}</option>
                    ))}
                  </select>
                </label>
                <label className="space-y-1">
                  <span className="font-semibold">Cabin Benchmark</span>
                  <select value={interiorTier} onChange={(e) => setInteriorTier(e.target.value as typeof interiorTier)} className="w-full p-2.5 rounded-xl border border-[#C9A24B]/40 bg-transparent">
                    <option value="BHARAT_BENCHMARK" className="text-black">Bharat Smart Heritage</option>
                    <option value="EMIRATES_SIA_BENCHMARK" className="text-black">Emirates / SIA Ultra</option>
                    <option value="VALUE_ECONOMY" className="text-black">High-Density Value</option>
                  </select>
                </label>
                <label className="space-y-1">
                  <span className="font-semibold">Quantity</span>
                  <input type="number" min={1} max={5} value={qty} onChange={(e) => setQty(Number(e.target.value))} className="w-full p-2.5 rounded-xl border border-[#C9A24B]/40 bg-transparent" />
                </label>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3">
                <label className="inline-flex items-center gap-2 text-xs">
                  <input type="checkbox" checked={useCheaperVendors} onChange={(e) => setUseCheaperVendors(e.target.checked)} />
                  Apply the internal alternate-vendor scenario factor (not a supplier quote or verified saving)
                </label>
                <div className="flex flex-wrap gap-2">
                  <button onClick={runAdvisorQuote} className="bh-btn-outline px-4 py-2 text-xs font-semibold">
                    1. Create Planning Estimate
                  </button>
                  <button onClick={() => void executeAcquire()} className="bh-btn-primary px-4 py-2 text-xs font-bold">
                    2. Add to Scenario Fleet →
                  </button>
                </div>
              </div>
            </div>
          </div>

          {quote && (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-5 pt-2 border-t border-[#C9A24B]/30">
              <div className="space-y-3 text-xs">
                <div className="p-4 rounded-xl bg-[#47143D]/8 border border-[#C9A24B]/30">
                  <div className="font-bold text-[#C9A24B] uppercase mb-1 flex items-center gap-1"><Sparkles className="w-3.5 h-3.5" /> AI Fleet Advisor</div>
                  <p>{quote.aiFleetAdvisor.reasoning}</p>
                  <div className="mt-2 text-[10px] opacity-75">12-month scenario range; not a business forecast or market-backed projection.</div>
                  <div className="mt-2 flex gap-4 font-mono-code">
                    <span className="text-[#2D6A4F]">Best 12m: {formatINR(quote.aiFleetAdvisor.bestCase12MoProfitINR, true)}</span>
                    <span className="text-[#8F2438]">Worst 12m: {formatINR(quote.aiFleetAdvisor.worstCase12MoProfitINR, true)}</span>
                  </div>
                </div>
                <div className="p-4 rounded-xl bg-black/5 dark:bg-white/5 border border-[#C9A24B]/20">
                  <div className="font-bold uppercase mb-1">AI Interior Advisor (vs {quote.aiInteriorAdvisor.benchmark})</div>
                  <p>{quote.aiInteriorAdvisor.suggestion}</p>
                </div>
                <div className="p-4 rounded-xl bg-black/5 dark:bg-white/5 border border-[#C9A24B]/20">
                  <div className="font-bold uppercase mb-1">Type Rating &amp; Training Cost Assumptions</div>
                  <p>
                    Scenario crew count: {quote.typeRatingAssessment.ratedCaptainsInFleet} rated captains · Buy: {formatINR(quote.typeRatingAssessment.simulatorBuyVsRent.buySimulatorINR, true)} vs rent: {formatINR(quote.typeRatingAssessment.simulatorBuyVsRent.rentSimulatorINR, true)} → <strong>{quote.typeRatingAssessment.simulatorBuyVsRent.recommendation}</strong>
                  </p>
                  <p className="mt-1 text-[10px] opacity-75">Internal planning assumptions only; no training provider or simulator quote is connected.</p>
                </div>
              </div>

              <div className="p-4 rounded-xl border border-[#C9A24B]/50 space-y-2 text-xs">
                <div className="font-bold text-sm text-[#47143D] dark:text-[#C9A24B]">Aircraft Planning Estimate ({modelCode}) · Scenario Only</div>
                <div role="alert" className="rounded-lg border border-[#8F2438]/40 bg-[#8F2438]/10 p-3 leading-relaxed">
                  <strong>Not a quote or invoice.</strong> {quote.pricingDisclosure.statement} No supplier quote or current market price has been verified.
                </div>
                <div className="flex justify-between"><span>{acqMode === 'LEASED' ? 'Assumed 3-month lease advance' : 'Aircraft amount (internal model allocation)'}</span><span className="font-mono-code">{formatINR(quote.planningEstimate.baseAircraftINR, true)}</span></div>
                <div className="flex justify-between"><span>{acqMode === 'LEASED' ? 'Engines (included in modeled lease; no separate line)' : 'Engine amount (internal model allocation)'}</span><span className="font-mono-code">{formatINR(quote.planningEstimate.enginesINR, true)}</span></div>
                <div className="flex justify-between"><span>Cabin seats &amp; covers (unquoted assumption)</span><span className="font-mono-code">{formatINR(quote.planningEstimate.seatsAndCoversINR, true)}</span></div>
                <div className="flex justify-between"><span>Lighting, IFE &amp; galley (unquoted assumption)</span><span className="font-mono-code">{formatINR(quote.planningEstimate.lightingIfeGalleyINR, true)}</span></div>
                <div className="flex justify-between"><span>Tax and duty assumptions (unverified)</span><span className="font-mono-code">{formatINR(quote.planningEstimate.taxesGstINR + quote.planningEstimate.importDutyINR, true)}</span></div>
                <div className="flex justify-between"><span>Delivery, insurance &amp; financing assumptions</span><span className="font-mono-code">{formatINR(quote.planningEstimate.deliveryINR + quote.planningEstimate.insuranceINR + quote.planningEstimate.financingCostINR, true)}</span></div>
                <div className="flex justify-between pt-2 border-t border-[#C9A24B]/40 font-bold text-sm">
                  <span>Modeled scenario cash requirement (not payable)</span>
                  <span className="font-mono-code">{formatINR(quote.planningEstimate.scenarioCashRequirementINR, true)}</span>
                </div>
                {quote.planningEstimate.monthlyLeaseOngoingINR > 0 && (
                  <div className="flex justify-between"><span>Ongoing monthly lease assumption (unquoted)</span><span className="font-mono-code">{formatINR(quote.planningEstimate.monthlyLeaseOngoingINR, true)}</span></div>
                )}
                <div className="pt-2 text-[11px] opacity-80">
                  <strong>Scenario cost drivers (not an invoice audit):</strong> {quote.scenarioCostReview.topCostDrivers.join(' · ')}
                </div>
                <button onClick={() => void executeAcquire()} className="w-full mt-2 bh-btn-primary py-2.5 text-xs font-bold">
                  Add Scenario Aircraft (No Order or Payment)
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {tab === 'MAINT_RETIRE' && (
        fleet.length === 0 ? (
          <div className="bh-card p-8 text-center text-sm opacity-80">
            No scenario aircraft records yet. Add one in the <strong>Buy / Lease Showroom</strong> to explore internal maintenance scenarios; these are not real maintenance records or CAR-145 sign-offs.
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {fleet.map((ac) => (
              <div key={ac._id} className="bh-card overflow-hidden space-y-3 text-xs pb-5">
                <div className="relative h-32 bg-[#1A0616]">
                  <img src={getAircraftPhoto(ac.modelCode)} alt={ac.modelCode} className="w-full h-full object-cover" />
                  <div className="absolute inset-0 bg-gradient-to-t from-[#47143D]/90 to-transparent" />
                  <div className="absolute bottom-2.5 left-4 right-4 flex items-center justify-between text-[#F8F3E8]">
                    <span className="font-bold text-sm">{ac.registration} · {ac.modelCode} ({ac.ageYears} yrs)</span>
                    <TermTooltip term="CAR-145">{ac.status}</TermTooltip>
                  </div>
                </div>
                <div className="px-5 space-y-3">
                  <div>Daily Check: {ac.maintenance.lastDailyCheckSimDate} · A-Check: {Math.round(ac.maintenance.hoursSinceACheck)}/{ac.maintenance.aCheckIntervalHours}h</div>
                  <div className="flex flex-wrap gap-2">
                    {(['DAILY', 'A_CHECK', 'C_CHECK', 'D_CHECK', 'FAULT_REPAIR'] as const).map((chk) => (
                      <button key={chk} onClick={() => void performCheck(ac._id, chk)} className="bh-btn-outline px-2.5 py-1 text-[11px] inline-flex items-center gap-1">
                        <Wrench className="w-3 h-3" /> {chk}
                      </button>
                    ))}
                  </div>
                  {ac.ageYears >= 18 && (
                    <div className="pt-2 border-t border-[#C9A24B]/30 space-y-1.5">
                      <div className="font-semibold text-[#8F2438] dark:text-[#EB6E82]">Aging Aircraft Retirement Options (DGCA Rules):</div>
                      <div className="flex flex-wrap gap-2">
                        {(['SELL', 'LEASE_OUT', 'CARGO_CONVERT', 'RETIRE_PARTS'] as const).map((act) => (
                          <button key={act} onClick={() => void retirePlane(ac._id, act)} className="bh-btn-primary px-2.5 py-1 text-[11px]">
                            {act}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              </div>
            ))}
          </div>
        )
      )}
    </div>
  );
};
