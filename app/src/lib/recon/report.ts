// PDF audit report generated on the device with pdf-lib (no server).
import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFPage } from 'pdf-lib';
import type { ReconRow } from './reconcile';
import { summarise } from './reconcile';
import { formatCents } from '../money';

export interface ReportMeta {
  organisation: string;
  treasury: string;
  chainName: string;
  explorer: string;
  generatedAt: Date;
  ledgerFile: string;
}

const INK = rgb(0.11, 0.1, 0.09);
const MUTED = rgb(0.42, 0.4, 0.36);
const ACCENT = rgb(0.13, 0.3, 0.22);
const RED = rgb(0.5, 0.12, 0.1);

/** pdf-lib's standard fonts are WinAnsi only: keep text printable. */
const safe = (s: string) => s.replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/[–—]/g, '-').replace(/…/g, '...').replace(/[^\x20-\x7e\xa0-\xff]/g, '');

function wrap(text: string, font: PDFFont, size: number, width: number): string[] {
  const words = safe(text).split(/\s+/);
  const lines: string[] = [];
  let cur = '';
  for (const w of words) {
    const next = cur ? `${cur} ${w}` : w;
    if (font.widthOfTextAtSize(next, size) > width && cur) {
      lines.push(cur);
      cur = w;
    } else cur = next;
  }
  if (cur) lines.push(cur);
  return lines;
}

export async function auditReportPdf(rows: ReconRow[], meta: ReportMeta): Promise<Uint8Array> {
  const pdf = await PDFDocument.create();
  pdf.setTitle(`Quire reconciliation report - ${meta.organisation}`);
  pdf.setCreator('Quire');
  const serif = await pdf.embedFont(StandardFonts.TimesRoman);
  const serifBold = await pdf.embedFont(StandardFonts.TimesRomanBold);
  const sans = await pdf.embedFont(StandardFonts.Helvetica);
  const sansBold = await pdf.embedFont(StandardFonts.HelveticaBold);
  const mono = await pdf.embedFont(StandardFonts.Courier);
  let page: PDFPage = pdf.addPage([595, 842]);
  let y = 790;
  const newPage = () => {
    page = pdf.addPage([595, 842]);
    y = 800;
  };
  const text = (s: string, x: number, size: number, font: PDFFont, color = INK) => page.drawText(safe(s), { x, y, size, font, color });

  // masthead
  text('Quire', 48, 26, serifBold, ACCENT);
  y -= 22;
  text('Reconciliation and audit report', 48, 13, serif);
  y -= 26;
  page.drawLine({ start: { x: 48, y }, end: { x: 547, y }, thickness: 1.2, color: INK });
  y -= 18;
  const s = summarise(rows);
  for (const [k, v] of [
    ['Organisation', meta.organisation],
    ['Treasury (TreasuryDiamond)', meta.treasury],
    ['Network', meta.chainName],
    ['Ledger file', meta.ledgerFile],
    ['Generated', meta.generatedAt.toISOString()],
  ]) {
    text(k, 48, 9, sansBold, MUTED);
    text(v, 190, 9, k.startsWith('Treasury') ? mono : sans);
    y -= 14;
  }
  y -= 8;
  text(`${s.matched} matched · ${s.discrepancies} need attention · settled on-chain ${formatCents(s.settledCents)}`, 48, 11, sansBold);
  y -= 24;

  for (const r of rows) {
    const body = wrap(r.explanation, sans, 9, 440);
    const act = wrap(`Action: ${r.action}`, sans, 9, 440);
    const need = 30 + 12 * (body.length + act.length) + (r.settlement ? 12 : 0);
    if (y - need < 60) newPage();
    const col = r.severity === 'error' ? RED : r.severity === 'warn' ? rgb(0.55, 0.38, 0.05) : r.severity === 'ok' ? ACCENT : MUTED;
    page.drawRectangle({ x: 48, y: y - 4, width: 92, height: 14, borderColor: col, borderWidth: 1 });
    page.drawText(r.status.toUpperCase().replace(/-/g, ' '), { x: 52, y, size: 7, font: sansBold, color: col });
    text(r.title, 150, 10, serifBold);
    y -= 16;
    for (const l of body) {
      text(l, 150, 9, sans);
      y -= 12;
    }
    for (const l of act) {
      text(l, 150, 9, sans, MUTED);
      y -= 12;
    }
    if (r.settlement) {
      text(`tx ${r.settlement.txHash}`, 150, 7, mono, MUTED);
      y -= 12;
    }
    y -= 10;
  }
  if (y < 90) newPage();
  y -= 10;
  page.drawLine({ start: { x: 48, y }, end: { x: 547, y }, thickness: 0.5, color: MUTED });
  y -= 14;
  for (const l of wrap(`Every settlement above is a PaymentSettled event emitted by the treasury contract and can be verified at ${meta.explorer}. Invoice numbers are idempotency keys on-chain: the contract refuses to settle the same vendor invoice twice.`, sans, 8, 499)) {
    text(l, 48, 8, sans, MUTED);
    y -= 11;
  }
  return pdf.save();
}

export interface ReceiptData {
  organisation: string;
  treasury: string;
  vendorName: string;
  vendorAgentId: string;
  payee: string;
  reference: string;
  amountUsd: string;
  amountToken: string;
  batchId: string;
  lineIndex: number;
  invoiceHash: string;
  txHash: string;
  explorerTx?: string;
  settledAt?: string;
}

/** One-page payment receipt (remittance advice) for a single PaymentSettled event. */
export async function receiptPdf(r: ReceiptData): Promise<Uint8Array> {
  const pdf = await PDFDocument.create();
  pdf.setTitle(`Remittance advice ${r.reference}`);
  const page = pdf.addPage([595, 420]);
  const serif = await pdf.embedFont(StandardFonts.TimesRomanBold);
  const sans = await pdf.embedFont(StandardFonts.Helvetica);
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  const mono = await pdf.embedFont(StandardFonts.Courier);
  let y = 370;
  page.drawText('Quire', { x: 40, y, size: 22, font: serif, color: ACCENT });
  page.drawText('REMITTANCE ADVICE', { x: 380, y: y + 4, size: 12, font: bold, color: INK });
  y -= 18;
  page.drawLine({ start: { x: 40, y }, end: { x: 555, y }, thickness: 1, color: INK });
  y -= 24;
  const rows: [string, string, PDFFont][] = [
    ['Paid by', r.organisation, sans],
    ['Treasury', r.treasury, mono],
    ['Paid to', `${r.vendorName} (ERC-8004 agent #${r.vendorAgentId})`, sans],
    ['Registered wallet', r.payee, mono],
    ['Reference', r.reference, bold],
    ['Amount', `${r.amountUsd}  (${r.amountToken} tUSD8)`, bold],
    ['Batch / line', `#${r.batchId} / ${r.lineIndex}`, sans],
    ['Invoice key', r.invoiceHash, mono],
    ['Transaction', r.txHash, mono],
    ['Settled', r.settledAt ?? '', sans],
  ];
  for (const [k, v, f] of rows) {
    page.drawText(k, { x: 40, y, size: 9, font: bold, color: MUTED });
    page.drawText(safe(v), { x: 150, y, size: f === mono ? 8 : 10, font: f, color: INK });
    y -= 20;
  }
  y -= 6;
  if (r.explorerTx) page.drawText(safe(`Verify: ${r.explorerTx}`), { x: 40, y, size: 7.5, font: mono, color: MUTED });
  page.drawText('This payment was settled on QDay Aevum testnet by the treasury contract after owner approval.', { x: 40, y: 30, size: 8, font: sans, color: MUTED });
  return pdf.save();
}
