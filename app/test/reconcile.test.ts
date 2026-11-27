import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseLedgerCsv, reconcile, summarise, type Settlement } from '../src/lib/recon/reconcile';
import { xeroBankStatement, quickbooksBankCsv, auditCsv } from '../src/lib/recon/exports';
import { auditReportPdf } from '../src/lib/recon/report';

const csv = readFileSync(join(__dirname, '..', '..', 'samples', 'erp', 'larkspur-ap-ledger-export.csv'), 'utf8');
const s = (ref: string, vendorName: string, cents: number, i: number): Settlement => ({
  batchId: BigInt(i < 3 ? 1 : 2), invoiceHash: `0x${i.toString(16).padStart(64, '0')}`, payeeAgentId: 1n, payee: '0x0000000000000000000000000000000000000001',
  amountCents: cents, amountUnits: BigInt(cents), ref, vendorName, txHash: `0x${'ab'.repeat(32)}`, blockNumber: 1n, timestamp: 1795800000, lineIndex: i,
});
const settlements = [
  s('QTB-0902', 'Quillfeather Translation Bureau', 84000, 0), s('QTB-0915', 'Quillfeather Translation Bureau', 91000, 1), s('VCP-77011', 'Verdigris Coffee Provisioners', 30525, 2),
  s('HP-2041', 'Halloran & Pike', 425000, 3), s('BWC-88213', 'Brindlewood Courier Co.', 118640, 4), s('MDL-2026-117', 'Mossgiel Data Laboratory', 294000, 5),
  s('OLS-5530', 'Ostrander Lamp & Signal', 141275, 6), s('QTB-0931', 'Quillfeather Translation Bureau', 86000, 7), s('TOD-044', 'Tamsin Okafor Design Studio', 320000, 8),
  s('VCP-77120', 'Verdigris Coffee Provisioners', 31860, 9),
];

describe('reconciliation', () => {
  const ledger = parseLedgerCsv(csv);
  const rows = reconcile(ledger, settlements, [{ number: 'CN-118', appliesTo: 'OLS-5530', amountCents: 10000 }]);
  const by = (st: string) => rows.filter((r) => r.status === st).map((r) => r.ledger?.invoiceNumber ?? r.settlement?.ref);
  it('parses the ERP export', () => expect(ledger).toHaveLength(11));
  it('finds every planted discrepancy', () => {
    expect(by('matched').sort()).toEqual(['BWC-88213', 'HP-2041', 'QTB-0902', 'QTB-0915', 'QTB-0931', 'VCP-77011', 'VCP-77120']);
    expect(by('over-paid')).toEqual(['MDL-2026-117']);
    expect(by('short-paid')).toEqual(['OLS-5530']);
    expect(by('duplicate-in-ledger')).toEqual(['VCP-77120']);
    expect(by('missing-settlement')).toEqual(['HP-2033']);
    expect(by('unrecorded-payment')).toEqual(['TOD-044']);
    expect(rows.find((r) => r.status === 'over-paid')!.explanation).toMatch(/swapped/);
    expect(rows.find((r) => r.status === 'short-paid')!.explanation).toMatch(/CN-118/);
    expect(summarise(rows).discrepancies).toBe(5);
  });
  it('produces exports', async () => {
    expect(xeroBankStatement(rows, 'https://x').split('\r\n')[0]).toContain('*Date');
    expect(quickbooksBankCsv(rows).split('\r\n')).toHaveLength(12);
    expect(auditCsv(rows, 'https://x')).toContain('missing-settlement');
    const pdf = await auditReportPdf(rows, { organisation: 'Larkspur', treasury: '0x1', chainName: 'Aevum', explorer: 'https://x', generatedAt: new Date(), ledgerFile: 'ledger.csv' });
    expect(pdf.length).toBeGreaterThan(2000);
  });
});
