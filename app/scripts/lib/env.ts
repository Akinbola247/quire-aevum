// Shared script plumbing: .env, network selection, clients, deployment state file.
import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { createWalletClient, http, type Hex, type PublicClient, type WalletClient, type Chain } from 'viem';
import { privateKeyToAccount, mnemonicToAccount, type PrivateKeyAccount } from 'viem/accounts';
import { bytesToHex } from 'viem';
import { aevum, localChain, makePublicClient } from '../../src/lib/chain/chains';

export const REPO = join(import.meta.dirname, '..', '..', '..');

export function loadEnv(): Record<string, string> {
  const p = join(REPO, '.env');
  const env: Record<string, string> = {};
  if (existsSync(p)) {
    for (const line of readFileSync(p, 'utf8').split('\n')) {
      const m = line.match(/^([A-Z0-9_]+)=(.*)$/);
      if (m) env[m[1]] = m[2].trim();
    }
  }
  return { ...env, ...Object.fromEntries(Object.entries(process.env).filter(([, v]) => v !== undefined)) } as Record<string, string>;
}

export function appendEnv(key: string, value: string) {
  const p = join(REPO, '.env');
  const cur = existsSync(p) ? readFileSync(p, 'utf8') : '';
  if (new RegExp(`^${key}=`, 'm').test(cur)) return;
  writeFileSync(p, `${cur.replace(/\n?$/, '\n')}${key}=${value}\n`, { mode: 0o600 });
}

export interface Net {
  name: 'aevum' | 'local';
  chain: Chain;
  rpc: string;
  explorerApi?: string;
  pub: PublicClient;
  wallet: (pk: Hex) => { client: WalletClient; account: PrivateKeyAccount };
}

export function network(): Net {
  const name = (process.argv.find((a) => a.startsWith('--network='))?.split('=')[1] ?? process.env.NETWORK ?? 'local') as Net['name'];
  const env = loadEnv();
  const chain = name === 'aevum' ? aevum : localChain;
  const rpc = name === 'aevum' ? env.AEVUM_RPC_URL ?? aevum.rpcUrls.default.http[0] : env.LOCAL_RPC_URL ?? 'http://127.0.0.1:8545';
  const pub = makePublicClient(chain.id, rpc);
  return {
    name,
    chain,
    rpc,
    explorerApi: name === 'aevum' ? 'https://explorer-test.qday.info/api' : undefined,
    pub,
    wallet: (pk) => {
      const account = privateKeyToAccount(pk);
      return { account, client: createWalletClient({ account, chain, transport: http(rpc, { retryCount: 5, retryDelay: 700, timeout: 30_000 }) }) };
    },
  };
}

export const deploymentsDir = join(REPO, 'deployments');

export function readState(chainId: number): any {
  const p = join(deploymentsDir, `${chainId}.json`);
  return existsSync(p) ? JSON.parse(readFileSync(p, 'utf8')) : {};
}

export function writeState(chainId: number, state: any) {
  mkdirSync(deploymentsDir, { recursive: true });
  const json = JSON.stringify(state, (_k, v) => (typeof v === 'bigint' ? v.toString() : v), 2);
  writeFileSync(join(deploymentsDir, `${chainId}.json`), json + '\n');
  // public copy for the app (no secrets in it)
  const appCfg = join(REPO, 'app', 'src', 'config');
  mkdirSync(appCfg, { recursive: true });
  writeFileSync(join(appCfg, `${chainId}.json`), json + '\n');
}

export const log = (...a: unknown[]) => console.log('·', ...a);

/** Mnemonic index used for each role (same on every network). */
const ROLE_INDEX: Record<string, number> = { DEPLOYER_PK: 0, AGENT_PK: 3, VENDOR_A_PK: 4, FRAUDSTER_PK: 5 };
for (let i = 0; i < 7; i++) ROLE_INDEX[`VENDOR_EXTRA_${i}_PK`] = 6 + i;

/** Anvil's public development mnemonic: local sandbox only, never secret, never used on Aevum. */
export const LOCAL_DEV_MNEMONIC = 'test test test test test test test test test test test junk';

/**
 * Role key. Aevum: from the gitignored .env. Local: derived from anvil's public mnemonic at the same index,
 * so the local sandbox (and the Docker image) needs no secrets at all.
 */
export function keyOf(net: Net, role: string): Hex {
  if (net.name === 'local') {
    const idx = ROLE_INDEX[role];
    if (idx === undefined) throw new Error(`no local key for ${role}`);
    const acct = mnemonicToAccount(LOCAL_DEV_MNEMONIC, { addressIndex: idx });
    return bytesToHex(acct.getHdKey().privateKey!) as Hex;
  }
  const env = loadEnv();
  if (!env[role]) throw new Error(`${role} missing from .env`);
  return env[role] as Hex;
}
