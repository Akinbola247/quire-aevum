// ERC-8004 Identity + Reputation helpers: registration files, the vendor directory, payment history.
import { type PublicClient } from 'viem';
import { identityAbi, reputationAbi } from './abi';
import { getAllLogs, decodeLogs } from './logs';
import type { VendorRecord } from '../types';
import { unitsToCents } from '../money';

export const REGISTRATION_TYPE = 'https://eips.ethereum.org/EIPS/eip-8004#registration-v1';

export interface QuireRegistrationExt {
  role: 'vendor' | 'ap-agent';
  legalName?: string;
  taxId?: string;
  emailDomains?: string[];
  aliases?: string[];
  settlementToken?: string;
}

export interface RegistrationFile {
  type: string;
  name: string;
  description: string;
  image: string;
  services: { name: string; endpoint: string; version?: string }[];
  x402Support: boolean;
  active: boolean;
  registrations: { agentId: number; agentRegistry: string }[];
  supportedTrust: string[];
  quire?: QuireRegistrationExt;
}

export function registrationFile(p: {
  name: string;
  description: string;
  web?: string;
  email?: string;
  agentId?: bigint;
  chainId: number;
  identityRegistry: string;
  quire: QuireRegistrationExt;
}): RegistrationFile {
  return {
    type: REGISTRATION_TYPE,
    name: p.name,
    description: p.description,
    image: '',
    services: [...(p.web ? [{ name: 'web', endpoint: p.web }] : []), ...(p.email ? [{ name: 'email', endpoint: p.email }] : [])],
    x402Support: false,
    active: true,
    registrations: p.agentId !== undefined ? [{ agentId: Number(p.agentId), agentRegistry: `eip155:${p.chainId}:${p.identityRegistry}` }] : [],
    supportedTrust: ['reputation', 'validation'],
    quire: p.quire,
  };
}

/** Fully on-chain agentURI, as the spec recommends: data:application/json;base64,... */
export function toDataUri(file: RegistrationFile): string {
  const json = JSON.stringify(file);
  const b64 = typeof btoa === 'function' ? btoa(unescape(encodeURIComponent(json))) : Buffer.from(json, 'utf8').toString('base64');
  return `data:application/json;base64,${b64}`;
}

export function parseAgentUri(uri: string): RegistrationFile | undefined {
  try {
    if (uri.startsWith('data:application/json;base64,')) {
      const b64 = uri.slice('data:application/json;base64,'.length);
      const json = typeof atob === 'function' ? decodeURIComponent(escape(atob(b64))) : Buffer.from(b64, 'base64').toString('utf8');
      return JSON.parse(json);
    }
    if (uri.startsWith('data:application/json,')) return JSON.parse(decodeURIComponent(uri.slice('data:application/json,'.length)));
    if (uri.trim().startsWith('{')) return JSON.parse(uri);
  } catch {
    /* not parseable */
  }
  return undefined;
}

export interface DirectoryEntry extends VendorRecord {
  role: 'vendor' | 'ap-agent' | 'unknown';
}

/** Reads every agent registered in the Identity Registry and keeps those that describe themselves as vendors. */
export async function loadDirectory(client: PublicClient, identity: `0x${string}`, fromBlock: bigint, explorerApi?: string): Promise<DirectoryEntry[]> {
  const logs = decodeLogs<{ agentId: bigint; owner: `0x${string}` }>(identityAbi, await getAllLogs(client, identity, fromBlock, explorerApi)).filter((l) => l.eventName === 'Registered');
  const ids = [...new Set(logs.map((l) => l.args.agentId))];
  const entries = await Promise.all(
    ids.map(async (agentId) => {
      const [uri, wallet, owner] = await Promise.all([
        client.readContract({ address: identity, abi: identityAbi, functionName: 'tokenURI', args: [agentId] }).catch(() => ''),
        client.readContract({ address: identity, abi: identityAbi, functionName: 'getAgentWallet', args: [agentId] }).catch(() => '0x0000000000000000000000000000000000000000'),
        client.readContract({ address: identity, abi: identityAbi, functionName: 'ownerOf', args: [agentId] }).catch(() => undefined),
      ]);
      const reg = parseAgentUri(uri as string);
      const q = reg?.quire;
      const email = reg?.services.find((s) => s.name === 'email')?.endpoint;
      const domains = q?.emailDomains ?? (email ? [email.split('@')[1]] : []);
      const e: DirectoryEntry = {
        agentId,
        name: reg?.name ?? `Agent #${agentId}`,
        legalName: q?.legalName ?? reg?.name ?? '',
        wallet: wallet as `0x${string}`,
        owner: owner as `0x${string}` | undefined,
        emailDomains: domains,
        taxId: q?.taxId,
        aliases: q?.aliases ?? [],
        description: reg?.description,
        web: reg?.services.find((s) => s.name === 'web')?.endpoint,
        role: q?.role ?? 'unknown',
      };
      return e;
    }),
  );
  return entries.sort((a, b) => Number(a.agentId - b.agentId));
}

/** Vendor payment history written by treasuries into the ERC-8004 Reputation Registry on every settlement. */
export async function vendorHistory(client: PublicClient, reputation: `0x${string}`, agentId: bigint, clients: `0x${string}`[]) {
  if (!clients.length) return undefined;
  try {
    const [count, value, decimals] = (await client.readContract({
      address: reputation,
      abi: reputationAbi,
      functionName: 'getSummary',
      args: [agentId, clients, 'quire.settled', ''],
    })) as [bigint, bigint, number];
    if (count === 0n) return { count: 0, averageCents: 0 };
    const units = decimals === 6 ? value : (value * 10n ** 6n) / 10n ** BigInt(decimals);
    return { count: Number(count), averageCents: unitsToCents(units) };
  } catch {
    return undefined;
  }
}
