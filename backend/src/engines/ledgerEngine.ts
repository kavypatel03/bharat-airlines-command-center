import { AuditLedger, type LedgerSection, type LedgerSubSection } from '../models/AuditLedger.js';
import { SimulationState } from '../models/SimulationState.js';
import { DecisionInboxItem } from '../models/LegalAndAgent.js';
import { sseBus } from '../utils/sseBus.js';

export interface RecordLedgerInput {
  simDate?: Date;
  actorType: 'MD' | 'AI_AGENT' | 'CUSTOMER' | 'CORPORATE' | 'SYSTEM';
  actorName: string;
  section: LedgerSection;
  subSection: LedgerSubSection;
  expenseCategory?: string;
  direction: 'INFLOW' | 'OUTFLOW' | 'INFO';
  amountINR: number;
  taxINR?: number;
  gstSacCode?: string;
  vendorOrCounterparty?: string;
  reason: string;
  aiAdviceShown?: {
    agentName: string;
    recommendation: string;
    bestCaseINR?: number;
    worstCaseINR?: number;
    riskNote?: string;
  };
  mdDecision: 'APPROVED' | 'CHANGED' | 'IGNORED' | 'REJECTED' | 'SELF_EXECUTED' | 'AUTO_WITHIN_LIMIT';
  approverLevel?: 'MD_CEO' | 'C_SUITE_AUTO' | 'CUSTOMER_CHECKOUT' | 'SYSTEM';
  resultSummary: string;
  correctionOfId?: string;
  referenceModel?: string;
  referenceId?: string;
  provenance?: 'REAL_PUBLIC' | 'SIMULATED' | 'OPEN_LIVE';
}

export async function recordLedgerEntry(input: RecordLedgerInput) {
  const simState = await SimulationState.findOne({ key: 'GLOBAL_SIM' });
  const simDate = input.simDate ?? simState?.simTime ?? new Date();

  const lastEntry = await AuditLedger.findOne().sort({ entryNumber: -1 }).lean();
  const nextNumber = (lastEntry?.entryNumber ?? 0) + 1;

  const entry = await AuditLedger.create({
    entryNumber: nextNumber,
    simDate,
    wallTimestamp: new Date(),
    actorType: input.actorType,
    actorName: input.actorName,
    section: input.section,
    subSection: input.subSection,
    expenseCategory: input.expenseCategory,
    direction: input.direction,
    amountINR: Math.round(input.amountINR),
    taxINR: Math.round(input.taxINR ?? 0),
    gstSacCode: input.gstSacCode,
    vendorOrCounterparty: input.vendorOrCounterparty ?? 'Bharat Airlines Internal',
    reason: input.reason,
    aiAdviceShown: input.aiAdviceShown,
    mdDecision: input.mdDecision,
    approverLevel: input.approverLevel ?? 'MD_CEO',
    resultSummary: input.resultSummary,
    correctionOfId: input.correctionOfId,
    referenceModel: input.referenceModel,
    referenceId: input.referenceId,
    provenance: input.provenance ?? 'SIMULATED',
  });

  if (simState && input.amountINR > 0 && input.direction !== 'INFO') {
    const netCashImpact = input.direction === 'INFLOW' ? input.amountINR : -input.amountINR;
    simState.cashBalanceINR += Math.round(netCashImpact);
    if (
      input.direction === 'INFLOW' &&
      !['INVESTOR_SHARES', 'LOANS', 'FOUNDER_CONTRIBUTIONS'].includes(input.subSection)
    ) {
      simState.totalRevenueINR += Math.round(input.amountINR);
    } else if (input.direction === 'OUTFLOW' && input.subSection !== 'MD_PERSONAL_DRAWS') {
      simState.totalExpenseINR += Math.round(input.amountINR);
    }
    await simState.save();

    if (simState.cashBalanceINR < simState.minimumCashWarningINR) {
      const existingWarning = await DecisionInboxItem.findOne({
        actionType: 'CASH_RUNWAY_ALERT',
        status: 'PENDING',
      });
      if (!existingWarning) {
        await DecisionInboxItem.create({
          inboxCode: `INB-CASH-${Date.now()}`,
          title: 'Low Cash Runway Alert — Action Required',
          moduleSection: 'FINANCE',
          urgency: simState.cashBalanceINR <= 0 ? 'CRITICAL' : 'HIGH',
          raisedByAgentId: 'agent-cashflow',
          raisedByAgentName: 'Vikram Mehta (Cash-Flow Manager)',
          summary: `Daily cash balance dropped to ₹${(simState.cashBalanceINR / 1e7).toFixed(2)} Cr (below safe threshold ₹${(simState.minimumCashWarningINR / 1e7).toFixed(2)} Cr).`,
          amountINR: 2500000000,
          bestCaseINR: 2850000000,
          expectedCaseINR: 2500000000,
          worstCaseINR: 1800000000,
          recommendation: 'File a ₹250 Cr working-capital loan application or raise equity bridge; trim lowest-yield frequencies.',
          whatNotToDo: 'Do not commit to outright widebody cash purchases until liquidity recovers above ₹200 Cr.',
          risks: ['Lease default risk', 'Airport fuel credit freeze if cash hits zero'],
          ifWaitConsequence: 'Cash balance reaches zero within 18-30 operating days under current burn.',
          actionType: 'CASH_RUNWAY_ALERT',
          actionPayload: { suggestedLoanINR: 2500000000 },
          status: 'PENDING',
        });
      }
    }

    sseBus.emit('finance.updated', {
      cashBalanceINR: simState.cashBalanceINR,
      totalRevenueINR: simState.totalRevenueINR,
      totalExpenseINR: simState.totalExpenseINR,
      latestLedgerEntry: {
        entryNumber: entry.entryNumber,
        section: entry.section,
        subSection: entry.subSection,
        direction: entry.direction,
        amountINR: entry.amountINR,
        reason: entry.reason,
      },
    });
  }

  return entry;
}
