import React, { useState } from 'react';
import { HelpCircle, Calculator, X, Info } from 'lucide-react';

const TERM_DICTIONARY: Record<string, string> = {
  SLF: 'Seat Load Factor: Percentage of available aircraft seats filled by paying passengers.',
  CASK: 'Cost per Available Seat Kilometre: Total operating cost divided by (Seats × Distance). Lower is more efficient.',
  RASK: 'Revenue per Available Seat Kilometre: Total revenue divided by (Seats × Distance). Must beat CASK to make profit.',
  Yield: 'Average revenue earned per Revenue Passenger Kilometre (RPK) actually flown.',
  'Break-Even LF': 'Minimum load factor percentage required for route revenue to cover operating costs.',
  DSCR: 'Debt Service Coverage Ratio: Operating cash flow divided by yearly loan EMI obligations. RBI norms look for ≥ 1.25x.',
  FDTL: 'Flight Duty Time Limitations: DGCA safety laws capping pilot duty hours and requiring minimum rest.',
  Tankering: 'Carrying extra aviation fuel from a cheaper airport to reduce refueling at an expensive destination, net of extra weight burn.',
  MCT: 'Minimum Connection Time: Shortest legal transfer window between arriving and departing flights at a hub.',
  'Bank Scheduling': 'Coordinating flights to arrive in waves, exchange connecting passengers, and depart together.',
  'CAR-145': 'DGCA maintenance organization approval rules requiring licensed engineers & inspectors to certify airworthiness.',
  'Guarantee Contract': 'Hotel holds up to N rooms for our customers; Bharat Airlines pays only for rooms actually booked.',
};

export const TermTooltip: React.FC<{ term: string; children?: React.ReactNode }> = ({ term, children }) => {
  const [open, setOpen] = useState(false);
  const desc = TERM_DICTIONARY[term] ?? term;
  return (
    <span className="relative inline-flex items-center gap-1 group">
      <span>{children ?? term}</span>
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        onMouseEnter={() => setOpen(true)}
        onMouseLeave={() => setOpen(false)}
        className="text-[#C9A24B] hover:text-[#47143D] dark:hover:text-white cursor-help"
        aria-label={`Explain ${term}`}
      >
        <HelpCircle className="w-3.5 h-3.5" />
      </button>
      {open && (
        <span className="absolute z-50 left-0 bottom-full mb-1.5 w-64 p-2.5 text-xs rounded-xl shadow-xl border border-[#C9A24B]/50 bg-[#280B22] text-[#F8F3E8] leading-relaxed pointer-events-none">
          <strong className="text-[#C9A24B] block mb-0.5">{term}</strong>
          {desc}
        </span>
      )}
    </span>
  );
};

export const ProvenanceBadge: React.FC<{ type: 'REAL_PUBLIC' | 'SIMULATED' | 'OPEN_LIVE' }> = ({ type }) => {
  const styles =
    type === 'REAL_PUBLIC'
      ? 'bg-[#2D6A4F]/15 text-[#2D6A4F] dark:text-[#58B987] border-[#2D6A4F]/35'
      : type === 'OPEN_LIVE'
        ? 'bg-[#47143D]/15 text-[#47143D] dark:text-[#E6BFE0] border-[#C9A24B]/50'
        : 'bg-[#9C6B19]/15 text-[#9C6B19] dark:text-[#E8B954] border-[#C9A24B]/40';
  const label = type === 'REAL_PUBLIC' ? 'Real Public Ref' : type === 'OPEN_LIVE' ? 'Open Live Feed' : 'Simulated Model';
  return <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold border ${styles}`}>{label}</span>;
};

export interface DrilldownPayload {
  title: string;
  valueDisplay: string;
  formula: string;
  provenance: 'REAL_PUBLIC' | 'SIMULATED' | 'OPEN_LIVE';
  notes?: string;
}

export const FormulaDrilldownModal: React.FC<{ payload: DrilldownPayload | null; onClose: () => void }> = ({ payload, onClose }) => {
  if (!payload) return null;
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 backdrop-blur-xs p-4">
      <div className="bh-card max-w-lg w-full p-6 relative animate-in fade-in">
        <button onClick={onClose} className="absolute top-4 right-4 p-1.5 rounded-lg hover:bg-black/10" aria-label="Close formula inspector">
          <X className="w-5 h-5" />
        </button>
        <div className="flex items-center gap-2 text-[#C9A24B] text-xs font-semibold uppercase tracking-wider mb-1">
          <Calculator className="w-4 h-4" /> Transparent Formula Inspector
        </div>
        <h3 className="font-heading text-2xl font-bold mb-2">{payload.title}</h3>
        <div className="text-3xl font-bold font-mono-code text-[#47143D] dark:text-[#C9A24B] mb-4">{payload.valueDisplay}</div>
        <div className="p-3.5 rounded-xl bg-black/5 dark:bg-white/5 border border-[#C9A24B]/30 font-mono-code text-xs leading-relaxed mb-3">
          {payload.formula}
        </div>
        <div className="flex items-center justify-between text-xs">
          <ProvenanceBadge type={payload.provenance} />
          {payload.notes && (
            <span className="inline-flex items-center gap-1 opacity-80">
              <Info className="w-3.5 h-3.5" /> {payload.notes}
            </span>
          )}
        </div>
      </div>
    </div>
  );
};
