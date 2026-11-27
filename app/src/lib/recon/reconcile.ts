// Reconciliation: on-chain PaymentSettled events vs the internal ERP/AP ledger export.
import { parseCsv } from '../ingest';
import { normaliseInvoiceNumber, displayInvoiceNumber } from '../invoiceKey';
import { formatCents, parseMoney } from '../money';
import { normName } from '../risk/vendor';

export interface Settlement {
  batchId: bigint;
  invoiceHash: `0x${string}`;
  payeeAgentId: bigint;
  payee: `0x${string}`;
  amountCents: number;
  amountUnits: bigint;
  ref: string;
  vendorName: string;
  txHash: `0x${string}`;
  blockNumber: bigint;
  timestamp?: number;
  lineIndex: number;
}

export interface LedgerRow {
  billId: string;
  vendor: string;
  invoiceNumber: string;
  invoiceDate?: string;
  dueDate?: string;
  amountCents: number;
  currency: string;
  status: string;
  paidDate?: string;
  glAccount?: string;
  memo?: string;
}

export type MatchStatus = 'matched' | 'short-paid' | 'over-paid' | 'duplicate-in-ledger' | 'missing-settlement' | 'unrecorded-payment' | 'open';

export interface ReconRow {
  status: MatchStatus;
  severity: 'ok' | 'warn' | 'error' | 'info';
  ledger?: LedgerRow;
  settlement?: Settlement;
  differenceCents: number;
  title: string;
  explanation: string;
  action: string;
}

export interface KnownCredit {
  number: string;
  appliesTo: string;
  amountCents: number;
}

/** Accepts common header spellings from Xero, QuickBooks and generic AP exports. */
export function parseLedgerCsv(csv: string): LedgerRow[] {
  const rows = parseCsv(csv);
  if (!rows.length) return [];
  const h = rows[0].map((x) => x.trim().toLowerCase().replace(/[^a-z]/g, ''));
  const col = (...names: string[]) => h.findIndex((x) => names.includes(x));
  const c = {
    id: col('billid', 'id', 'billno', 'transactionid', 'docnumber'),
    vendor: col('vendor', 'supplier', 'contactname', 'payee', 'vendorname'),
    num: col('invoicenumber', 'invoiceno', 'reference', 'billnumber', 'refno'),
    date: col('invoicedate', 'date', 'billdate'),
    due: col('duedate', 'due'),
    amount: col('amount', 'total', 'amountdue', 'openbalance'),
    cur: col('currency'),
    status: col('status'),
    paid: col('paiddate', 'paymentdate'),
    gl: col('glaccount', 'accountcode', 'account'),
    memo: col('memo', 'description'),
  };
  return rows
    .slice(1)
    .filter((r) => r.length > 1)
    .map((r, i) => ({
      billId: (c.id >= 0 ? r[c.id] : '') || `row-${i + 2}`,
      vendor: c.vendor >= 0 ? r[c.vendor] : '',
      invoiceNumber: c.num >= 0 ? r[c.num] : '',
      invoiceDate: c.date >= 0 ? r[c.date] : undefined,
      dueDate: c.due >= 0 ? r[c.due] : undefined,
      amountCents: parseMoney(c.amount >= 0 ? r[c.amount] : '0') ?? 0,
      currency: (c.cur >= 0 ? r[c.cur] : '') || 'USD',
      status: c.status >= 0 ? r[c.status] : '',
      paidDate: c.paid >= 0 ? r[c.paid] || undefined : undefined,
      glAccount: c.gl >= 0 ? r[c.gl] : undefined,
      memo: c.memo >= 0 ? r[c.memo] : undefined,
    }));
}

const sameVendor = (a: string, b: string) => {
  const x = normName(a).split(' ')[0];
  const y = normName(b).split(' ')[0];
  return !!x && x === y;
};

const isTransposition = (a: number, b: number) => {
  const x = String(Math.abs(a));
  const y = String(Math.abs(b));
  return x.length === y.length && x !== y && [...x].sort().join('') === [...y].sort().join('');
};

export function reconcile(ledger: LedgerRow[], settlements: Settlement[], credits: KnownCredit[] = []): ReconRow[] {
  const out: ReconRow[] = [];
  const usedSettlements = new Set<Settlement>();
  const groups = new Map<string, LedgerRow[]>();
  for (const row of ledger) {
    const k = `${normName(row.vendor).split(' ')[0]}|${normaliseInvoiceNumber(row.invoiceNumber)}`;
    groups.set(k, [...(groups.get(k) ?? []), row]);
  }

  for (const rows of groups.values()) {
    const [primary, ...dupes] = rows;
    const num = normaliseInvoiceNumber(primary.invoiceNumber);
    const s = settlements.find((x) => !usedSettlements.has(x) && normaliseInvoiceNumber(x.ref) === num && sameVendor(x.vendorName, primary.vendor));
    const label = `${displayInvoiceNumber(primary.invoiceNumber)} · ${primary.vendor}`;
    if (s) {
      usedSettlements.add(s);
      const diff = s.amountCents - primary.amountCents;
      if (diff === 0) {
        out.push({ status: 'matched', severity: 'ok', ledger: primary, settlement: s, differenceCents: 0, title: label, explanation: `Paid ${formatCents(s.amountCents)} on-chain, exactly as booked.`, action: primary.status.toLowerCase() === 'paid' ? 'None.' : `Mark bill ${primary.billId} as paid.` });
      } else if (diff < 0) {
        const credit = credits.find((c) => normaliseInvoiceNumber(c.appliesTo) === num && Math.abs(c.amountCents) === -diff);
        out.push({
          status: 'short-paid',
          severity: 'warn',
          ledger: primary,
          settlement: s,
          differenceCents: diff,
          title: label,
          explanation: credit
            ? `We paid ${formatCents(s.amountCents)}, ${formatCents(-diff)} less than the ${formatCents(primary.amountCents)} booked, because credit note ${credit.number} was deducted at payment time. The ledger has no matching credit.`
            : `We paid ${formatCents(s.amountCents)} but the ledger expects ${formatCents(primary.amountCents)}: ${formatCents(-diff)} is still owed or a credit is missing from the books.`,
          action: credit ? `Book credit note ${credit.number} (${formatCents(-diff)}) against bill ${primary.billId}, then mark it paid.` : `Confirm with the vendor whether ${formatCents(-diff)} is still due.`,
        });
      } else {
        out.push({
          status: 'over-paid',
          severity: 'error',
          ledger: primary,
          settlement: s,
          differenceCents: diff,
          title: label,
          explanation:
            `We paid ${formatCents(s.amountCents)} but the bill was booked at ${formatCents(primary.amountCents)} (${formatCents(diff)} more).` +
            (isTransposition(s.amountCents, primary.amountCents) ? ' The two amounts contain the same digits in a different order, which usually means the bill was keyed in with two digits swapped.' : ''),
          action: isTransposition(s.amountCents, primary.amountCents)
            ? `Check the original invoice; if it says ${formatCents(s.amountCents)}, correct bill ${primary.billId}.`
            : `Ask the vendor to refund ${formatCents(diff)} or hold it as a credit.`,
        });
      }
    } else if (primary.status.toLowerCase() === 'paid') {
      out.push({ status: 'missing-settlement', severity: 'error', ledger: primary, differenceCents: -primary.amountCents, title: label, explanation: `The ledger marks bill ${primary.billId} as paid${primary.paidDate ? ` on ${primary.paidDate}` : ''}, but there is no matching settlement from this treasury on-chain.`, action: 'Find the payment (another account?) or reopen the bill; it may still be owed.' });
    } else {
      out.push({ status: 'open', severity: 'info', ledger: primary, differenceCents: 0, title: label, explanation: `Booked for ${formatCents(primary.amountCents)} and not paid yet.`, action: 'Nothing to reconcile yet.' });
    }
    for (const d of dupes) {
      out.push({
        status: 'duplicate-in-ledger',
        severity: 'error',
        ledger: d,
        differenceCents: -d.amountCents,
        title: `${displayInvoiceNumber(d.invoiceNumber)} · ${d.vendor}`,
        explanation: `Bill ${d.billId} repeats bill ${primary.billId}: same vendor, same invoice number, ${formatCents(d.amountCents)}. Only one payment exists (and the treasury contract will never pay the same invoice twice).`,
        action: `Void bill ${d.billId}.`,
      });
    }
  }

  for (const s of settlements) {
    if (usedSettlements.has(s)) continue;
    out.push({ status: 'unrecorded-payment', severity: 'warn', settlement: s, differenceCents: s.amountCents, title: `${s.ref} · ${s.vendorName}`, explanation: `${formatCents(s.amountCents)} was paid to ${s.vendorName} on-chain, but no bill for ${s.ref} exists in the ledger.`, action: 'Create the bill (use the Xero bills export) and mark it paid.' });
  }

  const order: MatchStatus[] = ['over-paid', 'missing-settlement', 'duplicate-in-ledger', 'short-paid', 'unrecorded-payment', 'open', 'matched'];
  return out.sort((a, b) => order.indexOf(a.status) - order.indexOf(b.status));
}

export function summarise(rows: ReconRow[]) {
  const count = (s: MatchStatus) => rows.filter((r) => r.status === s).length;
  return {
    matched: count('matched'),
    discrepancies: rows.filter((r) => r.severity === 'error' || r.severity === 'warn').length,
    shortPaid: count('short-paid'),
    overPaid: count('over-paid'),
    duplicates: count('duplicate-in-ledger'),
    missing: count('missing-settlement'),
    unrecorded: count('unrecorded-payment'),
    open: count('open'),
    settledCents: rows.reduce((a, r) => a + (r.settlement?.amountCents ?? 0), 0),
  };
}
