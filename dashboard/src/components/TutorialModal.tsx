import React, { useState } from 'react';
import { Sparkles, X, ArrowRight, CheckCircle2 } from 'lucide-react';
import { BrandLogo } from './BrandLogo.js';

const TUTORIAL_STEPS = [
  {
    title: 'Welcome, Managing Director & CEO',
    body: 'Bharat Airlines Command Center is your 5–10 year airline strategy and operations research simulator. Every rule models real DGCA, consumer law, aircraft wear, and airline unit economics.',
  },
  {
    title: 'You Decide, AI Only Advises',
    body: 'Your 30 AI officers include dedicated income, expense, payroll and profit-and-loss analysts. They prepare evidence-based reports and recommendations; the MD retains control of personal salary settings and owner transactions.',
  },
  {
    title: 'Voice Briefings & Boardroom Debates',
    body: 'Click "Listen Briefing" anytime for your Personal Assistant summary, or "Start Meeting" to debate with officers by voice or text. Agents openly disagree when safety, cash, or growth clash.',
  },
  {
    title: 'Live Sync With Customer Website',
    body: 'The Customer Website runs as a completely separate project. When a customer books a ticket or birthday surprise there, it hits this backend and appears live in your Bookings & Home feed.',
  },
];

export const TutorialModal: React.FC<{ open: boolean; onClose: () => void }> = ({ open, onClose }) => {
  const [step, setStep] = useState(0);
  if (!open) return null;
  const current = TUTORIAL_STEPS[step];

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-xs p-4">
      <div className="bh-card max-w-lg w-full p-6 space-y-4 relative">
        <button onClick={onClose} className="absolute top-4 right-4 p-1.5 rounded-lg hover:bg-black/10">
          <X className="w-5 h-5" />
        </button>
        <BrandLogo variant="on-purple" compact />
        <div className="flex items-center gap-1.5 text-xs uppercase tracking-widest text-[#C9A24B] font-semibold">
          <Sparkles className="w-4 h-4" /> First-Login MD Guide ({step + 1}/{TUTORIAL_STEPS.length})
        </div>
        <h3 className="font-heading text-2xl font-bold">{current.title}</h3>
        <p className="text-sm leading-relaxed opacity-90">{current.body}</p>
        <div className="flex items-center justify-between pt-2">
          <div className="flex gap-1.5">
            {TUTORIAL_STEPS.map((_, idx) => (
              <span key={idx} className={`h-1.5 rounded-full transition-all ${idx === step ? 'w-6 bg-[#C9A24B]' : 'w-2 bg-[#C9A24B]/30'}`} />
            ))}
          </div>
          {step < TUTORIAL_STEPS.length - 1 ? (
            <button onClick={() => setStep((s) => s + 1)} className="bh-btn-primary px-4 py-2 text-xs font-semibold inline-flex items-center gap-1.5">
              Next <ArrowRight className="w-3.5 h-3.5" />
            </button>
          ) : (
            <button onClick={onClose} className="bh-btn-primary px-4 py-2 text-xs font-semibold inline-flex items-center gap-1.5">
              <CheckCircle2 className="w-3.5 h-3.5 text-[#C9A24B]" /> Enter Command Center
            </button>
          )}
        </div>
      </div>
    </div>
  );
};
