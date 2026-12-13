import React, { useEffect, useState } from 'react';
import { Landmark, Scale, ShieldAlert, FileSpreadsheet, Calculator, CheckCircle2, XCircle, PlusCircle } from 'lucide-react';
import { BarChart, Bar, XAxis, YAxis, Tooltip, ResponsiveContainer } from 'recharts';
import { apiGet, apiPost, formatINR } from '../api/client.js';
import { TermTooltip, type DrilldownPayload } from '../components/AviationUi.js';

const FINANCE_SUBSECTIONS = [
  { key: 'LOANS', label: 'Loans & EMIs' },
  { key: 'LEASES', label: 'Aircraft Leases' },
  { key: 'AIRCRAFT_PURCHASES', label: 'Aircraft Purchases' },
  { key: 'INVESTOR_SHARES', label: 'Investors & Shares' },
  { key: 'OPERATING_EXPENSES', label: 'Operating Expenses' },
  { key: 'SALARIES_HIRING', label: 'Salaries & Hiring' },
  { key: 'FUEL_PAYMENTS', label: 'Fuel Payments' },
  { key: 'HOTEL_TAXI_BUS', label: 'Hotels, Taxis & Bus' },
  { key: 'TAXES_DUTIES', label: 'Taxes & Duties' },
  { key: 'AUDIT_NOTES', label: 'Audit Notes' },
] as const;

export const FinanceAndLegalPages: React.FC<{
  activeSection: 'FINANCE' | 'LEGAL';
  onRefreshGlobal: () => void;
  onDrilldown: (payload: DrilldownPayload) => void;
}> = ({ activeSection, onRefreshGlobal, onDrilldown }) => {
  const [finTab, setFinTab] = useState<'OVERVIEW' | 'AI_BANK' | 'STRESS' | 'SUBSECTIONS'>('OVERVIEW');
  const [finData, setFinData] = useState<{
    cashBalanceINR: number;
    cashRunwayDays: number;
    kpis: { seatLoadFactorPct: number; caskINR: number; raskINR: number; yieldPerRpkINR: number; breakEvenLoadFactorPct: number };
    routePnl: Array<{ routeCode: string; profitINR: number; loadFactorPct: number; revINR: number; costINR: number }>;
    loans: Array<{
      loanCode: string;
      requestedAmountINR: number;
      approvedAmountINR: number;
      interestRatePct: number;
      monthlyEmiINR: number;
      status: string;
      bankEvaluation: { dscrRatio: number; debtToEquityRatio: number; collateralCoveragePct: number; rbiNormStatus: string; hardQuestions: string[]; decisionReason: string };
    }>;
  } | null>(null);

  const [loanForm, setLoanForm] = useState({
    requestedAmountINR: 1500000000,
    tenureMonths: 60,
    purpose: 'Hub working capital & A321XLR spares pool',
    collateralOffered: 'Aircraft spares & cash escrow',
    mdPitchExplanation: 'Positive route RASK above CASK across DEL-SIN and AMD-DXB supports 1.4x DSCR.',
  });
  const [loanResult, setLoanResult] = useState<{ loan: { status: string; bankEvaluation: { decisionReason: string; hardQuestions: string[]; dscrRatio: number; debtToEquityRatio: number } } } | null>(null);

  const [stressForm, setStressForm] = useState({ fuelSpikePct: 30, inrDepreciationPct: 10, groundedAircraftCount: 1, demandDropPct: 18, extendedFogDays: 25 });
  const [stressOut, setStressOut] = useState<{
    scenarios: {
      bestCase: { projectedCash12MoINR: number; monthlyProfitLossINR: number; note: string };
      expectedCase: { projectedCash12MoINR: number; monthlyProfitLossINR: number; note: string };
      worstCase: { projectedCash12MoINR: number; monthlyProfitLossINR: number; note: string };
    };
  } | null>(null);
  const [monteCarlo, setMonteCarlo] = useState<{ p10_worst_case_12m_cash_inr: number; p50_expected_12m_cash_inr: number; p90_best_case_12m_cash_inr: number; probability_cash_below_zero: number } | null>(null);

  const [subSecKey, setSubSecKey] = useState<string>('LOANS');
  const [subSecData, setSubSecData] = useState<{
    totalInflowINR: number;
    totalOutflowINR: number;
    netINR: number;
    totalTaxINR: number;
    entries: Array<{ entryNumber: number; simDate: string; direction: string; amountINR: number; vendorOrCounterparty: string; reason: string; mdDecision: string }>;
  } | null>(null);

  const [expForm, setExpForm] = useState({ category: 'STATIONERY_DIARIES_PENS', description: 'Crew flight log diaries & royal pens', vendor: 'PrintCraft Delhi', amountINR: 48000 });
  const [equityForm, setEquityForm] = useState({
    roundName: 'Founder Seed Equity Round',
    instrument: 'SEED_CAPITAL' as 'SEED_CAPITAL' | 'PRIVATE_EQUITY' | 'IPO',
    investorName: 'Managing Director Promoter Group',
    amountRaisedINR: 2500000000,
    equityDilutedPct: 100,
  });
  const [finMsg, setFinMsg] = useState('');
  const [legalData, setLegalData] = useState<{
    disclaimer: string;
    ruleLibrary: Array<{ id: string; jurisdiction: string; title: string; summary: string }>;
    blockedItems: Array<{ checkCode: string; entityType: string; entitySummary: string; blockedReasons: string[] }>;
    logs: Array<{ checkCode: string; entityType: string; entitySummary: string; passed: boolean; checkedAt: string }>;
  } | null>(null);
  const [legalTestOut, setLegalTestOut] = useState<{ passed: boolean; blockedReasons: string[]; disclaimer: string } | null>(null);

  const loadFinance = async () => {
    const f = await apiGet<typeof finData>('/finance/dashboard');
    setFinData(f);
  };

  useEffect(() => {
    if (activeSection === 'FINANCE') {
      void loadFinance();
    } else {
      void apiGet<typeof legalData>('/legal').then(setLegalData);
    }
  }, [activeSection]);

  useEffect(() => {
    if (activeSection === 'FINANCE' && finTab === 'SUBSECTIONS') {
      void apiGet<typeof subSecData>(`/finance/subsections/${subSecKey}`).then(setSubSecData);
    }
  }, [activeSection, finTab, subSecKey]);

  const applyLoan = async () => {
    const res = await apiPost<typeof loanResult>('/finance/loans/apply', loanForm);
    setLoanResult(res);
    await loadFinance();
    onRefreshGlobal();
  };

  const runStressAndMonteCarlo = async () => {
    const [st, mc] = await Promise.all([
      apiPost<typeof stressOut>('/finance/stress-test', stressForm),
      apiPost<typeof monteCarlo>('/ml/monte-carlo', { starting_cash_inr: finData?.cashBalanceINR ?? 18000000000 }),
    ]);
    setStressOut(st);
    setMonteCarlo(mc);
  };

  const submitSmallExpense = async () => {
    await apiPost('/finance/expenses', { ...expForm, executeByMd: true });
    await loadFinance();
    onRefreshGlobal();
  };

  const raiseEquityRound = async () => {
    setFinMsg('');
    const res = await apiPost<{ round: { investorAgentAssessment: string } }>('/finance/equity', equityForm);
    setFinMsg(`Capital raised successfully! ${res.round.investorAgentAssessment}`);
    await loadFinance();
    onRefreshGlobal();
  };

  const testBlockedOffer = async () => {
    const res = await apiPost<typeof legalTestOut>('/legal/check', {
      entityType: 'OFFER',
      entitySummary: 'Test offer with fake crossed-out comparison price & missing tax',
      data: { fakeCrossedOutPriceINR: 18000, realCompetitorOrWebsitePriceINR: 11000, hiddenFeesINR: 1400 },
    });
    setLegalTestOut(res);
    const updated = await apiGet<typeof legalData>('/legal');
    setLegalData(updated);
  };

  if (activeSection === 'LEGAL') {
    return (
      <div className="space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="font-heading text-3xl font-bold">Legal &amp; Compliance Gatekeeper</h1>
            <p className="text-xs opacity-75">Pre-publish automated rules engine for DGCA, CPA 2019, DPDP Act 2023, EU261 &amp; UK261.</p>
          </div>
          <button onClick={testBlockedOffer} className="bh-btn-primary px-4 py-2 text-xs font-semibold">
            Simulate Non-Compliant Offer Block
          </button>
        </div>

        {legalData && (
          <>
            <div className="p-4 rounded-xl bg-[#9C6B19]/15 border border-[#C9A24B]/45 text-xs">
              <strong>Important Legal Notice:</strong> {legalData.disclaimer}
            </div>

            {legalTestOut && (
              <div className="p-4 rounded-xl bg-[#8F2438]/15 border border-[#8F2438]/40 text-xs space-y-1">
                <div className="font-bold flex items-center gap-1.5 text-[#8F2438] dark:text-[#EB6E82]">
                  <ShieldAlert className="w-4 h-4" /> Gatekeeper Blocked Offer:
                </div>
                {legalTestOut.blockedReasons.map((r, i) => <div key={i}>• {r}</div>)}
              </div>
            )}

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {legalData.ruleLibrary.map((rule) => (
                <div key={rule.id} className="bh-card p-5 space-y-1.5 text-xs">
                  <div className="font-bold text-[#C9A24B] uppercase">{rule.jurisdiction}</div>
                  <div className="font-heading text-xl font-bold">{rule.title}</div>
                  <p className="opacity-85">{rule.summary}</p>
                </div>
              ))}
            </div>

            <div className="bh-card p-5 space-y-3 text-xs">
              <h2 className="font-heading text-xl font-bold">Blocked Items &amp; Compliance Audit Log ({legalData.logs.length})</h2>
              <div className="space-y-2 max-h-72 overflow-y-auto">
                {legalData.logs.slice(0, 20).map((l) => (
                  <div key={l.checkCode} className="p-2.5 rounded-xl bg-black/5 dark:bg-white/5 flex items-center justify-between gap-2">
                    <div>
                      <span className="font-mono-code font-bold mr-2">{l.checkCode}</span>
                      <span>[{l.entityType}] {l.entitySummary}</span>
                    </div>
                    {l.passed ? (
                      <span className="inline-flex items-center gap-1 text-[#2D6A4F] font-semibold"><CheckCircle2 className="w-3.5 h-3.5" /> PASSED</span>
                    ) : (
                      <span className="inline-flex items-center gap-1 text-[#8F2438] font-semibold"><XCircle className="w-3.5 h-3.5" /> BLOCKED</span>
                    )}
                  </div>
                ))}
              </div>
            </div>
          </>
        )}
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-heading text-3xl font-bold">Finance, Unit Economics &amp; Independent AI Bank</h1>
          <p className="text-xs opacity-75">Daily cash balance, Best/Worst stress scenarios, RBI-norms AI Bank &amp; 10 immutable sub-ledgers.</p>
        </div>
        <div className="flex flex-wrap gap-2">
          {(['OVERVIEW', 'AI_BANK', 'STRESS', 'SUBSECTIONS'] as const).map((t) => (
            <button key={t} onClick={() => setFinTab(t)} className={`px-3.5 py-2 rounded-xl text-xs font-semibold ${finTab === t ? 'bh-btn-primary' : 'bh-btn-outline'}`}>
              {t === 'OVERVIEW' ? 'Cash, KPIs & Expenses' : t === 'AI_BANK' ? 'AI Bank Loan Desk' : t === 'STRESS' ? 'Best/Worst Stress Test' : '10 Sub-Ledgers'}
            </button>
          ))}
        </div>
      </div>

      {finTab === 'OVERVIEW' && finData && (
        <div className="space-y-6">
          {finMsg && (
            <div className="p-3.5 rounded-xl bg-[#2D6A4F]/15 border border-[#2D6A4F]/40 text-xs font-semibold">
              ✓ {finMsg}
            </div>
          )}

          {/* Day-0 Seed Equity & Private Capital Raising Panel */}
          <div className="bh-card p-5 space-y-3 text-xs border-l-4 border-l-[#C9A24B]">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="font-heading text-2xl font-bold flex items-center gap-2">
                  <Landmark className="w-5 h-5 text-[#C9A24B]" /> Founder Seed Equity, Private Investors &amp; IPO Capital
                </h2>
                <p className="opacity-75">
                  Raise Day-0 promoter equity from ₹0 or close investor tranches to fund aircraft lease deposits, crew hiring &amp; RBI loan equity base.
                </p>
              </div>
              <div className="font-mono-code font-bold text-sm text-[#C9A24B]">
                Current Cash: {formatINR(finData.cashBalanceINR, true)}
              </div>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
              <label className="space-y-1">
                <span className="font-semibold">Instrument</span>
                <select
                  value={equityForm.instrument}
                  onChange={(e) => setEquityForm((p) => ({ ...p, instrument: e.target.value as typeof equityForm.instrument }))}
                  className="w-full p-2.5 rounded-xl border border-[#C9A24B]/40 bg-transparent"
                >
                  <option value="SEED_CAPITAL" className="text-black">Promoter Seed Capital</option>
                  <option value="PRIVATE_EQUITY" className="text-black">Private Equity Tranche</option>
                  <option value="IPO" className="text-black">Public IPO Issue</option>
                </select>
              </label>
              <label className="space-y-1">
                <span className="font-semibold">Investor / Source</span>
                <input
                  value={equityForm.investorName}
                  onChange={(e) => setEquityForm((p) => ({ ...p, investorName: e.target.value }))}
                  className="w-full p-2.5 rounded-xl border border-[#C9A24B]/40 bg-transparent"
                />
              </label>
              <label className="space-y-1">
                <span className="font-semibold">Amount (INR)</span>
                <input
                  type="number"
                  value={equityForm.amountRaisedINR}
                  onChange={(e) => setEquityForm((p) => ({ ...p, amountRaisedINR: Number(e.target.value) }))}
                  className="w-full p-2.5 rounded-xl border border-[#C9A24B]/40 bg-transparent font-mono-code"
                />
              </label>
              <label className="space-y-1">
                <span className="font-semibold">Dilution %</span>
                <input
                  type="number"
                  min={1}
                  max={100}
                  value={equityForm.equityDilutedPct}
                  onChange={(e) => setEquityForm((p) => ({ ...p, equityDilutedPct: Number(e.target.value) }))}
                  className="w-full p-2.5 rounded-xl border border-[#C9A24B]/40 bg-transparent font-mono-code"
                />
              </label>
              <button onClick={() => void raiseEquityRound()} className="bh-btn-primary self-end py-2.5 px-4 font-bold">
                Raise Capital →
              </button>
            </div>
          </div>

          <div className="grid grid-cols-2 lg:grid-cols-5 gap-4 text-xs">
            <button onClick={() => onDrilldown({ title: 'Cash Runway', valueDisplay: `${finData.cashRunwayDays} Days`, formula: 'Cash Balance ÷ Estimated Daily Lease/EMI/Fuel/OpEx Burn', provenance: 'SIMULATED' })} className="bh-card p-4 text-left">
              <span className="opacity-70 block">Cash Runway</span>
              <strong className="text-2xl font-mono-code text-[#47143D] dark:text-[#C9A24B]">{finData.cashRunwayDays}d</strong>
            </button>
            <div className="bh-card p-4">
              <TermTooltip term="CASK">CASK</TermTooltip>
              <div className="text-2xl font-mono-code font-bold mt-1">₹{finData.kpis.caskINR}</div>
            </div>
            <div className="bh-card p-4">
              <TermTooltip term="RASK">RASK</TermTooltip>
              <div className="text-2xl font-mono-code font-bold mt-1">₹{finData.kpis.raskINR}</div>
            </div>
            <div className="bh-card p-4">
              <TermTooltip term="Yield">Yield / RPK</TermTooltip>
              <div className="text-2xl font-mono-code font-bold mt-1">₹{finData.kpis.yieldPerRpkINR}</div>
            </div>
            <div className="bh-card p-4">
              <TermTooltip term="Break-Even LF">Break-Even LF</TermTooltip>
              <div className="text-2xl font-mono-code font-bold mt-1">{finData.kpis.breakEvenLoadFactorPct}%</div>
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <div className="bh-card p-5">
              <h2 className="font-heading text-xl font-bold mb-3">Route Profit &amp; Loss Comparison</h2>
              <div className="h-56">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={finData.routePnl}>
                    <XAxis dataKey="routeCode" tick={{ fontSize: 10 }} />
                    <YAxis tick={{ fontSize: 10 }} />
                    <Tooltip />
                    <Bar dataKey="profitINR" fill="#C9A24B" radius={[6, 6, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </div>

            <div className="bh-card p-5 space-y-3 text-xs">
              <h2 className="font-heading text-xl font-bold flex items-center gap-2"><PlusCircle className="w-5 h-5 text-[#C9A24B]" /> Record Expense (From Pens/Diaries to Ground Tugs)</h2>
              <div className="grid grid-cols-2 gap-2">
                <select value={expForm.category} onChange={(e) => setExpForm((p) => ({ ...p, category: e.target.value }))} className="p-2 rounded-xl border border-[#C9A24B]/40 bg-transparent">
                  {['STATIONERY_DIARIES_PENS', 'UNIFORMS_GEAR', 'GROUND_EQUIPMENT', 'CATERING', 'AIRPORT_CHARGES', 'MARKETING', 'INSURANCE', 'GST_TAX'].map((c) => (
                    <option key={c} value={c} className="text-black">{c}</option>
                  ))}
                </select>
                <input type="number" value={expForm.amountINR} onChange={(e) => setExpForm((p) => ({ ...p, amountINR: Number(e.target.value) }))} className="p-2 rounded-xl border border-[#C9A24B]/40 bg-transparent" />
              </div>
              <input value={expForm.description} onChange={(e) => setExpForm((p) => ({ ...p, description: e.target.value }))} className="w-full p-2 rounded-xl border border-[#C9A24B]/40 bg-transparent" placeholder="Item description" />
              <div className="flex gap-2">
                <button onClick={submitSmallExpense} className="bh-btn-primary px-4 py-2 font-semibold">MD Record &amp; Pay Expense</button>
                <button onClick={() => void apiPost('/finance/audit/run', {}).then(() => loadFinance())} className="bh-btn-outline px-4 py-2 font-semibold">Run Yearly Audit</button>
              </div>
            </div>
          </div>
        </div>
      )}

      {finTab === 'AI_BANK' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <div className="bh-card p-5 space-y-3 text-xs">
            <h2 className="font-heading text-2xl font-bold flex items-center gap-2">
              <Landmark className="w-5 h-5 text-[#C9A24B]" /> Apply to Independent AI Bank (RBI Prudential Norms)
            </h2>
            <p className="opacity-80">This independent AI credit committee has zero sentimentality—it tests <TermTooltip term="DSCR">DSCR</TermTooltip>, Debt/Equity, and collateral rigorously.</p>
            <div className="space-y-2">
              <label className="block">Loan Amount (INR)
                <input type="number" value={loanForm.requestedAmountINR} onChange={(e) => setLoanForm((p) => ({ ...p, requestedAmountINR: Number(e.target.value) }))} className="w-full mt-1 p-2.5 rounded-xl border border-[#C9A24B]/40 bg-transparent font-mono-code" />
              </label>
              <label className="block">Business Purpose
                <input value={loanForm.purpose} onChange={(e) => setLoanForm((p) => ({ ...p, purpose: e.target.value }))} className="w-full mt-1 p-2.5 rounded-xl border border-[#C9A24B]/40 bg-transparent" />
              </label>
              <label className="block">Collateral Offered
                <input value={loanForm.collateralOffered} onChange={(e) => setLoanForm((p) => ({ ...p, collateralOffered: e.target.value }))} className="w-full mt-1 p-2.5 rounded-xl border border-[#C9A24B]/40 bg-transparent" />
              </label>
              <label className="block">MD Pitch Explanation to Loan Officer
                <textarea rows={3} value={loanForm.mdPitchExplanation} onChange={(e) => setLoanForm((p) => ({ ...p, mdPitchExplanation: e.target.value }))} className="w-full mt-1 p-2.5 rounded-xl border border-[#C9A24B]/40 bg-transparent" />
              </label>
              <button onClick={applyLoan} className="bh-btn-primary w-full py-2.5 font-bold">Submit Formal Loan Application to AI Bank</button>
            </div>
          </div>

          <div className="bh-card p-5 space-y-3 text-xs">
            <h2 className="font-heading text-xl font-bold">AI Credit Committee Evaluation &amp; Hard Questions</h2>
            {loanResult ? (
              <div className="p-4 rounded-xl border border-[#C9A24B]/45 space-y-2">
                <div className="font-bold text-sm">{loanResult.loan.status} — DSCR {loanResult.loan.bankEvaluation.dscrRatio}x · D/E {loanResult.loan.bankEvaluation.debtToEquityRatio}x</div>
                <p>{loanResult.loan.bankEvaluation.decisionReason}</p>
                <div className="pt-2">
                  <strong className="text-[#C9A24B]">Bank Loan Officer Questions:</strong>
                  <ul className="list-disc pl-4 space-y-1 mt-1">
                    {loanResult.loan.bankEvaluation.hardQuestions.map((q, i) => <li key={i}>{q}</li>)}
                  </ul>
                </div>
              </div>
            ) : (
              <div className="space-y-2">
                {(finData?.loans ?? []).map((l) => (
                  <div key={l.loanCode} className="p-3 rounded-xl bg-black/5 dark:bg-white/5">
                    <div className="font-bold">{l.loanCode} · {l.status} · {formatINR(l.approvedAmountINR, true)} @ {l.interestRatePct}%</div>
                    <div className="opacity-80">{l.bankEvaluation.decisionReason}</div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {finTab === 'STRESS' && (
        <div className="bh-card p-5 space-y-4 text-xs">
          <h2 className="font-heading text-2xl font-bold flex items-center gap-2"><Calculator className="w-5 h-5 text-[#C9A24B]" /> Multi-Variable Stress Test &amp; Monte Carlo Range</h2>
          <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
            <label>Fuel Spike % <input type="number" value={stressForm.fuelSpikePct} onChange={(e) => setStressForm((p) => ({ ...p, fuelSpikePct: Number(e.target.value) }))} className="w-full p-2 rounded-xl border border-[#C9A24B]/40 bg-transparent mt-1" /></label>
            <label>INR Fall % <input type="number" value={stressForm.inrDepreciationPct} onChange={(e) => setStressForm((p) => ({ ...p, inrDepreciationPct: Number(e.target.value) }))} className="w-full p-2 rounded-xl border border-[#C9A24B]/40 bg-transparent mt-1" /></label>
            <label>Grounded Planes <input type="number" value={stressForm.groundedAircraftCount} onChange={(e) => setStressForm((p) => ({ ...p, groundedAircraftCount: Number(e.target.value) }))} className="w-full p-2 rounded-xl border border-[#C9A24B]/40 bg-transparent mt-1" /></label>
            <label>Demand Drop % <input type="number" value={stressForm.demandDropPct} onChange={(e) => setStressForm((p) => ({ ...p, demandDropPct: Number(e.target.value) }))} className="w-full p-2 rounded-xl border border-[#C9A24B]/40 bg-transparent mt-1" /></label>
            <button onClick={runStressAndMonteCarlo} className="bh-btn-primary self-end py-2.5 font-semibold">Run Best &amp; Worst Case</button>
          </div>
          {stressOut && (
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4 pt-2">
              <div className="p-4 rounded-xl bg-[#2D6A4F]/12 border border-[#2D6A4F]/35">
                <div className="font-bold text-[#2D6A4F] dark:text-[#58B987]">Best Case (12-Mo Cash)</div>
                <div className="text-xl font-bold font-mono-code mt-1">{formatINR(stressOut.scenarios.bestCase.projectedCash12MoINR, true)}</div>
                <p className="mt-1 opacity-80">{stressOut.scenarios.bestCase.note}</p>
              </div>
              <div className="p-4 rounded-xl bg-[#C9A24B]/12 border border-[#C9A24B]/40">
                <div className="font-bold text-[#9C6B19] dark:text-[#E8B954]">Expected Case (12-Mo Cash)</div>
                <div className="text-xl font-bold font-mono-code mt-1">{formatINR(stressOut.scenarios.expectedCase.projectedCash12MoINR, true)}</div>
                <p className="mt-1 opacity-80">{stressOut.scenarios.expectedCase.note}</p>
              </div>
              <div className="p-4 rounded-xl bg-[#8F2438]/12 border border-[#8F2438]/35">
                <div className="font-bold text-[#8F2438] dark:text-[#EB6E82]">Worst Case (12-Mo Cash)</div>
                <div className="text-xl font-bold font-mono-code mt-1">{formatINR(stressOut.scenarios.worstCase.projectedCash12MoINR, true)}</div>
                <p className="mt-1 opacity-80">{stressOut.scenarios.worstCase.note}</p>
              </div>
            </div>
          )}
          {monteCarlo && (
            <div className="p-3.5 rounded-xl bg-black/5 dark:bg-white/5">
              <strong>Python ML 1,000-Run Monte Carlo Band:</strong> P10 Worst {formatINR(monteCarlo.p10_worst_case_12m_cash_inr, true)} · P50 Expected {formatINR(monteCarlo.p50_expected_12m_cash_inr, true)} · P90 Best {formatINR(monteCarlo.p90_best_case_12m_cash_inr, true)} · Zero-Cash Risk {(monteCarlo.probability_cash_below_zero * 100).toFixed(1)}%
            </div>
          )}
        </div>
      )}

      {finTab === 'SUBSECTIONS' && (
        <div className="bh-card p-5 space-y-4 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="font-heading text-xl font-bold flex items-center gap-2"><FileSpreadsheet className="w-5 h-5 text-[#C9A24B]" /> Immutable Finance Sub-Section History (F6A)</h2>
            <a href={`/api/v1/finance/subsections/${subSecKey}?format=csv`} className="bh-btn-outline px-3 py-1.5 font-semibold">
              Export Sub-Section CSV
            </a>
          </div>
          <div className="flex flex-wrap gap-1.5">
            {FINANCE_SUBSECTIONS.map((s) => (
              <button key={s.key} onClick={() => setSubSecKey(s.key)} className={`px-3 py-1.5 rounded-lg text-[11px] font-semibold ${subSecKey === s.key ? 'bh-btn-primary' : 'bg-black/5 dark:bg-white/5'}`}>
                {s.label}
              </button>
            ))}
          </div>
          {subSecData && (
            <>
              <div className="grid grid-cols-3 gap-3 font-mono-code">
                <div className="p-3 rounded-xl bg-[#2D6A4F]/10">Inflows: <strong>{formatINR(subSecData.totalInflowINR, true)}</strong></div>
                <div className="p-3 rounded-xl bg-[#8F2438]/10">Outflows: <strong>{formatINR(subSecData.totalOutflowINR, true)}</strong></div>
                <div className="p-3 rounded-xl bg-[#C9A24B]/10">Taxes/GST: <strong>{formatINR(subSecData.totalTaxINR, true)}</strong></div>
              </div>
              <div className="space-y-1.5 max-h-64 overflow-y-auto">
                {subSecData.entries.map((e) => (
                  <div key={e.entryNumber} className="p-2.5 rounded-lg border border-[#C9A24B]/20 flex justify-between gap-2">
                    <div>
                      <span className="font-mono-code font-bold mr-2">#{e.entryNumber}</span>
                      <span>{e.reason}</span>
                    </div>
                    <span className="font-mono-code font-bold">{e.direction === 'OUTFLOW' ? '-' : '+'}{formatINR(e.amountINR, true)}</span>
                  </div>
                ))}
              </div>
            </>
          )}
        </div>
      )}
    </div>
  );
};
