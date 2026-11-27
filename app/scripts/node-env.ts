// Node adapters for the shared ingestion code (used by the demo runner and tests).
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';
import * as XLSX from 'xlsx';
import mammoth from 'mammoth';
import PostalMime from 'postal-mime';
import { createCanvas } from '@napi-rs/canvas';
import { createWorker, type Worker } from 'tesseract.js';
import type { IngestEnv } from '../src/lib/ingest';

let worker: Promise<Worker> | undefined;

export const nodeEnv: IngestEnv = {
  pdfjs,
  xlsx: XLSX,
  mammoth: Object.assign(Object.create(mammoth), { __node: true, extractRawText: mammoth.extractRawText }),
  PostalMime,
  createCanvas: (w, h) => createCanvas(w, h),
  ocr: async (input) => {
    worker ??= createWorker('eng');
    const w = await worker;
    const img = input instanceof Uint8Array ? Buffer.from(input) : (input as any).toBuffer('image/png');
    const r = await w.recognize(img);
    return { text: r.data.text, confidence: r.data.confidence / 100 };
  },
};

export async function shutdownOcr() {
  if (worker) await (await worker).terminate();
}
