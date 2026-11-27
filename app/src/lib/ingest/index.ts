// Multi-format ingestion. Everything runs locally (browser or Node): documents never leave the device.
import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex } from '@noble/hashes/utils.js';
import type { DocKind, HiddenFragment, IngestedDoc } from '../types';
import { stripInvisibleChars, htmlVisibleAndHidden } from './invisible';

/** Environment adapters: the browser and Node provide their own pdf.js build and OCR engine. */
export interface IngestEnv {
  /** pdf.js module (pdfjs-dist or its legacy build in Node). */
  pdfjs: any;
  /** OCR an encoded image (png/jpg bytes) or a rendered canvas. */
  ocr: (input: Uint8Array | any, onProgress?: (p: number) => void) => Promise<{ text: string; confidence: number }>;
  /** Create a canvas for rendering scanned PDF pages. */
  createCanvas?: (w: number, h: number) => any;
  /** Optional preview URL factory (browser: object URLs). */
  previewUrl?: (bytes: Uint8Array, mime: string) => string | undefined;
  xlsx: any;
  mammoth: any;
  PostalMime: any;
}

export type Progress = (stage: string, pct?: number) => void;

let idCounter = 0;
const newId = (name: string) => `${Date.now().toString(36)}-${(idCounter++).toString(36)}-${name.replace(/[^a-z0-9]/gi, '').slice(0, 12)}`;

export function kindOf(fileName: string, mime = ''): DocKind {
  const ext = fileName.toLowerCase().split('.').pop() ?? '';
  if (ext === 'pdf' || mime === 'application/pdf') return 'pdf';
  if (['png', 'jpg', 'jpeg', 'webp', 'gif', 'bmp', 'tif', 'tiff', 'heic'].includes(ext) || mime.startsWith('image/')) return 'image';
  if (ext === 'eml' || mime === 'message/rfc822') return 'email';
  if (['xlsx', 'xls', 'ods'].includes(ext)) return 'xlsx';
  if (ext === 'csv' || mime === 'text/csv') return 'csv';
  if (ext === 'docx') return 'docx';
  return 'text';
}

export async function ingestFile(fileName: string, bytes: Uint8Array, env: IngestEnv, onProgress: Progress = () => {}, mime = ''): Promise<IngestedDoc> {
  const kind = kindOf(fileName, mime);
  const base = { id: newId(fileName), fileName, kind, sha256: bytesToHex(sha256(bytes)) };
  let text = '';
  let hidden: HiddenFragment[] = [];
  const meta: IngestedDoc['meta'] = {};
  let attachments: IngestedDoc[] | undefined;
  let previewUrl: string | undefined;

  switch (kind) {
    case 'pdf': {
      onProgress('Reading PDF');
      const r = await readPdf(bytes, env, onProgress);
      text = r.text;
      hidden = r.hidden;
      meta.pages = r.pages;
      if (r.ocrConfidence !== undefined) meta.ocrConfidence = r.ocrConfidence;
      break;
    }
    case 'image': {
      onProgress('Running OCR', 0);
      const r = await env.ocr(bytes, (p) => onProgress('Running OCR', p));
      text = r.text;
      meta.ocrConfidence = r.confidence;
      previewUrl = env.previewUrl?.(bytes, mime || (fileName.toLowerCase().endsWith('png') ? 'image/png' : 'image/jpeg'));
      break;
    }
    case 'email': {
      onProgress('Parsing e-mail');
      const parser = new env.PostalMime();
      const mail = await parser.parse(bytes);
      meta.from = mail.from ? `${mail.from.name ?? ''} <${mail.from.address ?? ''}>`.trim() : undefined;
      meta.subject = mail.subject;
      meta.date = mail.date;
      let body = mail.text ?? '';
      if (mail.html) {
        const h = htmlVisibleAndHidden(mail.html);
        hidden.push(...h.hidden);
        if (!body) body = h.visible;
      }
      text = `From: ${meta.from ?? ''}\nSubject: ${meta.subject ?? ''}\nDate: ${meta.date ?? ''}\n\n${body}`;
      attachments = [];
      for (const att of mail.attachments ?? []) {
        const content = att.content instanceof ArrayBuffer ? new Uint8Array(att.content) : new Uint8Array(att.content);
        onProgress(`Reading attachment ${att.filename}`);
        attachments.push(await ingestFile(att.filename ?? 'attachment', content, env, onProgress, att.mimeType));
      }
      break;
    }
    case 'xlsx': {
      onProgress('Reading spreadsheet');
      const wb = env.xlsx.read(bytes, { type: 'array' });
      const parts: string[] = [];
      for (const name of wb.SheetNames) {
        const rows: any[][] = env.xlsx.utils.sheet_to_json(wb.Sheets[name], { header: 1, blankrows: false, raw: false });
        parts.push(rows.map((r) => r.filter((c) => c !== undefined && c !== null && String(c).trim() !== '').join('  ')).join('\n'));
        meta.sheet = meta.sheet ?? name;
      }
      text = parts.join('\n\n');
      break;
    }
    case 'csv': {
      onProgress('Reading CSV');
      text = csvToText(new TextDecoder().decode(bytes));
      break;
    }
    case 'docx': {
      onProgress('Reading Word document');
      const ab = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
      const r = await env.mammoth.extractRawText(env.mammoth.__node ? { buffer: Buffer.from(bytes) } : { arrayBuffer: ab });
      text = r.value;
      break;
    }
    default:
      text = new TextDecoder().decode(bytes);
  }

  const inv = stripInvisibleChars(text);
  hidden.push(...inv.hidden);
  return { ...base, text: tidy(inv.clean), hidden, meta, attachments, previewUrl };
}

function tidy(s: string) {
  return s.replace(/\r/g, '').replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
}

/** Turns a tabular CSV invoice export into labelled lines the extractor understands, keeping the raw rows too. */
export function csvToText(csv: string): string {
  const rows = parseCsv(csv);
  if (rows.length < 2) return csv;
  const header = rows[0].map((h) => h.trim());
  const first = rows[1];
  const labelled = header
    .map((h, i) => (first[i] ? `${h.replace(/_/g, ' ')}: ${first[i]}` : ''))
    .filter(Boolean)
    .join('\n');
  const table = rows.map((r) => r.join('  ')).join('\n');
  return `${labelled}\n\n${table}`;
}

export function parseCsv(csv: string): string[][] {
  const out: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let q = false;
  for (let i = 0; i < csv.length; i++) {
    const c = csv[i];
    if (q) {
      if (c === '"' && csv[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (c === '"') q = false;
      else cell += c;
    } else if (c === '"') q = true;
    else if (c === ',') {
      row.push(cell);
      cell = '';
    } else if (c === '\n' || c === '\r') {
      if (c === '\r' && csv[i + 1] === '\n') i++;
      row.push(cell);
      if (row.some((x) => x !== '')) out.push(row);
      row = [];
      cell = '';
    } else cell += c;
  }
  if (cell !== '' || row.length) {
    row.push(cell);
    if (row.some((x) => x !== '')) out.push(row);
  }
  return out;
}

// ------------------------------------------------------------------ PDF

interface PdfResult {
  text: string;
  hidden: HiddenFragment[];
  pages: number;
  ocrConfidence?: number;
}

async function readPdf(bytes: Uint8Array, env: IngestEnv, onProgress: Progress): Promise<PdfResult> {
  const pdfjs = env.pdfjs;
  const doc = await pdfjs.getDocument({ data: bytes.slice(), isEvalSupported: false, useSystemFonts: true, disableFontFace: true }).promise;
  const pageTexts: string[] = [];
  const hidden: HiddenFragment[] = [];
  let ocrConf: number | undefined;
  for (let p = 1; p <= doc.numPages; p++) {
    const page = await doc.getPage(p);
    const content = await page.getTextContent();
    const hiddenRuns = await findHiddenRuns(page, pdfjs);
    const hiddenSet = new Set(hiddenRuns.map((h) => h.text.replace(/\s+/g, ' ').trim()));
    for (const h of hiddenRuns) hidden.push(h);
    // Rebuild reading-order lines from positioned text items, excluding runs a human cannot see.
    const items = (content.items as any[])
      .filter((it) => typeof it.str === 'string' && it.str.trim() !== '')
      .filter((it) => !hiddenSet.has(it.str.replace(/\s+/g, ' ').trim()))
      .map((it) => ({ s: it.str as string, x: it.transform[4] as number, y: it.transform[5] as number, h: Math.abs(it.transform[3] as number) }));
    items.sort((a, b) => b.y - a.y || a.x - b.x);
    const lines: { y: number; parts: typeof items }[] = [];
    for (const it of items) {
      const line = lines.find((l) => Math.abs(l.y - it.y) < Math.max(2, it.h * 0.4));
      if (line) line.parts.push(it);
      else lines.push({ y: it.y, parts: [it] });
    }
    const text = lines
      .map((l) =>
        l.parts
          .sort((a, b) => a.x - b.x)
          .map((p) => p.s)
          .join('  '),
      )
      .join('\n');
    if (text.replace(/\s/g, '').length < 20 && env.createCanvas) {
      // Scanned page: render and OCR.
      onProgress(`OCR page ${p}`, 0);
      const viewport = page.getViewport({ scale: 2 });
      const canvas = env.createCanvas(Math.ceil(viewport.width), Math.ceil(viewport.height));
      const ctx = canvas.getContext('2d');
      await page.render({ canvasContext: ctx, viewport, canvas }).promise;
      const r = await env.ocr(canvas, (pct) => onProgress(`OCR page ${p}`, pct));
      pageTexts.push(r.text);
      ocrConf = ocrConf === undefined ? r.confidence : Math.min(ocrConf, r.confidence);
    } else {
      pageTexts.push(text);
    }
  }
  return { text: pageTexts.join('\n\n'), hidden, pages: doc.numPages, ocrConfidence: ocrConf };
}

/**
 * Walks the PDF operator list to find text a human cannot see: white text on a light background, text at a
 * near-zero size, or text in invisible render mode. White text over a dark painted area (e.g. a header band)
 * is visible and is not reported.
 */
async function findHiddenRuns(page: any, pdfjs: any): Promise<HiddenFragment[]> {
  const OPS = pdfjs.OPS;
  const ops = await page.getOperatorList();
  const out: HiddenFragment[] = [];
  type M = [number, number, number, number, number, number];
  const mul = (a: M, b: M): M => [
    a[0] * b[0] + a[1] * b[2], a[0] * b[1] + a[1] * b[3],
    a[2] * b[0] + a[3] * b[2], a[2] * b[1] + a[3] * b[3],
    a[4] * b[0] + a[5] * b[2] + b[4], a[4] * b[1] + a[5] * b[3] + b[5],
  ];
  const apply = (m: M, x: number, y: number) => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
  let ctm: M = [1, 0, 0, 1, 0, 0];
  let fill: number[] = [0, 0, 0];
  let fontSize = 12;
  let renderMode = 0;
  let tm: M = [1, 0, 0, 1, 0, 0];
  const stack: { ctm: M; fill: number[]; fontSize: number; renderMode: number }[] = [];
  const darkRects: { x0: number; y0: number; x1: number; y1: number }[] = [];
  const parseColor = (args: any[]): number[] => {
    if (typeof args[0] === 'string' && args[0].startsWith('#')) {
      const h = args[0].slice(1);
      return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
    }
    const a = Array.from(args as number[]).map(Number);
    if (a.length === 1) return [a[0] * 255, a[0] * 255, a[0] * 255];
    return a.slice(0, 3).map((v) => (v <= 1 ? v * 255 : v));
  };
  const flat = (a: any[]): number[] => Array.from((Array.isArray(a[0]) || ArrayBuffer.isView(a[0]) ? a[0] : a) as number[]).map(Number);
  const isLight = (c: number[]) => c[0] > 235 && c[1] > 235 && c[2] > 235;
  const fillOps = new Set([OPS.fill, OPS.eoFill, OPS.fillStroke, OPS.eoFillStroke, OPS.closeFillStroke, OPS.closeEOFillStroke].filter((x) => x !== undefined));
  for (let i = 0; i < ops.fnArray.length; i++) {
    const fn = ops.fnArray[i];
    const args = ops.argsArray[i];
    if (fn === OPS.save) stack.push({ ctm, fill, fontSize, renderMode });
    else if (fn === OPS.restore) {
      const st = stack.pop();
      if (st) ({ ctm, fill, fontSize, renderMode } = st);
    } else if (fn === OPS.transform) ctm = mul(flat(args) as M, ctm);
    else if (fn === OPS.setFillRGBColor || fn === OPS.setFillGray || fn === OPS.setFillColor) fill = parseColor(args);
    else if (fn === OPS.setFont) fontSize = Math.abs(Number(args[1]) || fontSize);
    else if (fn === OPS.setTextMatrix) tm = flat(args) as M;
    else if (fn === OPS.beginText) tm = [1, 0, 0, 1, 0, 0];
    else if (fn === OPS.setTextRenderingMode) renderMode = Number(args[0]);
    else if (fn === OPS.constructPath) {
      const paintOp = args?.[0];
      const mm = args?.[args.length - 1];
      if (fillOps.has(paintOp) && !isLight(fill) && mm && mm.length === 4) {
        const [ax, ay] = apply(ctm, mm[0], mm[1]);
        const [bx, by] = apply(ctm, mm[2], mm[3]);
        const r = { x0: Math.min(ax, bx), y0: Math.min(ay, by), x1: Math.max(ax, bx), y1: Math.max(ay, by) };
        if ((r.x1 - r.x0) * (r.y1 - r.y0) > 200) darkRects.push(r);
      }
    } else if (fn === OPS.showText || fn === OPS.showSpacedText) {
      const glyphs = args[0] as any[];
      const s = (glyphs ?? [])
        .map((g: any) => (g && typeof g === 'object' ? (g.unicode ?? '') : typeof g === 'number' && g < -200 ? ' ' : ''))
        .join('');
      if (!s.trim()) continue;
      const scale = Math.hypot(tm[0], tm[1]) * Math.hypot(ctm[0], ctm[1]);
      const [x, y] = apply(ctm, tm[4], tm[5]);
      const onDark = darkRects.some((r) => x >= r.x0 - 1 && x <= r.x1 + 1 && y >= r.y0 - 1 && y <= r.y1 + 1);
      if (renderMode === 3) out.push({ text: s, reason: 'invisible-render' });
      else if (fontSize * scale < 2.5) out.push({ text: s, reason: 'tiny-text' });
      else if (isLight(fill) && !onDark) out.push({ text: s, reason: 'white-text' });
    }
  }
  return out;
}
