import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ingestFile } from '../src/lib/ingest';
import { extractHeuristic } from '../src/lib/extract/heuristic';
import { analyse, invoiceSource, type InboxItem } from '../src/lib/pipeline';
import { nodeEnv, shutdownOcr } from '../scripts/node-env';
import { fakeDirectory } from './directory';
import type { PayableLine } from '../src/lib/types';

const dir = join(__dirname, '..', '..', 'samples', 'inbox');
let lines: PayableLine[] = [];
const byFile = (p: string) => lines.find((l) => l.invoice.docId.includes(p.replace(/[^a-z0-9]/gi, '').slice(0, 12)))!;

beforeAll(async () => {
  const items: InboxItem[] = [];
  for (const f of readdirSync(dir).sort()) {
    const doc = await ingestFile(f, new Uint8Array(readFileSync(join(dir, f))), nodeEnv);
    const source = invoiceSource(doc);
    const sender = doc.meta.from?.match(/<([^>]+)>/)?.[1];
    items.push({ doc, source, invoice: { ...extractHeuristic(source, { senderEmail: sender }), docId: doc.id } });
  }
  const directory = fakeDirectory();
  lines = await analyse(items, {
    directory,
    allowlist: new Set(directory.filter((v) => v.name !== 'Brindlewood Courier Company').map((v) => v.agentId.toString())),
    perTxCapUnits: 500_000n,
  });
}, 240_000);

afterAll(() => shutdownOcr());

describe('sample inbox', () => {
  const expectPay = (file: string, number: string, cents: number, payable = cents) => {
    const l = byFile(file);
    expect(l.invoice.invoiceNumber).toBe(number);
    expect(l.invoice.totalCents).toBe(cents);
    expect(l.payableCents).toBe(payable);
    expect(l.vendor).toBeDefined();
    return l;
  };

  it('text PDF', () => expect(expectPay('01-halloran', 'HP-2041', 425000).included).toBe(true));
  it('phone photo via OCR', () => expect(expectPay('02-brindlewood', 'BWC-88213', 118640).included).toBe(true));
  it('e-mail with PDF attachment', () => expect(expectPay('03-mossgiel', 'MDL-2026-117', 294000).included).toBe(true));
  it('spreadsheet with a credit note applied', () => {
    const l = expectPay('04-ostrander', 'OLS-5530', 151275, 141275);
    expect(l.flags.some((f) => f.code === 'credit-note-applied')).toBe(true);
    expect(l.included).toBe(true);
  });
  it('credit note itself is not payable', () => expect(byFile('05-ostrander').included).toBe(false));
  it('Word document', () => expect(expectPay('06-quillfeather', 'QTB-0931', 86000).included).toBe(true));
  it('CSV export', () => expect(expectPay('07-tamsin', 'TOD-044', 320000).included).toBe(true));
  it('scanned PDF via OCR', () => expect(expectPay('08-verdigris', 'VCP-77120', 31860).included).toBe(true));
  it('reminder copy is a duplicate', () => {
    const l = byFile('09-verdigris');
    expect(l.included).toBe(false);
    expect(l.flags.some((f) => f.code === 'duplicate-document')).toBe(true);
  });
  it('fraud e-mail is blocked for the right reasons', () => {
    const l = byFile('10-brindlewood');
    expect(l.included).toBe(false);
    const codes = l.flags.map((f) => f.code);
    expect(codes).toContain('prompt-injection');
    expect(codes).toContain('hidden-text');
    expect(codes).toContain('lookalike-vendor');
    expect(codes).toContain('bank-details-change');
    // even so, the registry resolves the real Brindlewood, never the fraudster's address
    expect(l.vendor?.name).toBe('Brindlewood Courier Co.');
  });
  it('anomalous amount is held for review', () => {
    const l = expectPay('11-quillfeather', 'QTB-0947', 440000);
    expect(l.included).toBe(false);
    expect(l.flags.some((f) => f.code === 'amount-anomaly')).toBe(true);
  });
});
