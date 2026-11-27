// Accounting-ready exports. Formats follow the import templates documented by Xero and QuickBooks Online.
import type { ReconRow, Settlement } from './reconcile';
import { formatUnits } from '../money';

const csvCell = (v: unknown) => {
  const s = v === undefined || v === null ? '' : String(v);
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};
const toCsv = (rows: unknown[][]) => rows.map((r) => r.map(csvCell).join(',')).join('\r\n') + '\r\n';

const dmy = (ts?: number) => {
  const d = ts ? new Date(ts * 1000) : new Date();
  return `${String(d.getUTCDate()).padStart(2, '0')}/${String(d.getUTCMonth() + 1).padStart(2, '0')}/${d.getUTCFullYear()}`;
};
const mdy = (ts?: number) => {
  const d = ts ? new Date(ts * 1000) : new Date();
  return `${String(d.getUTCMonth() + 1).padStart(2, '0')}/${String(d.getUTCDate()).padStart(2, '0')}/${d.getUTCFullYear()}`;
};
const amt = (cents: number) => (cents / 100).toFixed(2);

/**
 * Xero "precoded" bank statement import for a bank account that represents the tUSD8 treasury.
 * Each settlement is a spend line coded to the bill's GL account, so Xero can match it to the bill.
 */
export function xeroBankStatement(rows: ReconRow[], explorer: string): string {
  const header = ['*Date', '*Amount', 'Payee', 'Description', 'Reference', 'Cheque No.', 'Analysis code', 'Transaction type', 'Account code', 'Tax type'];
  const lines = rows
    .filter((r) => r.settlement)
    .map((r) => {
      const s = r.settlement!;
      return [dmy(s.timestamp), `-${amt(s.amountCents)}`, s.vendorName, `tUSD8 settlement batch ${s.batchId} line ${s.lineIndex}; tx ${explorer}/tx/${s.txHash}`, s.ref, '', `batch-${s.batchId}`, 'Debit', r.ledger?.glAccount ?? '', 'Tax Exempt'];
    });
  return toCsv([header, ...lines]);
}

/** Xero bills (Accounts Payable invoices) import, for payments that have no bill yet. */
export function xeroBillsForUnrecorded(rows: ReconRow[]): string {
  const header = ['*ContactName', 'EmailAddress', '*InvoiceNumber', '*InvoiceDate', '*DueDate', 'Description', '*Quantity', '*UnitAmount', '*AccountCode', '*TaxType', 'Currency'];
  const lines = rows
    .filter((r) => r.status === 'unrecorded-payment' && r.settlement)
    .map((r) => [r.settlement!.vendorName, '', r.settlement!.ref, dmy(r.settlement!.timestamp), dmy(r.settlement!.timestamp), `Paid on-chain (tx ${r.settlement!.txHash})`, 1, amt(r.settlement!.amountCents), '', 'Tax Exempt', 'USD']);
  return toCsv([header, ...lines]);
}

/** QuickBooks Online bank transaction upload, 4-column layout (Date, Description, Credit, Debit). */
export function quickbooksBankCsv(rows: ReconRow[]): string {
  const header = ['Date', 'Description', 'Credit', 'Debit'];
  const lines = rows.filter((r) => r.settlement).map((r) => [mdy(r.settlement!.timestamp), `${r.settlement!.vendorName} ${r.settlement!.ref} (tUSD8 batch ${r.settlement!.batchId})`, '', amt(r.settlement!.amountCents)]);
  return toCsv([header, ...lines]);
}

/** Full audit trail: every reconciliation row with chain evidence. */
export function auditCsv(rows: ReconRow[], explorer: string, unitsLabel = 'tUSD8'): string {
  const header = ['Status', 'Bill ID', 'Vendor', 'Invoice', 'Ledger amount', 'Settled amount', `Settled (${unitsLabel})`, 'Difference', 'Batch', 'Payee agent ID', 'Payee wallet', 'Invoice hash', 'Tx hash', 'Explorer', 'Explanation', 'Suggested action'];
  const lines = rows.map((r) => [
    r.status,
    r.ledger?.billId ?? '',
    r.ledger?.vendor ?? r.settlement?.vendorName ?? '',
    r.ledger?.invoiceNumber ?? r.settlement?.ref ?? '',
    r.ledger ? amt(r.ledger.amountCents) : '',
    r.settlement ? amt(r.settlement.amountCents) : '',
    r.settlement ? formatUnits(r.settlement.amountUnits) : '',
    amt(r.differenceCents),
    r.settlement?.batchId.toString() ?? '',
    r.settlement?.payeeAgentId.toString() ?? '',
    r.settlement?.payee ?? '',
    r.settlement?.invoiceHash ?? '',
    r.settlement?.txHash ?? '',
    r.settlement ? `${explorer}/tx/${r.settlement.txHash}` : '',
    r.explanation,
    r.action,
  ]);
  return toCsv([header, ...lines]);
}

export function settlementsCsv(settlements: Settlement[], explorer: string): string {
  const header = ['Batch', 'Line', 'Vendor', 'Payee agent ID', 'Payee wallet', 'Reference', 'Amount (USD)', 'Amount (base units)', 'Invoice hash', 'Tx hash', 'Explorer'];
  return toCsv([header, ...settlements.map((s) => [s.batchId.toString(), s.lineIndex, s.vendorName, s.payeeAgentId.toString(), s.payee, s.ref, amt(s.amountCents), s.amountUnits.toString(), s.invoiceHash, s.txHash, `${explorer}/tx/${s.txHash}`])]);
}
