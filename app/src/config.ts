// Runtime configuration: which network, which deployment, which demo treasury.
import { aevum, localChain } from './lib/chain/chains';

const files = import.meta.glob('./config/*.json', { eager: true }) as Record<string, { default: any }>;
export const deployments: Record<number, any> = Object.fromEntries(
  Object.entries(files)
    .map(([k, v]) => [Number(k.match(/(\d+)\.json$/)?.[1]), v.default])
    .filter(([id]) => !Number.isNaN(id)),
);

export type NetworkName = 'aevum' | 'local';

export function defaultNetwork(): NetworkName {
  const saved = typeof localStorage !== 'undefined' ? safeGet('quire.network') : null;
  if (saved === 'aevum' || saved === 'local') return saved;
  const env = import.meta.env.VITE_NETWORK as string | undefined;
  if (env === 'local' || env === 'aevum') return env;
  return deployments[aevum.id]?.treasury ? 'aevum' : deployments[localChain.id] ? 'local' : 'aevum';
}

export const chainFor = (n: NetworkName) => (n === 'aevum' ? aevum : localChain);

export function deploymentFor(n: NetworkName) {
  return deployments[chainFor(n).id];
}

export function rpcFor(n: NetworkName): string {
  if (n === 'local') return (import.meta.env.VITE_LOCAL_RPC as string) || 'http://127.0.0.1:8545';
  return (import.meta.env.VITE_AEVUM_RPC as string) || aevum.rpcUrls.default.http[0];
}

export const explorerApiFor = (n: NetworkName) => (n === 'aevum' ? 'https://explorer-test.qday.info/api' : undefined);
export const bundlerFor = (n: NetworkName) => (n === 'aevum' ? (import.meta.env.VITE_BUNDLER_URL as string) || 'https://bundler.qday.info' : undefined);

/**
 * Anvil's well-known development accounts ("test test ... junk"). Public on purpose, valid only on the local
 * chain, used for the one-click local sandbox. Never used on Aevum.
 */
export const LOCAL_DEV_MNEMONIC = 'test test test test test test test test test test test junk';

export function safeGet(k: string): string | null {
  try {
    return localStorage.getItem(k);
  } catch {
    return null;
  }
}
export function safeSet(k: string, v: string | null) {
  try {
    if (v === null) localStorage.removeItem(k);
    else localStorage.setItem(k, v);
  } catch {
    /* private mode */
  }
}
