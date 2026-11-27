// Deterministic extractor: label-driven regexes over the visible text. Always available (no WebGPU needed),
// fast, and every value it returns is grounded in the source by construction (it records the span).
import type { ExtractedInvoice, IngestedDoc, LineItem, Span, EvidenceField } from '../types';
import { parseMoney } from '../money';

const MONTHS: Record<string, number> = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, sept: 9, oct: 10, nov: 11, dec: 12 };

export function parseDate(raw: string): string | undefined {
  const s = raw.trim();
  let m = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (m) return `${m[1]}-${m[2]}-${m[3]}`;
  m = s.match(/^(\d{1,2})\s+([A-Za-z]{3,9})\.?,?\s+(\d{4})/);
  if (m && MONTHS[m[2].slice(0, 3).toLowerCase()]) return iso(+m[3], MONTHS[m[2].slice(0, 3).toLowerCase()], +m[1]);
  m = s.match(/^([A-Za-z]{3,9})\.?\s+(\d{1,2}),?\s+(\d{4})/);
  if (m && MONTHS[m[1].slice(0, 3).toLowerCase()]) return iso(+m[3], MONTHS[m[1].slice(0, 3).toLowerCase()], +m[2]);
  m = s.match(/^(\d{1,2})\.(\d{1,2})\.(\d{4})/);
  if (m) return iso(+m[3], +m[2], +m[1]);
  m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})/);
  if (m) {
    const a = +m[1];
    const b = +m[2];
    return a > 12 ? iso(+m[3], b, a) : iso(+m[3], a, b); // US month-first unless impossible
  }
  return undefined;
}

const iso = (y: number, mo: number, d: number) =>
  mo >= 1 && mo <= 12 && d >= 1 && d <= 31 ? `${y}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}` : undefined;

const DATE_RX = String.raw`(\d{4}-\d{2}-\d{2}(?:T[\d:.]+Z?)?|\d{1,2}\s+[A-Za-z]{3,9}\.?,?\s+\d{4}|[A-Za-z]{3,9}\.?\s+\d{1,2},?\s+\d{4}|\d{1,2}[./]\d{1,2}[./]\d{4})`;
const AMOUNT_RX = String.raw`((?:USD|US\$|\$|EUR|€|GBP|£)?\s*-?\(?\s*\d[\d ,. ]*\d\)?|(?:USD|US\$|\$)?\s*-?\d)`;

interface Hit {
  value: string;
  span: Span;
  priority: number;
}

/** Finds `label <sep> value` where value matches `valueRx`; returns the best (lowest priority index, then first). */
function findLabelled(text: string, labels: string[], valueRx: string, opts: { sameLineOnly?: boolean } = {}): Hit | undefined {
  let best: Hit | undefined;
  labels.forEach((label, priority) => {
    const sep = opts.sameLineOnly ? String.raw`[ \t]*[:#]?[ \t]*` : String.raw`\s*[:#]?\s*`;
    const rx = new RegExp(String.raw`(?:^|[^A-Za-z])${escape(label)}${sep}${valueRx}`, 'gim');
    for (const m of text.matchAll(rx)) {
      const value = m[m.length - 1];
      const start = m.index! + m[0].lastIndexOf(value);
      const hit = { value, span: { start, end: start + value.length }, priority };
      if (!best || priority < best.priority) best = hit;
      break;
    }
  });
  return best;
}

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '\\s+');

const INVOICE_LABELS = [
  'Credit note no.',
  'Credit note number',
  'Invoice No.',
  'Invoice No',
  'Invoice number',
  'Invoice #',
  'Inv. number',
  'Inv. no.',
  'Document number',
  'Document no.',
  'invoice number',
  'Bill number',
  'Invoice',
];
const NUMBER_TOKEN = String.raw`([A-Z]{1,6}[\-/]?\d[A-Z0-9\-/]{1,20}|\d{3,}[A-Z0-9\-/]*)`;

const ISSUE_LABELS = ['Invoice date', 'Date of issue', 'Issue date', 'Issued', 'invoice date', 'Dated', 'Date'];
const DUE_LABELS = ['Payment due', 'Due date', 'Payable by', 'Terms: due', 'due date', 'Pay by', 'Due on', 'Due'];
const TOTAL_LABELS = [
  'Total due',
  'Amount due',
  'Balance due',
  'Total payable',
  'Total (USD)',
  'Credit amount',
  'Grand total',
  'TOTAL',
  'Total',
];

export function extractHeuristic(doc: IngestedDoc, context?: { senderEmail?: string }): ExtractedInvoice {
  const text = doc.text;
  const evidence: Partial<Record<EvidenceField, Span>> = {};
  const head = text.slice(0, 400);
  const docType: ExtractedInvoice['docType'] = /credit\s+note/i.test(head) ? 'credit-note' : /\binvoice\b|amount due|total due|bill/i.test(text) ? 'invoice' : 'unknown';

  // invoice number
  const numHit = findLabelled(text, INVOICE_LABELS, NUMBER_TOKEN, { sameLineOnly: false });
  if (numHit) evidence.invoiceNumber = numHit.span;

  // dates
  const issue = findLabelled(text, ISSUE_LABELS, DATE_RX, { sameLineOnly: true });
  const due = findLabelled(text, DUE_LABELS, DATE_RX, { sameLineOnly: true });
  if (issue) evidence.invoiceDate = issue.span;
  if (due) evidence.dueDate = due.span;

  // total: prefer explicit total labels; take the last occurrence of the winning label (totals sit at the bottom)
  let total: Hit | undefined;
  for (let p = 0; p < TOTAL_LABELS.length && !total; p++) {
    const rx = new RegExp(String.raw`(?:^|[^A-Za-z])${escape(TOTAL_LABELS[p])}[ \t]*[:]?[ \t]*${AMOUNT_RX}`, 'gim');
    const all = [...text.matchAll(rx)].filter((m) => !/sub\s*total/i.test(text.slice(Math.max(0, m.index! - 4), m.index! + 12)));
    const m = all[all.length - 1];
    if (m && parseMoney(m[1].replace(/\s(?=[\d,.])/g, '')) !== undefined) {
      const start = m.index! + m[0].lastIndexOf(m[1]);
      total = { value: m[1], span: { start, end: start + m[1].length }, priority: p };
    }
  }
  let totalCents = total ? parseMoney(total.value.replace(/\s(?=[\d,.])/g, '')) ?? 0 : 0;
  if (total) evidence.totalCents = total.span;
  if (docType === 'credit-note' && totalCents > 0) totalCents = -totalCents;

  // vendor identity hints
  const taxM = text.match(/Tax\s*ID[\s:]*([A-Z]{2}[A-Z0-9-]{4,})/i) ?? text.match(/supplier tax id:\s*([A-Z0-9-]+)/i);
  const emails = [...text.matchAll(/[A-Za-z0-9._%+-]+@([A-Za-z0-9.-]+\.[A-Za-z]{2,})/g)];
  const vendorEmailM = emails.find((e) => !/larkspur/i.test(e[0])) ?? undefined;
  const senderOk = context?.senderEmail && !/larkspur/i.test(context.senderEmail) ? context.senderEmail : undefined;
  const vendorEmail = vendorEmailM?.[0] ?? senderOk;
  if (vendorEmailM) evidence.vendorEmail = { start: vendorEmailM.index!, end: vendorEmailM.index! + vendorEmailM[0].length };

  // vendor name: explicit field, else the first meaningful line
  let vendorName = '';
  const sup = text.match(/^(?:supplier|vendor|from|seller)\s*:\s*(.+)$/im);
  if (sup && !/@/.test(sup[1])) {
    vendorName = sup[1].trim();
    evidence.vendorName = { start: sup.index! + sup[0].indexOf(sup[1]), end: sup.index! + sup[0].indexOf(sup[1]) + sup[1].length };
  } else {
    const lines = text.split('\n');
    let offset = 0;
    for (const line of lines) {
      const l = line.split(/\s{2,}/)[0].trim();
      if (l && !/^(invoice|credit note|from:|subject:|date:|bill to|description)/i.test(l) && /[A-Za-z]{3}/.test(l) && !/@/.test(l) && !/^\d/.test(l)) {
        vendorName = l;
        const st = offset + line.indexOf(l);
        evidence.vendorName = { start: st, end: st + l.length };
        break;
      }
      offset += line.length + 1;
    }
  }

  // payment instructions
  const wallet = text.match(/0x[a-fA-F0-9]{40}/);
  if (wallet) evidence.walletAddress = { start: wallet.index!, end: wallet.index! + wallet[0].length };
  const bank = text.match(/\b(IBAN|Account\s*(?:No\.?|number)|Sort\s*code)\s*[:]?\s*([A-Z0-9 \-]{6,34})/i);
  if (bank) evidence.bankAccount = { start: bank.index!, end: bank.index! + bank[0].length };
  const claimsNewDetails = /\b(new|updated|changed)\s+(bank|payment|wallet|account|remittance)\b|\bmoved\s+(banks|to a new)|\bno longer (monitored|in use|valid)/i.test(text);

  // credit note target
  const applies = text.match(/applies to invoice\s*:?\s*([A-Z0-9][A-Z0-9\-/]+)/i) ?? text.match(/deduct this credit when paying\s+([A-Z0-9][A-Z0-9\-/]+)/i);
  if (applies) evidence.appliesTo = { start: applies.index! + applies[0].indexOf(applies[1]), end: applies.index! + applies[0].indexOf(applies[1]) + applies[1].length };

  const found = [vendorName, numHit, totalCents !== 0, issue, due].filter(Boolean).length;
  return {
    docId: doc.id,
    docType,
    vendorName,
    vendorEmail,
    vendorTaxId: taxM?.[1],
    invoiceNumber: numHit?.value.replace(/[.,;:]+$/, '') ?? '',
    invoiceDate: issue ? parseDate(issue.value) : undefined,
    dueDate: due ? parseDate(due.value) : undefined,
    currency: /\bEUR\b|€/.test(text) ? 'EUR' : /\bGBP\b|£/.test(text) ? 'GBP' : 'USD',
    totalCents,
    lineItems: extractLineItems(text),
    appliesTo: applies?.[1],
    payment: {
      walletAddress: wallet?.[0],
      bankAccount: bank ? bank[0] : undefined,
      claimsNewDetails,
    },
    evidence,
    engine: 'rules',
    confidence: found / 5,
    ungrounded: [],
  };
}

/** Rows that end in money-looking numbers after a description: "LED panel  12  96.25  1155". */
export function extractLineItems(text: string): LineItem[] {
  const items: LineItem[] = [];
  for (const line of text.split('\n')) {
    const m = line.match(/^\s*([A-Za-z][^\d\n]{3,}?(?:\([^)]*\))?[^\d\n]*?)\s+(\d[\d,.]*)\s+(\d[\d,.]*)(?:\s+(\d[\d,.]*))?\s*$/);
    if (!m) continue;
    const desc = m[1].trim();
    if (/^(sub\s*total|total|tax|balance|amount due|vat)/i.test(desc)) continue;
    const nums = [m[2], m[3], m[4]].filter(Boolean).map((n) => parseMoney(n!)!);
    if (nums.some((n) => n === undefined)) continue;
    const amountCents = nums[nums.length - 1];
    const quantity = nums.length >= 2 ? nums[0] / 100 : undefined;
    const unitPriceCents = nums.length === 3 ? nums[1] : undefined;
    items.push({ description: desc, quantity, unitPriceCents, amountCents });
  }
  return items;
}
