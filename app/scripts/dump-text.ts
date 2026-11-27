import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ingestFile } from '../src/lib/ingest';
import { nodeEnv, shutdownOcr } from './node-env';
const dir = join(import.meta.dirname, '..', '..', 'samples', 'inbox');
for (const f of readdirSync(dir).sort()) {
  if (process.argv[2] && !f.includes(process.argv[2])) continue;
  const d = await ingestFile(f, new Uint8Array(readFileSync(join(dir, f))), nodeEnv);
  const show = (x: typeof d, pre = '') => {
    console.log(`\n${pre}===== ${x.fileName} [${x.kind}] conf=${x.meta.ocrConfidence ?? '-'}\n${x.text}`);
    if (x.hidden.length) console.log(`${pre}HIDDEN:`, JSON.stringify(x.hidden));
    x.attachments?.forEach((a) => show(a, '  '));
  };
  show(d);
}
await shutdownOcr();
