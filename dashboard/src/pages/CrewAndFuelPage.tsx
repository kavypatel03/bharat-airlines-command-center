import React, { useEffect, useState } from 'react';
import { Users, Fuel, ShieldCheck, UserPlus, AlertTriangle, Calculator } from 'lucide-react';
import { apiGet, apiPost, formatINR } from '../api/client.js';
import { ProvenanceBadge, TermTooltip } from '../components/AviationUi.js';

interface StaffRow {
  _id: string;
  employeeCode: string;
  fullName: string;
  role: string;
  department: string;
  baseIata: string;
  typeRatings: string[];
  monthlySalaryINR: number;
  status: string;
  dutyStats: { dutyHoursToday: number; flightHoursLast7d: number };
  equipmentIssued: Array<{ item: string; costINR: number; vendor: string }>;
}

interface FuelBoardRow {
  iata: string;
  city: string;
  country: string;
  isDomesticIndia: boolean;
  preferredSupplier: string;
  localPrice: number;
  currency: string;
  fxRateToINR: number;
  effectivePriceINRPerLiter: number;
  provenance: 'REAL_PUBLIC' | 'SIMULATED';
  stations: Array<{ supplier: string; pricePerLiterLocal: number; currency: string }>;
}

export const CrewAndFuelPage: React.FC<{ initialSection: 'CREW' | 'FUEL'; onRefreshGlobal: () => void }> = ({
  initialSection,
  onRefreshGlobal,
}) => {
  const [section, setSection] = useState<'CREW' | 'FUEL'>(initialSection);
  const [crewData, setCrewData] = useState<{
    staff: StaffRow[];
    roleSummary: Record<string, number>;
    totalMonthlyPayrollINR: number;
    hiringPlans: Array<{ _id: string; title: string; status: string; costBreakdownINR: { totalINR: number; trainingAndSimulator: number; uniformsAndGear: number } }>;
    crewHotels: Array<{ hotelName: string; city: string; guaranteedRoomLimit: number; roomsBooked: number; ourRatePerNightINR: number }>;
  } | null>(null);
  const [rosterResult, setRosterResult] = useState<{ assignedCount: number; ruleViolations: Array<{ flightNumber: string; reason: string }> } | null>(null);
  const [hireRole, setHireRole] = useState('CAPTAIN');
  const [hireCount, setHireCount] = useState(2);
  const [hireBase, setHireBase] = useState('DEL');
  const [hireAircraftType, setHireAircraftType] = useState('A320neo');
  const [simMode, setSimMode] = useState<'RENTED_SIMULATOR' | 'OWN_SIMULATOR'>('RENTED_SIMULATOR');
  const [crewErr, setCrewErr] = useState('');
  const [crewMsg, setCrewMsg] = useState('');
  const [fuelData, setFuelData] = useState<{ airportFuelBoard: FuelBoardRow[]; fxRates: Array<{ pair: string; rateToINR: number; provenance: 'REAL_PUBLIC' | 'SIMULATED' }> } | null>(null);
  const [tankerForm, setTankerForm] = useState({ originIata: 'DXB', destinationIata: 'BOM', tripFuelLiters: 9200, flightTimeHours: 3.3 });
  const [tankerResult, setTankerResult] = useState<{
    originPriceINRPerLiter: number;
    destPriceINRPerLiter: number;
    reservesRequired: { contingencyReserveLiters: number; alternateAirportLiters: number; goAroundFuelLiters: number };
    tankering: { recommendedTankerLiters: number; extraWeightBurnLiters: number; netSavingINR: number; formulaNote: string };
    spikeScenario: { normalCostINR: number; spikePlus30CostINR: number; marginErosionINR: number };
  } | null>(null);

  useEffect(() => {
    setSection(initialSection);
  }, [initialSection]);

  const load = async () => {
    const [cRes, fRes] = await Promise.all([apiGet<typeof crewData>('/crew'), apiGet<typeof fuelData>('/fuel')]);
    setCrewData(cRes);
    setFuelData(fRes);
  };

  useEffect(() => {
    void load();
  }, []);

  const runRoster = async () => {
    const r = await apiPost<typeof rosterResult>('/crew/roster/generate', {});
    setRosterResult(r);
  };

  const executeHire = async () => {
    setCrewErr('');
    setCrewMsg('');
    try {
      await apiPost('/crew/hiring', { role: hireRole, headcount: hireCount, baseIata: hireBase, aircraftType: hireAircraftType, simulatorMode: simMode });
      setCrewMsg(`Recruited ${hireCount}× ${hireRole} (${hireAircraftType} rated) stationed at ${hireBase}. Uniforms, diaries & training recorded.`);
      await load();
      onRefreshGlobal();
    } catch (err) {
      setCrewErr((err as Error).message);
    }
  };

  const calcTanker = async () => {
    const r = await apiPost<typeof tankerResult>('/fuel/plan', tankerForm);
    setTankerResult(r);
  };

  const switchSupplier = async (iata: string, supplierName: string) => {
    await apiPost('/fuel/supplier', { iata, supplierName });
    await load();
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-heading text-3xl font-bold">
            {section === 'CREW' ? 'Crew, Workforce & DGCA FDTL Rostering' : 'Aviation Fuel, FX Rates & Breguet Tankering'}
          </h1>
          <p className="text-xs opacity-75">
            {section === 'CREW'
              ? 'All 19 aviation roles, FDTL duty/rest rules, type-rating simulator costs, uniforms & fixed crew layover hotels.'
              : 'Indian PSU monthly ATF vs international airport fuel prices, currency conversions & weight-penalty tankering math.'}
          </p>
        </div>
        <div className="flex gap-2">
          <button onClick={() => setSection('CREW')} className={`px-3.5 py-2 rounded-xl text-xs font-semibold ${section === 'CREW' ? 'bh-btn-primary' : 'bh-btn-outline'}`}>
            Crew &amp; HR
          </button>
          <button onClick={() => setSection('FUEL')} className={`px-3.5 py-2 rounded-xl text-xs font-semibold ${section === 'FUEL' ? 'bh-btn-primary' : 'bh-btn-outline'}`}>
            Fuel &amp; Tankering
          </button>
        </div>
      </div>

      {section === 'CREW' && crewData && (
        <div className="space-y-6">
          {crewMsg && <div className="p-3.5 rounded-xl bg-[#2D6A4F]/15 border border-[#2D6A4F]/40 text-xs font-semibold">✓ {crewMsg}</div>}
          {crewErr && <div className="p-3.5 rounded-xl bg-[#8F2438]/15 border border-[#8F2438]/40 text-xs font-semibold text-[#8F2438] dark:text-[#EB6E82]">⚠ {crewErr}</div>}

          <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
            <div className="bh-card p-5 space-y-3 text-xs">
              <div className="font-bold text-sm flex items-center gap-2">
                <ShieldCheck className="w-4 h-4 text-[#C9A24B]" /> <TermTooltip term="FDTL">AI FDTL Rostering Engine</TermTooltip>
              </div>
              <p className="opacity-80">Total Monthly Payroll: <strong className="font-mono-code">{formatINR(crewData.totalMonthlyPayrollINR, true)}</strong> across {crewData.staff.length} staff.</p>
              <button onClick={runRoster} className="bh-btn-primary w-full py-2 font-semibold">Generate &amp; Validate DGCA Roster</button>
              {rosterResult && (
                <div className="p-3 rounded-xl bg-black/5 dark:bg-white/5 space-y-1">
                  <div>Assigned Flights: <strong>{rosterResult.assignedCount}</strong></div>
                  {rosterResult.ruleViolations.length > 0 && (
                    <div className="text-[#8F2438] dark:text-[#EB6E82]">
                      Flagged Rule Gaps ({rosterResult.ruleViolations.length}): {rosterResult.ruleViolations[0].reason}
                    </div>
                  )}
                </div>
              )}
            </div>

            <div className="bh-card p-5 space-y-3 text-xs">
              <div className="font-bold text-sm flex items-center gap-2">
                <UserPlus className="w-4 h-4 text-[#C9A24B]" /> Hiring, Type Ratings &amp; Small Gear
              </div>
              <div className="grid grid-cols-2 gap-2">
                <select value={hireRole} onChange={(e) => setHireRole(e.target.value)} className="p-2 rounded-lg border border-[#C9A24B]/40 bg-transparent">
                  {['CAPTAIN', 'FIRST_OFFICER', 'PURSER', 'CABIN_ATTENDANT', 'LAME', 'GROUND_HANDLER', 'PUSHBACK_TUG_DRIVER', 'DISPATCHER'].map((r) => (
                    <option key={r} value={r} className="text-black">{r}</option>
                  ))}
                </select>
                <input type="number" min={1} max={12} value={hireCount} onChange={(e) => setHireCount(Number(e.target.value))} className="p-2 rounded-lg border border-[#C9A24B]/40 bg-transparent" />
              </div>
              <div className="grid grid-cols-2 gap-2">
                <select value={hireAircraftType} onChange={(e) => setHireAircraftType(e.target.value)} className="p-2 rounded-lg border border-[#C9A24B]/40 bg-transparent">
                  {['A320neo', 'A321XLR', 'B737 MAX 8', 'B787-9', 'A350-900'].map((m) => (
                    <option key={m} value={m} className="text-black">Rating: {m}</option>
                  ))}
                </select>
                <select value={hireBase} onChange={(e) => setHireBase(e.target.value)} className="p-2 rounded-lg border border-[#C9A24B]/40 bg-transparent">
                  {['DEL', 'BOM', 'BLR', 'AMD', 'HYD'].map((b) => (
                    <option key={b} value={b} className="text-black">Base: {b}</option>
                  ))}
                </select>
              </div>
              <select value={simMode} onChange={(e) => setSimMode(e.target.value as typeof simMode)} className="w-full p-2 rounded-lg border border-[#C9A24B]/40 bg-transparent">
                <option value="RENTED_SIMULATOR" className="text-black">Rent Simulator Time (Save CapEx)</option>
                <option value="OWN_SIMULATOR" className="text-black">Buy Level-D Full Simulator (₹115 Cr)</option>
              </select>
              <button onClick={() => void executeHire()} className="bh-btn-outline w-full py-2 font-semibold">MD Execute Hiring &amp; Issue Uniforms/Diaries</button>
            </div>

            <div className="bh-card p-5 space-y-2 text-xs">
              <div className="font-bold text-sm flex items-center gap-2"><Users className="w-4 h-4 text-[#C9A24B]" /> Fixed Crew Layover Hotel Blocks</div>
              <p className="opacity-75">Strictly isolated from customer free-sale rooms for legal crew rest:</p>
              {crewData.crewHotels.map((ch, idx) => (
                <div key={idx} className="p-2.5 rounded-xl bg-black/5 dark:bg-white/5">
                  <div className="font-semibold">{ch.hotelName}</div>
                  <div>{ch.city} · {ch.roomsBooked}/{ch.guaranteedRoomLimit} crew rooms · {formatINR(ch.ourRatePerNightINR)}/night</div>
                </div>
              ))}
            </div>
          </div>

          <div className="bh-card p-5">
            <h2 className="font-heading text-xl font-bold mb-3">Aviation Workforce Directory ({crewData.staff.length} Staff Employed)</h2>
            {crewData.staff.length === 0 ? (
              <div className="p-6 text-center text-xs opacity-80 border border-dashed border-[#C9A24B]/45 rounded-xl">
                0 employees hired yet (Day-0 Startup). Once Seed Capital is injected in Finance, hire rated Captains (`A320neo`), Cabin Crew &amp; LAME Engineers above!
              </div>
            ) : (
              <div className="overflow-x-auto">
              <table className="w-full text-xs text-left">
                <thead>
                  <tr className="border-b border-[#C9A24B]/30 opacity-75">
                    <th className="py-2 pr-3">Code</th>
                    <th className="py-2 pr-3">Name</th>
                    <th className="py-2 pr-3">Role</th>
                    <th className="py-2 pr-3">Base</th>
                    <th className="py-2 pr-3">Type Ratings</th>
                    <th className="py-2 pr-3">Salary/Mo</th>
                    <th className="py-2 pr-3">7d Flight Hrs</th>
                    <th className="py-2">Status &amp; Gear</th>
                  </tr>
                </thead>
                <tbody>
                  {crewData.staff.map((s) => (
                    <tr key={s._id} className="border-b border-[#C9A24B]/15">
                      <td className="py-2 pr-3 font-mono-code">{s.employeeCode}</td>
                      <td className="py-2 pr-3 font-semibold">{s.fullName}</td>
                      <td className="py-2 pr-3">{s.role}</td>
                      <td className="py-2 pr-3 font-mono-code">{s.baseIata}</td>
                      <td className="py-2 pr-3">{s.typeRatings.join(', ') || 'Station Role'}</td>
                      <td className="py-2 pr-3 font-mono-code">{formatINR(s.monthlySalaryINR)}</td>
                      <td className="py-2 pr-3 font-mono-code">{s.dutyStats.flightHoursLast7d}h</td>
                      <td className="py-2">
                        <span className="px-2 py-0.5 rounded-full bg-[#47143D]/12 font-semibold mr-1">{s.status}</span>
                        {s.status !== 'SICK_LEAVE' && (
                          <button
                            onClick={() => void apiPost(`/crew/${s._id}/sick-call`, {}).then(() => load())}
                            className="text-[10px] underline opacity-75 hover:opacity-100"
                          >
                            Test Sick Call
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            )}
          </div>
        </div>
      )}

      {section === 'FUEL' && fuelData && (
        <div className="space-y-6">
          <div className="p-3.5 rounded-xl bg-[#47143D]/10 border border-[#C9A24B]/40 text-xs flex flex-wrap items-center justify-between gap-2">
            <div>
              <strong>Aviation Quality Rule:</strong> Jet A-1 obeys one strict ASTM D1655 quality standard everywhere. Suppliers compete strictly on net price, taxes, FX rate &amp; delivery terms.
            </div>
            <div className="flex gap-2">
              {fuelData.fxRates.map((fx) => (
                <span key={fx.pair} className="px-2 py-0.5 rounded-lg bg-black/5 dark:bg-white/10 font-mono-code text-[11px]">
                  {fx.pair.replace('_INR', '')}=₹{fx.rateToINR}
                </span>
              ))}
            </div>
          </div>

          <div className="bh-card p-5 space-y-4">
            <h2 className="font-heading text-xl font-bold flex items-center gap-2">
              <Calculator className="w-5 h-5 text-[#C9A24B]" /> <TermTooltip term="Tankering">Breguet Weight-Penalty Tankering &amp; Fuel Spike Simulator</TermTooltip>
            </h2>
            <div className="grid grid-cols-1 sm:grid-cols-4 gap-3 text-xs">
              <input value={tankerForm.originIata} onChange={(e) => setTankerForm((p) => ({ ...p, originIata: e.target.value.toUpperCase() }))} placeholder="Origin (DXB)" className="p-2.5 rounded-xl border border-[#C9A24B]/40 bg-transparent" />
              <input value={tankerForm.destinationIata} onChange={(e) => setTankerForm((p) => ({ ...p, destinationIata: e.target.value.toUpperCase() }))} placeholder="Dest (BOM)" className="p-2.5 rounded-xl border border-[#C9A24B]/40 bg-transparent" />
              <input type="number" value={tankerForm.tripFuelLiters} onChange={(e) => setTankerForm((p) => ({ ...p, tripFuelLiters: Number(e.target.value) }))} className="p-2.5 rounded-xl border border-[#C9A24B]/40 bg-transparent" />
              <button onClick={calcTanker} className="bh-btn-primary py-2.5 font-semibold">Optimize Refuel &amp; Test +30% Spike</button>
            </div>
            {tankerResult && (
              <div className="grid grid-cols-1 md:grid-cols-3 gap-4 text-xs pt-2">
                <div className="p-3.5 rounded-xl bg-black/5 dark:bg-white/5 space-y-1">
                  <div className="font-bold text-[#C9A24B]">Station Price Arbitrage</div>
                  <div>{tankerForm.originIata}: ₹{tankerResult.originPriceINRPerLiter}/L vs {tankerForm.destinationIata}: ₹{tankerResult.destPriceINRPerLiter}/L</div>
                  <div>Reserves: Contingency {tankerResult.reservesRequired.contingencyReserveLiters}L + Alt {tankerResult.reservesRequired.alternateAirportLiters}L + Go-Around {tankerResult.reservesRequired.goAroundFuelLiters}L</div>
                </div>
                <div className="p-3.5 rounded-xl bg-[#2D6A4F]/10 border border-[#2D6A4F]/30 space-y-1">
                  <div className="font-bold text-[#2D6A4F] dark:text-[#58B987]">Net Tankering Result</div>
                  <div>Extra Uplift: <strong>{tankerResult.tankering.recommendedTankerLiters} L</strong> (Extra Weight Burn: {tankerResult.tankering.extraWeightBurnLiters} L)</div>
                  <div>Net Saving: <strong className="font-mono-code text-sm">{formatINR(tankerResult.tankering.netSavingINR)}</strong></div>
                  <div className="text-[11px] opacity-80">{tankerResult.tankering.formulaNote}</div>
                </div>
                <div className="p-3.5 rounded-xl bg-[#8F2438]/10 border border-[#8F2438]/30 space-y-1">
                  <div className="font-bold text-[#8F2438] dark:text-[#EB6E82] flex items-center gap-1"><AlertTriangle className="w-3.5 h-3.5" /> +30% Fuel Spike Shock</div>
                  <div>Normal Trip Fuel: {formatINR(tankerResult.spikeScenario.normalCostINR)}</div>
                  <div>Spike +30%: {formatINR(tankerResult.spikeScenario.spikePlus30CostINR)}</div>
                  <div>Margin Hit: <strong>{formatINR(tankerResult.spikeScenario.marginErosionINR)}</strong></div>
                </div>
              </div>
            )}
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {fuelData.airportFuelBoard.map((ap) => (
              <div key={ap.iata} className="bh-card p-4 space-y-2 text-xs">
                <div className="flex items-center justify-between">
                  <span className="font-bold text-sm flex items-center gap-1.5"><Fuel className="w-4 h-4 text-[#C9A24B]" /> {ap.city} ({ap.iata})</span>
                  <ProvenanceBadge type={ap.provenance} />
                </div>
                <div className="font-mono-code text-lg font-bold text-[#47143D] dark:text-[#C9A24B]">
                  ₹{ap.effectivePriceINRPerLiter} / L
                </div>
                <div className="opacity-75">Local: {ap.localPrice} {ap.currency} (FX ×{ap.fxRateToINR})</div>
                <div className="pt-1 space-y-1">
                  {ap.stations.map((st) => (
                    <button
                      key={st.supplier}
                      onClick={() => void switchSupplier(ap.iata, st.supplier)}
                      className={`w-full text-left px-2.5 py-1.5 rounded-lg border text-[11px] flex justify-between ${
                        st.supplier === ap.preferredSupplier ? 'border-[#C9A24B] bg-[#C9A24B]/12 font-semibold' : 'border-transparent bg-black/5 dark:bg-white/5'
                      }`}
                    >
                      <span>{st.supplier}</span>
                      <span>{st.pricePerLiterLocal} {st.currency}</span>
                    </button>
                  ))}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
};
