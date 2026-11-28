// Browser adapters for the shared ingestion code. Heavy libraries load on first use.
import type { IngestEnv } from './index';

let pdfjsP: Promise<any> | undefined;
let ocrWorker: Promise<any> | undefined;

async function pdfjs() {
  pdfjsP ??= Promise.all([import('pdfjs-dist'), import('pdfjs-dist/build/pdf.worker.min.mjs?url')]).then(([m, w]) => {
    m.GlobalWorkerOptions.workerSrc = (w as any).default;
    return m;
  });
  return pdfjsP;
}

let ocrProgress: ((p: number) => void) | undefined;

async function ocr(input: Uint8Array | HTMLCanvasElement, onProgress?: (p: number) => void) {
  ocrProgress = onProgress;
  ocrWorker ??= import('tesseract.js').then((t) =>
    t.createWorker('eng', 1, {
      logger: (m: any) => {
        if (m.status === 'recognizing text') ocrProgress?.(m.progress);
      },
    }),
  );
  const w = await ocrWorker;
  const src = input instanceof Uint8Array ? new Blob([input.slice().buffer]) : input;
  const r = await w.recognize(src);
  return { text: r.data.text as string, confidence: (r.data.confidence as number) / 100 };
}

export async function browserEnv(): Promise<IngestEnv> {
  const [pdf, xlsx, mammoth, postal] = await Promise.all([pdfjs(), import('xlsx'), import('mammoth'), import('postal-mime')]);
  return {
    pdfjs: pdf,
    xlsx,
    mammoth: (mammoth as any).default ?? mammoth,
    PostalMime: (postal as any).default,
    ocr,
    createCanvas: (w, h) => {
      const c = document.createElement('canvas');
      c.width = w;
      c.height = h;
      return c;
    },
    previewUrl: (bytes, mime) => URL.createObjectURL(new Blob([bytes.slice().buffer], { type: mime })),
  };
}
