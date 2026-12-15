import { env } from '../config/env.js';
import { AiAgentProfile, BoardroomMeeting, DecisionInboxItem } from '../models/LegalAndAgent.js';
import { SimulationState } from '../models/SimulationState.js';
import { LoanApplication } from '../models/Finance.js';
import { Aircraft } from '../models/Aircraft.js';
import { FlightInstance } from '../models/FlightInstance.js';
import { Route } from '../models/Route.js';
import { Airport } from '../models/Airport.js';
import { Staff } from '../models/Staff.js';
import { AuditLedger } from '../models/AuditLedger.js';
import { calculateMonthlyEmi } from './aviationMath.js';
import { recordLedgerEntry } from './ledgerEngine.js';
import { sseBus } from '../utils/sseBus.js';
import { generateBoardroomTurnOutcome, type BoardroomContextState } from './boardroomBrain.js';
import { executeAllAgentsCycle } from './autonomousAgentsEngine.js';

export const AGENT_SEED_ROSTER = [
  { agentId: 'csuite-coo', name: 'Capt. Arvind Nair', roleTitle: 'Chief Operating Officer (COO)', tier: 'C_SUITE', department: 'Executive Operations', voiceProfile: { pitch: 0.86, rate: 0.95, gender: 'M' as const, lang: 'en-IN', voiceSlot: 0, personaTone: 'Decisive & Operational' } },
  { agentId: 'csuite-cfo', name: 'Meera Deshmukh', roleTitle: 'Chief Financial Officer (CFO)', tier: 'C_SUITE', department: 'Finance & Treasury', voiceProfile: { pitch: 1.02, rate: 0.96, gender: 'F' as const, lang: 'en-IN', voiceSlot: 1, personaTone: 'Conservative & Analytical' } },
  { agentId: 'csuite-cco', name: 'Rohan Malhotra', roleTitle: 'Chief Commercial Officer (CCO)', tier: 'C_SUITE', department: 'Commercial & Network', voiceProfile: { pitch: 1.04, rate: 1.09, gender: 'M' as const, lang: 'en-IN', voiceSlot: 2, personaTone: 'Growth-Focused & Market-Savvy' } },
  { agentId: 'csuite-chro', name: 'Kavita Iyer', roleTitle: 'Chief Human Resources Officer (CHRO)', tier: 'C_SUITE', department: 'People & Rostering', voiceProfile: { pitch: 1.12, rate: 0.98, gender: 'F' as const, lang: 'en-IN', voiceSlot: 3, personaTone: 'People & Compliance Focused' } },
  { agentId: 'csuite-cso', name: 'Wg. Cdr. Rajeev Menon', roleTitle: 'Chief Safety Officer', tier: 'C_SUITE', department: 'Safety & Airworthiness', voiceProfile: { pitch: 0.76, rate: 0.90, gender: 'M' as const, lang: 'en-IN', voiceSlot: 4, personaTone: 'Zero-Compromise Aviation Safety' } },
  { agentId: 'csuite-occ', name: 'Sanjay Kulkarni', roleTitle: 'Head of Operations Control (OCC)', tier: 'C_SUITE', department: 'Control Room', voiceProfile: { pitch: 0.94, rate: 1.07, gender: 'M' as const, lang: 'en-IN', voiceSlot: 5, personaTone: 'Rapid Tactical Control' } },
  { agentId: 'agent-pa', name: 'Aanya Sharma', roleTitle: 'MD Personal Briefing Assistant', tier: 'SPECIALIST', department: 'MD Office', voiceProfile: { pitch: 1.08, rate: 0.98, gender: 'F' as const, lang: 'en-IN', voiceSlot: 0, personaTone: 'Clear, Warm & Concise' } },
  { agentId: 'agent-fleet', name: 'Devendra Rao', roleTitle: 'AI Fleet & Interior Advisor', tier: 'SPECIALIST', department: 'Fleet', voiceProfile: { pitch: 0.91, rate: 0.99, gender: 'M' as const, lang: 'en-IN', voiceSlot: 7, personaTone: 'Technical Benchmarking' } },
  { agentId: 'agent-route', name: 'Nandini Joshi', roleTitle: 'AI Route & Hub Strategist', tier: 'SPECIALIST', department: 'Network Planning', voiceProfile: { pitch: 1.09, rate: 1.06, gender: 'F' as const, lang: 'en-IN', voiceSlot: 8, personaTone: 'Hub & O&D Demand Driven' } },
  { agentId: 'agent-roster', name: 'Capt. Farhan Siddiqui', roleTitle: 'AI Crew & FDTL Rostering Engine', tier: 'SPECIALIST', department: 'Crew Operations', voiceProfile: { pitch: 0.88, rate: 1.02, gender: 'M' as const, lang: 'en-IN', voiceSlot: 9, personaTone: 'Rule-Strict Scheduler' } },
  { agentId: 'agent-hr', name: 'Priya Banerjee', roleTitle: 'AI Recruitment & Training Agent', tier: 'SPECIALIST', department: 'HR', voiceProfile: { pitch: 1.22, rate: 1.01, gender: 'F' as const, lang: 'en-IN', voiceSlot: 10, personaTone: 'Pipeline & Cost Conscious' } },
  { agentId: 'agent-fuel', name: 'Suresh Menon', roleTitle: 'AI Fuel & Tankering Optimizer', tier: 'SPECIALIST', department: 'Fuel Procurement', voiceProfile: { pitch: 0.97, rate: 0.97, gender: 'M' as const, lang: 'en-IN', voiceSlot: 11, personaTone: 'FX & Weight Arbitrage' } },
  { agentId: 'agent-pricing', name: 'Ananya Verma', roleTitle: 'AI Revenue & Dynamic Pricing Agent', tier: 'SPECIALIST', department: 'Revenue Management', voiceProfile: { pitch: 1.15, rate: 1.10, gender: 'F' as const, lang: 'en-IN', voiceSlot: 12, personaTone: 'Yield & Competitor Reactive' } },
  { agentId: 'agent-cs', name: 'Ritu Kapoor', roleTitle: 'Customer Service & Celebration Agent', tier: 'SPECIALIST', department: 'Customer Experience', voiceProfile: { pitch: 1.26, rate: 1.04, gender: 'F' as const, lang: 'en-IN', voiceSlot: 13, personaTone: 'Hospitality Focused' } },
  { agentId: 'agent-catering', name: 'Chef Harpreet Singh', roleTitle: 'AI Catering & Quality Agent', tier: 'SPECIALIST', department: 'In-Flight Dining', voiceProfile: { pitch: 1.01, rate: 0.94, gender: 'M' as const, lang: 'en-IN', voiceSlot: 14, personaTone: 'Safety, Taste & Cost Balance' } },
  { agentId: 'agent-maint', name: 'Er. Mahesh Deshpande', roleTitle: 'Maintenance Planning & CAR-145 Agent', tier: 'SPECIALIST', department: 'Engineering', voiceProfile: { pitch: 0.84, rate: 0.93, gender: 'M' as const, lang: 'en-IN', voiceSlot: 15, personaTone: 'Strict Airworthiness' } },
  { agentId: 'agent-hotel', name: 'Sneha Patel', roleTitle: 'Hotels, D2D & Partner Channel Agent', tier: 'SPECIALIST', department: 'Ancillaries', voiceProfile: { pitch: 1.06, rate: 1.03, gender: 'F' as const, lang: 'en-IN', voiceSlot: 16, personaTone: 'Contract & Conversion Focused' } },
  { agentId: 'agent-corp', name: 'Karan Oberoi', roleTitle: 'Corporate Sales & GST Account Agent', tier: 'SPECIALIST', department: 'Corporate Sales', voiceProfile: { pitch: 0.99, rate: 1.05, gender: 'M' as const, lang: 'en-IN', voiceSlot: 17, personaTone: 'B2B Relationship & Policy' } },
  { agentId: 'agent-legal', name: 'Adv. Aparna Krishnan', roleTitle: 'Regulatory & Consumer Compliance Agent', tier: 'SPECIALIST', department: 'Legal & Compliance', voiceProfile: { pitch: 1.04, rate: 0.92, gender: 'F' as const, lang: 'en-IN', voiceSlot: 18, personaTone: 'Statutory Gatekeeper' } },
  { agentId: 'agent-cost', name: 'Nikhil Bhatia', roleTitle: 'Cost-Cutting & Vendor Analyst', tier: 'SPECIALIST', department: 'Finance', voiceProfile: { pitch: 1.06, rate: 1.11, gender: 'M' as const, lang: 'en-IN', voiceSlot: 19, personaTone: 'Waste Elimination' } },
  { agentId: 'agent-cashflow', name: 'Vikram Mehta', roleTitle: 'Cash-Flow & Runway Manager', tier: 'SPECIALIST', department: 'Finance', voiceProfile: { pitch: 0.90, rate: 1.04, gender: 'M' as const, lang: 'en-IN', voiceSlot: 20, personaTone: 'Liquidity Early Warning' } },
  { agentId: 'agent-fundraising', name: 'Shruti Kulkarni', roleTitle: 'Fundraising & IPO Advisor', tier: 'SPECIALIST', department: 'Finance', voiceProfile: { pitch: 1.14, rate: 0.99, gender: 'F' as const, lang: 'en-IN', voiceSlot: 21, personaTone: 'Capital Structure' } },
  { agentId: 'agent-risk', name: 'Dr. Gautam Sen', roleTitle: 'Financial Risk & Stress-Test Analyst', tier: 'SPECIALIST', department: 'Finance', voiceProfile: { pitch: 0.82, rate: 0.91, gender: 'M' as const, lang: 'en-IN', voiceSlot: 22, personaTone: 'Downside Scenario Modeler' } },
  { agentId: 'agent-investor', name: 'Siddharth Parekh', roleTitle: 'Investor Valuation Agent', tier: 'SPECIALIST', department: 'Finance', voiceProfile: { pitch: 0.95, rate: 1.01, gender: 'M' as const, lang: 'en-IN', voiceSlot: 23, personaTone: 'ROI & Equity Dilution' } },
  { agentId: 'agent-invoice', name: 'Tanvi Gokhale', roleTitle: 'Invoice Reviewer & Procurement Auditor', tier: 'SPECIALIST', department: 'Finance', voiceProfile: { pitch: 1.20, rate: 1.08, gender: 'F' as const, lang: 'en-IN', voiceSlot: 24, personaTone: 'Line-by-Line Cost Auditor' } },
  { agentId: 'agent-bank', name: 'R. K. Venkataraman', roleTitle: 'Chief Credit Officer — Independent AI Bank', tier: 'BANK', department: 'External Credit Committee', voiceProfile: { pitch: 0.79, rate: 0.88, gender: 'M' as const, lang: 'en-IN', voiceSlot: 25, personaTone: 'Skeptical RBI-Norms Banker' } },
  { agentId: 'agent-income', name: 'Rajat Sethi', roleTitle: 'Income & Revenue Assurance Analyst', tier: 'SPECIALIST', department: 'Finance', voiceProfile: { pitch: 0.98, rate: 1.04, gender: 'M' as const, lang: 'en-IN', voiceSlot: 26, personaTone: 'Revenue Integrity & Receivables' } },
  { agentId: 'agent-expense', name: 'Payal Nair', roleTitle: 'Operating Expense Controller', tier: 'SPECIALIST', department: 'Finance', voiceProfile: { pitch: 1.12, rate: 1.02, gender: 'F' as const, lang: 'en-IN', voiceSlot: 27, personaTone: 'Cost Allocation & Variance Review' } },
  { agentId: 'agent-payroll', name: 'Anil Desai', roleTitle: 'Payroll & Compensation Controller', tier: 'SPECIALIST', department: 'Finance', voiceProfile: { pitch: 0.89, rate: 0.97, gender: 'M' as const, lang: 'en-IN', voiceSlot: 28, personaTone: 'Accurate, Timely Payroll' } },
  { agentId: 'agent-pnl', name: 'Deepa Menon', roleTitle: 'Management Profit & Loss Reporter', tier: 'SPECIALIST', department: 'Finance', voiceProfile: { pitch: 1.17, rate: 0.99, gender: 'F' as const, lang: 'en-IN', voiceSlot: 29, personaTone: 'Evidence-Based Reporting' } },
] as const;

export async function tryOllamaText(prompt: string): Promise<string | null> {
  if (env.isServerless && env.ollamaUrl.includes('127.0.0.1')) {
    return null; // Skip localhost Ollama probe on serverless deployments
  }
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 1200);
    const tagsRes = await fetch(`${env.ollamaUrl}/api/tags`, { signal: controller.signal });
    clearTimeout(timer);
    if (!tagsRes.ok) return null;
    const tagsData = (await tagsRes.json()) as { models?: Array<{ name: string }> };
    const model = tagsData.models?.[0]?.name;
    if (!model) return null;

    const genController = new AbortController();
    const genTimer = setTimeout(() => genController.abort(), 8000);
    const res = await fetch(`${env.ollamaUrl}/api/generate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ model, prompt, stream: false }),
      signal: genController.signal,
    });
    clearTimeout(genTimer);
    if (!res.ok) return null;
    const json = (await res.json()) as { response?: string };
    return json.response?.trim() ?? null;
  } catch {
    return null;
  }
}

export async function generatePersonalAssistantBriefing() {
  const [simState, pendingInbox, recentAgents, activeFlights, fleet] = await Promise.all([
    SimulationState.findOne({ key: 'GLOBAL_SIM' }).lean(),
    DecisionInboxItem.find({ status: 'PENDING' }).sort({ urgency: 1, createdAt: -1 }).lean(),
    AiAgentProfile.find().lean(),
    FlightInstance.find({ status: { $in: ['DELAYED', 'DIVERTED', 'IN_AIR'] } }).lean(),
    Aircraft.find().lean(),
  ]);

  const cashCr = ((simState?.cashBalanceINR ?? 0) / 1e7).toFixed(2);
  const urgentItems = pendingInbox.filter((i) => i.urgency === 'CRITICAL' || i.urgency === 'HIGH');
  const lowUrgencyItems = pendingInbox.filter((i) => i.urgency === 'LOW');
  const groundedPlanes = fleet.filter((a) => a.status === 'GROUNDED_FAULT' || a.status === 'MAINTENANCE').length;
  const delayedFlights = activeFlights.filter((f) => f.status === 'DELAYED' || f.status === 'DIVERTED').length;

  const recentActions = recentAgents
    .flatMap((a) => (a.activityLog ?? []).slice(-1).map((log) => ({ agent: a.name, role: a.roleTitle, ...log })))
    .slice(0, 5);

  const waitingForYou =
    pendingInbox.length === 0
      ? 'Zero approvals are waiting in your inbox right now. Daily operations are running smoothly.'
      : `${pendingInbox.length} decisions await your click (${urgentItems.length} urgent). Top item: ${pendingInbox[0].title} (${pendingInbox[0].raisedByAgentName}).`;

  const urgentNow =
    urgentItems.length > 0
      ? urgentItems.map((u) => `• ${u.title}: ₹${(u.amountINR / 1e7).toFixed(2)} Cr — ${u.ifWaitConsequence}`).join(' ')
      : delayedFlights > 0
        ? `${delayedFlights} active flights are currently experiencing delays; OCC is monitoring turnarounds.`
        : 'No critical financial or operational emergencies right now.';

  const recommendedNext =
    (simState?.cashBalanceINR ?? 0) < (simState?.minimumCashWarningINR ?? 0)
      ? 'Review the Cash-Flow Manager loan suggestion immediately and hold non-essential fleet capex.'
      : urgentItems[0]
        ? `Open "${urgentItems[0].title}" in the Decision Inbox and compare Best Case vs Worst Case before clicking Approve or Change.`
        : 'Inspect route hub load factors and review the AI Route Advisor for next seasonal wave.';

  const safeToIgnore =
    lowUrgencyItems.length > 0
      ? `${lowUrgencyItems.length} low-priority optimization memos (${lowUrgencyItems.map((i) => i.title).join(', ')}) can safely wait until weekly review.`
      : 'Routine catering and within-limit stationery purchases were handled automatically by your team.';

  const spokenSummary = `Good day, Managing Director. This is Aanya, your Personal Briefing Assistant. Our cash balance today stands at ${cashCr} crore rupees, with ${fleet.length} aircraft in the fleet and ${groundedPlanes} currently in maintenance or grounded. ${waitingForYou} What is urgent: ${urgentNow} What I suggest next: ${recommendedNext} What you can safely ignore: ${safeToIgnore}`;

  return {
    assistantName: 'Aanya Sharma (MD Personal Assistant)',
    simDate: simState?.simTime ?? new Date(),
    cashBalanceINR: simState?.cashBalanceINR ?? 0,
    waitingForYou,
    urgentNow,
    recommendedNext,
    safeToIgnore,
    recentTeamUpdates: recentActions,
    spokenSummary,
  };
}

/**
 * Independent AI Bank Credit Assessment Engine:
 * Zero favoritism toward the MD's dream airline; applies strict RBI-style DSCR, Debt-to-Equity & collateral checks.
 */
export async function evaluateLoanWithAiBank(params: {
  requestedAmountINR: number;
  tenureMonths: number;
  purpose: string;
  collateralOffered: string;
  mdPitchExplanation: string;
  aiAdviceSnapshot?: { agentName: string; suggestedAmountINR: number; riskNote: string };
}) {
  const [simState, existingLoans, fleet] = await Promise.all([
    SimulationState.findOne({ key: 'GLOBAL_SIM' }),
    LoanApplication.find({ status: { $in: ['APPROVED', 'APPROVED_HIGHER_RATE', 'ACTIVE_REPAYING'] } }),
    Aircraft.find({ acquisitionMode: 'PURCHASED', status: { $ne: 'RETIRED' } }),
  ]);

  const simTime = simState?.simTime ?? new Date();
  const observationStart = new Date(simTime.getTime() - 90 * 24 * 60 * 60 * 1000);
  const operatingLedger = await AuditLedger.find({
    simDate: { $gte: observationStart, $lte: simTime },
    entryNumber: { $gt: simState?.ledgerStartEntryNumber ?? 0 },
    direction: { $in: ['INFLOW', 'OUTFLOW'] },
  })
    .select('direction subSection amountINR')
    .lean();
  const cashBalance = simState?.cashBalanceINR ?? 0;
  const existingDebt = existingLoans.reduce((s, l) => s + (l.remainingPrincipalINR || l.approvedAmountINR), 0);
  const ownedFleetValue = fleet.reduce((s, a) => s + a.currentValuationINR, 0);
  const operatingIncomeINR = operatingLedger
    .filter((entry) => entry.direction === 'INFLOW' && !['LOANS', 'INVESTOR_SHARES', 'FOUNDER_CONTRIBUTIONS'].includes(entry.subSection))
    .reduce((sum, entry) => sum + entry.amountINR, 0);
  const operatingExpenseINR = operatingLedger
    .filter((entry) => entry.direction === 'OUTFLOW' && !['MD_PERSONAL_DRAWS', 'AIRCRAFT_PURCHASES'].includes(entry.subSection))
    .reduce((sum, entry) => sum + entry.amountINR, 0);
  const operatingCashFlow90dINR = operatingIncomeINR - operatingExpenseINR;
  const annualOperatingCashFlowINR = Math.max(0, operatingCashFlow90dINR * (365 / 90));
  const equityBase = Math.max(
    0,
    (simState?.startingCapitalINR ?? 0) + Math.max(0, operatingCashFlow90dINR) - existingDebt
  );
  const averageQuarterlyOperatingCostsINR = operatingExpenseINR;
  const excessCashAfterReserveINR = Math.max(0, cashBalance - averageQuarterlyOperatingCostsINR);
  const eligibleCollateralINR = Math.round(ownedFleetValue * 0.6 + excessCashAfterReserveINR * 0.5);
  const existingAnnualDebtService = existingLoans.reduce((s, l) => s + l.monthlyEmiINR * 12, 0);
  const baseInterestRate = 9.75;
  const estEmi = calculateMonthlyEmi(params.requestedAmountINR, baseInterestRate, params.tenureMonths);
  const debtToEquityRatio = equityBase > 0
    ? Number(((existingDebt + params.requestedAmountINR) / equityBase).toFixed(2))
    : 99.9;
  const collateralCoveragePct = Number(((eligibleCollateralINR / Math.max(1, params.requestedAmountINR)) * 100).toFixed(1));
  const dscrRatio = Number(
    (annualOperatingCashFlowINR / Math.max(1, estEmi * 12 + existingAnnualDebtService)).toFixed(2)
  );

  const hardQuestions = [
    `The trailing 90-day operating cash flow is ₹${operatingCashFlow90dINR.toLocaleString('en-IN')}. What evidence supports repayment if this trend continues?`,
    `Only ₹${eligibleCollateralINR.toLocaleString('en-IN')} of cash and owned-aircraft value qualifies under the simulator's collateral haircut; unsupported collateral descriptions are not valued.`,
    `After the requested facility, debt-to-equity is ${debtToEquityRatio}x and stressed debt-service coverage is ${dscrRatio}x.`,
  ];

  let status: 'APPROVED' | 'APPROVED_HIGHER_RATE' | 'REJECTED' = 'APPROVED';
  let finalRate = baseInterestRate;
  let approvedAmount = params.requestedAmountINR;
  let rbiNormStatus: 'COMPLIANT' | 'BORDERLINE' | 'NON_COMPLIANT' = 'COMPLIANT';
  let decisionReason = '';

  if (!simState || operatingIncomeINR < 25_000_000 || operatingCashFlow90dINR <= 0) {
    status = 'REJECTED';
    approvedAmount = 0;
    rbiNormStatus = 'NON_COMPLIANT';
    decisionReason = `REJECTED — insufficient demonstrated repayment capacity. Trailing 90-day operating income is ₹${operatingIncomeINR.toLocaleString('en-IN')} and net operating cash flow is ₹${operatingCashFlow90dINR.toLocaleString('en-IN')}; cash reserves and planned demand are not treated as recurring operating income.`;
  } else if (equityBase <= 0 || debtToEquityRatio > 2.5 || dscrRatio < 1.25 || collateralCoveragePct < 100) {
    status = 'REJECTED';
    approvedAmount = 0;
    rbiNormStatus = 'NON_COMPLIANT';
    decisionReason = `REJECTED under the simulator's conservative credit gates: equity ₹${equityBase.toLocaleString('en-IN')}, debt/equity ${debtToEquityRatio}x, DSCR ${dscrRatio}x (minimum 1.25x), collateral coverage ${collateralCoveragePct}% (minimum 100%).`;
  } else if (debtToEquityRatio > 1.5 || dscrRatio < 1.5 || collateralCoveragePct < 150 || params.mdPitchExplanation.trim().length < 20) {
    status = 'APPROVED_HIGHER_RATE';
    finalRate = Number((baseInterestRate + 2.35).toFixed(2));
    approvedAmount = Math.round(params.requestedAmountINR * 0.75);
    rbiNormStatus = 'BORDERLINE';
    decisionReason = `CONDITIONALLY APPROVED AT HIGHER RISK RATE (${finalRate}% p.a., 75% of request = ₹${approvedAmount.toLocaleString('en-IN')}). Quarterly operating cash-flow and collateral covenants apply.`;
  } else {
    decisionReason = `APPROVED at ${finalRate}% p.a. Trailing 90-day operating cash flow annualizes to ₹${Math.round(annualOperatingCashFlowINR).toLocaleString('en-IN')}; DSCR ${dscrRatio}x, debt/equity ${debtToEquityRatio}x, collateral coverage ${collateralCoveragePct}%.`;
  }

  const finalMonthlyEmi = approvedAmount > 0 ? calculateMonthlyEmi(approvedAmount, finalRate, params.tenureMonths) : 0;

  const loan = await LoanApplication.create({
    loanCode: `LN-${Date.now().toString().slice(-6)}`,
    requestedAmountINR: params.requestedAmountINR,
    approvedAmountINR: approvedAmount,
    tenureMonths: params.tenureMonths,
    interestRatePct: finalRate,
    monthlyEmiINR: finalMonthlyEmi,
    remainingPrincipalINR: approvedAmount,
    purpose: params.purpose,
    collateralOffered: params.collateralOffered,
    mdPitchExplanation: params.mdPitchExplanation,
    status: status === 'APPROVED' || status === 'APPROVED_HIGHER_RATE' ? 'ACTIVE_REPAYING' : 'REJECTED',
    bankEvaluation: {
      dscrRatio,
      debtToEquityRatio,
      collateralCoveragePct,
      rbiNormStatus,
      hardQuestions,
      decisionReason,
      operatingIncome90dINR: operatingIncomeINR,
      operatingCashFlow90dINR,
      eligibleCollateralINR,
      existingDebtINR: existingDebt,
    },
    aiAdviceSnapshot: params.aiAdviceSnapshot,
    appliedAt: simState?.simTime ?? new Date(),
  });

  if (approvedAmount > 0) {
    await recordLedgerEntry({
      actorType: 'MD',
      actorName: 'Managing Director & CEO',
      section: 'FINANCE',
      subSection: 'LOANS',
      direction: 'INFLOW',
      amountINR: approvedAmount,
      vendorOrCounterparty: loan.bankName,
      reason: `Loan disbursement (${loan.loanCode}): ${params.purpose}`,
      aiAdviceShown: params.aiAdviceSnapshot
        ? {
            agentName: params.aiAdviceSnapshot.agentName,
            recommendation: `Suggested ₹${(params.aiAdviceSnapshot.suggestedAmountINR / 1e7).toFixed(2)} Cr`,
            riskNote: params.aiAdviceSnapshot.riskNote,
          }
        : undefined,
      mdDecision: 'SELF_EXECUTED',
      resultSummary: `${status}: ₹${(approvedAmount / 1e7).toFixed(2)} Cr credited at ${finalRate}% p.a., EMI ₹${(finalMonthlyEmi / 1e5).toFixed(2)} L/mo`,
      referenceModel: 'LoanApplication',
      referenceId: String(loan._id),
      provenance: 'SIMULATED',
    });
  } else {
    await recordLedgerEntry({
      actorType: 'MD',
      actorName: 'Managing Director & CEO',
      section: 'FINANCE',
      subSection: 'LOANS',
      direction: 'INFO',
      amountINR: 0,
      vendorOrCounterparty: loan.bankName,
      reason: `Loan application rejected (${loan.loanCode}): ${params.purpose}`,
      mdDecision: 'SELF_EXECUTED',
      resultSummary: decisionReason,
      referenceModel: 'LoanApplication',
      referenceId: String(loan._id),
      provenance: 'SIMULATED',
    });
  }

  return { loan, bankDecisionStatus: status };
}

/**
 * Multi-Agent Voice Boardroom Discussion Engine:
 * Context-aware analytical debates across CFO, CCO, Chief Safety Officer, COO, CHRO & Independent AI Bank.
 * Supports multi-turn pitches ("think about a new route") AND real execution when MD confirms ("okay I confirm the idea and proceed to work on that").
 */
export async function runBoardroomDiscussionTurn(params: {
  meetingId: string;
  mdUtterance: string;
}) {
  const meeting = await BoardroomMeeting.findById(params.meetingId);
  if (!meeting) throw new Error('Meeting not found');

  const [simState, fleet, routes, flights, airports, staffCount, attendees] = await Promise.all([
    SimulationState.findOne({ key: 'GLOBAL_SIM' }).lean(),
    Aircraft.find().select('modelCode status').lean(),
    Route.find().select('routeCode isActive demandProfile.avgMarketFareINR').lean(),
    FlightInstance.find().limit(20).select('status').lean(),
    Airport.find().select('iata lat lon').lean(),
    Staff.countDocuments(),
    AiAgentProfile.find({ agentId: { $in: meeting.attendeeIds } }).lean(),
  ]);

  meeting.transcript.push({
    speakerId: 'md-ceo',
    speakerName: 'Managing Director (You)',
    speakerRole: 'MD & CEO',
    text: params.mdUtterance,
    timestamp: new Date(),
  });

  const outcome = await generateBoardroomTurnOutcome({
    mdUtterance: params.mdUtterance,
    attendees,
    contextState: (meeting.contextState ?? {}) as BoardroomContextState,
    simState: simState
      ? {
          simDate: simState.simTime,
          cashBalanceINR: simState.cashBalanceINR,
          staffCount,
        }
      : null,
    fleet,
    routes,
    flights,
    airports,
    tryLlmRefine: (prompt) => tryOllamaText(prompt),
  });

  for (const r of outcome.replies) {
    meeting.transcript.push({
      speakerId: r.agentId,
      speakerName: r.agentName,
      speakerRole: r.roleTitle,
      text: r.text,
      disagreesWith: r.disagreesWith,
      timestamp: new Date(),
    });
  }

  meeting.contextState = outcome.updatedContext as unknown as Record<string, unknown>;
  meeting.markModified('contextState');

  if (outcome.newProposedAction) {
    meeting.proposedActionItems.push(outcome.newProposedAction);
  }

  await meeting.save();

  if (outcome.executedActionSummary) {
    sseBus.emit('agent.activity', {
      simDate: simState?.simTime ?? new Date(),
      message: `Boardroom directive executed: ${outcome.executedActionSummary}`,
    });
  }

  return {
    meeting,
    screenConfirmationRepeat: outcome.screenConfirmationRepeat,
    executedActionSummary: outcome.executedActionSummary,
    contextState: outcome.updatedContext,
  };
}

export async function concludeBoardroomMeeting(meetingId: string, confirmToInbox: boolean) {
  const meeting = await BoardroomMeeting.findById(meetingId);
  if (!meeting) throw new Error('Meeting not found');

  meeting.status = 'CONCLUDED';
  meeting.minutesSummary = `Boardroom session "${meeting.title}" concluded with ${meeting.transcript.length} recorded statements across ${meeting.attendeeIds.length} AI officers. ${meeting.proposedActionItems.length} action items logged.`;

  if (confirmToInbox && meeting.proposedActionItems.length > 0) {
    for (const item of meeting.proposedActionItems) {
      if (item.confirmedByMd) continue; // Already executed & pushed into Inbox during boardroom turn
      item.confirmedByMd = true;
      await DecisionInboxItem.create({
        inboxCode: `INB-MTG-${Date.now()}-${Math.floor(Math.random() * 100)}`,
        title: `Boardroom Action: ${item.description.slice(0, 64)}`,
        moduleSection: 'FINANCE',
        urgency: 'MEDIUM',
        raisedByAgentId: 'csuite-coo',
        raisedByAgentName: item.ownerAgent,
        summary: item.description,
        amountINR: 0,
        bestCaseINR: 15000000,
        expectedCaseINR: 8000000,
        worstCaseINR: -4000000,
        recommendation: 'Review detailed financial or operational impact before executing.',
        risks: ['Requires formal sign-off against quarterly budget'],
        ifWaitConsequence: 'Action stays queued with zero capital committed.',
        actionType: 'BOARDROOM_FOLLOWUP',
        actionPayload: { meetingId: String(meeting._id) },
        status: 'PENDING',
      });
    }
  }

  await meeting.save();
  await recordLedgerEntry({
    actorType: 'MD',
    actorName: 'Managing Director & CEO',
    section: 'AI_MEETING',
    subSection: 'MEETING_MINUTES',
    direction: 'INFO',
    amountINR: 0,
    vendorOrCounterparty: 'AI Executive Boardroom',
    reason: `Boardroom Meeting Minutes: ${meeting.title}`,
    mdDecision: 'SELF_EXECUTED',
    resultSummary: meeting.minutesSummary,
    referenceModel: 'BoardroomMeeting',
    referenceId: String(meeting._id),
  });

  return meeting;
}

export async function runAutonomousAgentCycle(
  simDate: Date,
  mode: 'PULSE' | 'DAILY' | 'MANUAL' = 'PULSE'
) {
  return executeAllAgentsCycle(simDate, mode);
}
