import React, { useEffect, useState } from 'react';
import { CalendarDays, Landmark, UserRound, Wallet } from 'lucide-react';
import { apiGet, apiPost, formatINR } from '../api/client.js';

type MdProfileData = {
  md: { fullName: string; email: string };
  companyFoundedAt: string;
  currentSimulationTime: string;
  currentDayNumber: number;
  cashBalanceINR: number;
  mdMonthlySalaryINR: number;
  lastPayrollMonth: string | null;
  salaryReceivedINR: number;
  personalDrawsINR: number;
  personalContributionsINR: number;
  transactions: Array<{
    entryNumber: number;
    simDate: string;
    wallTimestamp: string;
    subSection: string;
    direction: string;
    amountINR: number;
    reason: string;
    resultSummary: string;
  }>;
};

export const MdProfilePage: React.FC<{ onRefreshGlobal: () => void }> = ({ onRefreshGlobal }) => {
  const [profile, setProfile] = useState<MdProfileData | null>(null);
  const [salaryDraft, setSalaryDraft] = useState('0');
  const [transactionKind, setTransactionKind] = useState<'PERSONAL_CONTRIBUTION' | 'PERSONAL_DRAW'>('PERSONAL_CONTRIBUTION');
  const [amountDraft, setAmountDraft] = useState('');
  const [reasonDraft, setReasonDraft] = useState('');
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const loadProfile = async () => {
    const data = await apiGet<MdProfileData>('/finance/md-profile');
    setProfile(data);
    setSalaryDraft(String(data.mdMonthlySalaryINR));
  };

  useEffect(() => {
    void loadProfile().catch((loadError: unknown) => {
      setError(loadError instanceof Error ? loadError.message : 'MD profile could not be loaded.');
    });
  }, []);

  const updateSalary = async () => {
    setError('');
    setMessage('');
    setBusy(true);
    try {
      const result = await apiPost<{ mdMonthlySalaryINR: number }>('/finance/md-profile/salary', {
        monthlySalaryINR: Number(salaryDraft),
      }, 'PATCH');
      setMessage(`Monthly MD salary set to ${formatINR(result.mdMonthlySalaryINR)}. It will be included in the monthly payroll and P&L.`);
      await loadProfile();
      onRefreshGlobal();
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : 'MD salary could not be updated.');
    } finally {
      setBusy(false);
    }
  };

  const recordPersonalTransaction = async (event: React.FormEvent) => {
    event.preventDefault();
    setError('');
    setMessage('');
    setBusy(true);
    try {
      const result = await apiPost<{ entry: { amountINR: number } }>('/finance/md-profile/transactions', {
        kind: transactionKind,
        amountINR: Number(amountDraft),
        reason: reasonDraft,
      });
      setMessage(
        transactionKind === 'PERSONAL_CONTRIBUTION'
          ? `${formatINR(result.entry.amountINR)} founder contribution recorded as equity, not revenue.`
          : `${formatINR(result.entry.amountINR)} owner draw recorded. It changes cash but is excluded from operating expenses.`
      );
      setAmountDraft('');
      setReasonDraft('');
      await loadProfile();
      onRefreshGlobal();
    } catch (transactionError) {
      setError(transactionError instanceof Error ? transactionError.message : 'MD financial transaction could not be recorded.');
    } finally {
      setBusy(false);
    }
  };

  if (!profile && !error) {
    return <div className="bh-card p-5 text-sm opacity-75">Loading MD profile…</div>;
  }

  return (
    <div className="space-y-5">
      <header className="bh-royal-banner flex flex-wrap items-center justify-between gap-4 p-5">
        <div className="flex items-center gap-3">
          <div className="rounded-2xl border border-[#C9A24B]/50 bg-[#C9A24B]/15 p-3"><UserRound className="h-7 w-7 text-[#F6E2A8]" /></div>
          <div>
            <p className="text-[10px] font-bold uppercase tracking-[0.18em] text-[#C9A24B]">Managing Director profile</p>
            <h1 className="font-heading text-3xl font-bold">{profile?.md.fullName ?? 'Managing Director & CEO'}</h1>
            <p className="text-xs opacity-75">{profile?.md.email || 'Executive account'}</p>
          </div>
        </div>
        <div className="rounded-xl border border-[#C9A24B]/40 bg-black/10 px-4 py-3 text-right">
          <p className="text-[10px] uppercase tracking-wider text-[#E6CE8D]">Company age</p>
          <strong className="font-mono-code text-2xl">Day {profile?.currentDayNumber ?? 1}</strong>
          <p className="text-[10px] opacity-75">by simulator calendar</p>
        </div>
      </header>

      {message && <div className="rounded-xl border border-[#2D6A4F]/35 bg-[#2D6A4F]/10 p-3 text-xs font-semibold">{message}</div>}
      {error && <div role="alert" className="rounded-xl border border-[#8F2438]/40 bg-[#8F2438]/10 p-3 text-xs font-semibold text-[#8F2438] dark:text-[#EB6E82]">{error}</div>}

      {profile && (
        <>
          <section className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
            <div className="bh-card p-4">
              <div className="flex items-center gap-2 text-xs opacity-70"><CalendarDays className="h-4 w-4 text-[#C9A24B]" /> Founded</div>
              <strong className="mt-2 block text-sm">{new Date(profile.companyFoundedAt).toLocaleDateString('en-IN', { dateStyle: 'long', timeZone: 'Asia/Kolkata' })}</strong>
              <p className="mt-1 text-[10px] opacity-65">Current simulator date: {new Date(profile.currentSimulationTime).toLocaleDateString('en-IN', { dateStyle: 'medium', timeZone: 'Asia/Kolkata' })}</p>
            </div>
            <div className="bh-card p-4">
              <div className="flex items-center gap-2 text-xs opacity-70"><Wallet className="h-4 w-4 text-[#C9A24B]" /> Company cash</div>
              <strong className="mt-2 block font-mono-code text-xl">{formatINR(profile.cashBalanceINR, true)}</strong>
              <p className="mt-1 text-[10px] opacity-65">Simulator balance; no real-world transfer occurs.</p>
            </div>
            <div className="bh-card p-4">
              <div className="flex items-center gap-2 text-xs opacity-70"><Landmark className="h-4 w-4 text-[#C9A24B]" /> MD salary received</div>
              <strong className="mt-2 block font-mono-code text-xl">{formatINR(profile.salaryReceivedINR, true)}</strong>
              <p className="mt-1 text-[10px] opacity-65">Recorded salary payments to date</p>
            </div>
            <div className="bh-card p-4">
              <div className="flex items-center gap-2 text-xs opacity-70"><Wallet className="h-4 w-4 text-[#C9A24B]" /> Founder cash activity</div>
              <strong className="mt-2 block font-mono-code text-sm">In {formatINR(profile.personalContributionsINR, true)}</strong>
              <p className="mt-1 text-[10px] opacity-65">Out as personal draws {formatINR(profile.personalDrawsINR, true)}</p>
            </div>
          </section>

          <div className="grid gap-5 xl:grid-cols-2">
            <section className="bh-card space-y-3 p-5">
              <div>
                <h2 className="font-heading text-2xl font-bold">MD compensation</h2>
                <p className="text-xs opacity-70">Set a simulated monthly salary. Finance payroll pays it alongside employee salaries when due; salary is included in P&amp;L expenses.</p>
              </div>
              <label className="block text-xs font-semibold">
                Monthly salary (INR)
                <input type="number" min="0" step="1" value={salaryDraft} onChange={(event) => setSalaryDraft(event.target.value)} className="mt-1 w-full rounded-xl border border-[#C9A24B]/40 bg-transparent p-2.5 font-mono-code" />
              </label>
              <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] opacity-70">
                <span>Last paid payroll month: {profile.lastPayrollMonth ?? 'Not recorded'}</span>
                <button onClick={() => void updateSalary()} disabled={busy} className="bh-btn-primary px-4 py-2 text-xs font-semibold disabled:opacity-50">Save MD salary</button>
              </div>
            </section>

            <form onSubmit={(event) => void recordPersonalTransaction(event)} className="bh-card space-y-3 p-5">
              <div>
                <h2 className="font-heading text-2xl font-bold">Personal funds &amp; draws</h2>
                <p className="text-xs opacity-70">Track founder money put into the company or personal owner distributions from company cash. These entries are not airline revenue/operating expense.</p>
              </div>
              <select value={transactionKind} onChange={(event) => setTransactionKind(event.target.value as typeof transactionKind)} className="w-full rounded-xl border border-[#C9A24B]/40 bg-transparent p-2.5 text-xs">
                <option value="PERSONAL_CONTRIBUTION" className="text-black">Contribute personal funds to company</option>
                <option value="PERSONAL_DRAW" className="text-black">Record personal draw from company</option>
              </select>
              <input required type="number" min="1" step="1" value={amountDraft} onChange={(event) => setAmountDraft(event.target.value)} placeholder="Amount in INR" className="w-full rounded-xl border border-[#C9A24B]/40 bg-transparent p-2.5 font-mono-code text-xs" />
              <div className="flex gap-2">
                <input required maxLength={300} value={reasonDraft} onChange={(event) => setReasonDraft(event.target.value)} placeholder="Reason / reference" className="min-w-0 flex-1 rounded-xl border border-[#C9A24B]/40 bg-transparent p-2.5 text-xs" />
                <button type="submit" disabled={busy} className="bh-btn-primary px-3 py-2 text-xs font-semibold disabled:opacity-50">Record</button>
              </div>
            </form>
          </div>

          <section className="bh-card overflow-hidden">
            <div className="border-b border-[var(--bh-border)] p-4">
              <h2 className="font-heading text-2xl font-bold">MD financial activity</h2>
              <p className="text-[11px] opacity-70">Audit entries show both simulator date and wall-clock timestamp. Entries are simulated and immutable.</p>
            </div>
            {profile.transactions.length ? (
              <div className="max-h-96 overflow-auto">
                <table className="w-full min-w-[720px] text-left text-xs">
                  <thead className="sticky top-0 bg-[var(--bh-surface-muted)]">
                    <tr><th className="p-3">Simulator time / entry</th><th className="p-3">Activity</th><th className="p-3">Reason</th><th className="p-3 text-right">Amount</th></tr>
                  </thead>
                  <tbody>
                    {profile.transactions.map((transaction) => (
                      <tr key={transaction.entryNumber} className="border-t border-[var(--bh-border)]">
                        <td className="p-3"><span className="block font-mono-code">#{transaction.entryNumber}</span><span className="opacity-65">{new Date(transaction.simDate).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Kolkata' })} IST</span></td>
                        <td className="p-3">{transaction.subSection.replace(/_/g, ' ')}</td>
                        <td className="p-3"><strong>{transaction.reason}</strong><span className="block mt-1 opacity-65">{transaction.resultSummary}</span></td>
                        <td className="p-3 text-right font-mono-code">{transaction.direction === 'OUTFLOW' ? '−' : '+'}{formatINR(transaction.amountINR, true)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : <p className="p-4 text-xs opacity-70">No MD salary, contribution, or personal draw has been recorded yet.</p>}
          </section>
        </>
      )}
    </div>
  );
};
