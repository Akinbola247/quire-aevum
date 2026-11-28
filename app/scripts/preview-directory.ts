// Writes src/config/preview/directory.json: the vendor directory the seeder registers on Aevum, used by the app
// (clearly labelled) only while no on-chain deployment exists for the selected network. Public addresses only.
import { writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { privateKeyToAccount } from 'viem/accounts';
import { VENDORS, IMPOSTOR } from './corpus';
import { loadEnv } from './lib/env';
const env = loadEnv();
const out = [...VENDORS, IMPOSTOR].map((v, i) => ({
  agentId: String(i),
  name: v.name,
  legalName: v.legalName,
  wallet: privateKeyToAccount(env[v.walletEnv] as `0x${string}`).address,
  emailDomains: [v.domain],
  taxId: v.taxId,
  aliases: v.aliases,
  description: v.description,
  role: 'vendor',
}));
const dir = join(import.meta.dirname, '..', 'src', 'config', 'preview');
mkdirSync(dir, { recursive: true });
writeFileSync(join(dir, 'directory.json'), JSON.stringify(out, null, 2) + '\n');
console.log(`wrote ${out.length} preview vendors`);
