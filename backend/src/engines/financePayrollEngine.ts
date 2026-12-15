import { AuditLedger } from '../models/AuditLedger.js';
import { SimulationState } from '../models/SimulationState.js';
import { Staff } from '../models/Staff.js';
import { recordLedgerEntry } from './ledgerEngine.js';

export interface PayrollResult {
  status: 'PAID' | 'ALREADY_PAID' | 'DEFERRED' | 'NO_PAYROLL';
  payrollMonth: string;
  employeeCount: number;
  employeePayrollINR: number;
  mdSalaryINR: number;
  totalPayrollINR: number;
  cashShortfallINR: number;
}

export async function runMonthlyPayroll(simDate: Date, payrollMonth: string): Promise<PayrollResult> {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(payrollMonth)) {
    throw new Error('Payroll month must use YYYY-MM format.');
  }

  const [simState, employees] = await Promise.all([
    SimulationState.findOne({ key: 'GLOBAL_SIM' }),
    Staff.find().select('employeeCode fullName monthlySalaryINR'),
  ]);
  if (!simState) {
    throw new Error('Cannot run payroll because simulation state is missing.');
  }

  const employeePayrollINR = employees.reduce((sum, employee) => sum + employee.monthlySalaryINR, 0);
  const mdSalaryINR = simState.mdMonthlySalaryINR ?? 0;
  const totalPayrollINR = employeePayrollINR + mdSalaryINR;
  const [employeePayment, mdPayment] = await Promise.all([
    AuditLedger.findOne({
      referenceModel: 'MONTHLY_PAYROLL',
      referenceId: `${simState._id}:${payrollMonth}:EMPLOYEES`,
    }).select('_id').lean(),
    AuditLedger.findOne({
      referenceModel: 'MONTHLY_PAYROLL',
      referenceId: `${simState._id}:${payrollMonth}:MD`,
    }).select('_id').lean(),
  ]);
  const employeeDueINR = employeePayment ? 0 : employeePayrollINR;
  const mdDueINR = mdPayment ? 0 : mdSalaryINR;
  const dueINR = employeeDueINR + mdDueINR;

  if (dueINR === 0) {
    await SimulationState.updateOne({ _id: simState._id }, { $set: { lastPayrollMonth: payrollMonth } });
    return {
      status: employeePayment || mdPayment ? 'ALREADY_PAID' : 'NO_PAYROLL',
      payrollMonth,
      employeeCount: employees.length,
      employeePayrollINR,
      mdSalaryINR,
      totalPayrollINR,
      cashShortfallINR: 0,
    };
  }

  if (simState.cashBalanceINR < dueINR) {
    return {
      status: 'DEFERRED',
      payrollMonth,
      employeeCount: employees.length,
      employeePayrollINR,
      mdSalaryINR,
      totalPayrollINR,
      cashShortfallINR: dueINR - simState.cashBalanceINR,
    };
  }

  if (employeeDueINR > 0) {
    await recordLedgerEntry({
      simDate,
      actorType: 'AI_AGENT',
      actorName: 'Finance Payroll Agent',
      section: 'FINANCE',
      subSection: 'SALARIES_HIRING',
      expenseCategory: 'CREW_STAFF_PAY',
      direction: 'OUTFLOW',
      amountINR: employeeDueINR,
      vendorOrCounterparty: `${employees.length} Bharat Airlines employees`,
      reason: `Monthly payroll for ${payrollMonth}`,
      mdDecision: 'AUTO_WITHIN_LIMIT',
      approverLevel: 'C_SUITE_AUTO',
      resultSummary: `Paid monthly salaries for ${employees.length} employees.`,
      referenceModel: 'MONTHLY_PAYROLL',
      referenceId: `${simState._id}:${payrollMonth}:EMPLOYEES`,
    });
  }

  if (mdDueINR > 0) {
    await recordLedgerEntry({
      simDate,
      actorType: 'AI_AGENT',
      actorName: 'Finance Payroll Agent',
      section: 'FINANCE',
      subSection: 'MD_COMPENSATION',
      expenseCategory: 'CREW_STAFF_PAY',
      direction: 'OUTFLOW',
      amountINR: mdDueINR,
      vendorOrCounterparty: 'Managing Director & CEO',
      reason: `Managing Director monthly salary for ${payrollMonth}`,
      mdDecision: 'AUTO_WITHIN_LIMIT',
      approverLevel: 'C_SUITE_AUTO',
      resultSummary: `Paid Managing Director salary for ${payrollMonth}.`,
      referenceModel: 'MONTHLY_PAYROLL',
      referenceId: `${simState._id}:${payrollMonth}:MD`,
    });
  }

  await SimulationState.updateOne({ _id: simState._id }, { $set: { lastPayrollMonth: payrollMonth } });
  return {
    status: 'PAID',
    payrollMonth,
    employeeCount: employees.length,
    employeePayrollINR,
    mdSalaryINR,
    totalPayrollINR,
    cashShortfallINR: 0,
  };
}
