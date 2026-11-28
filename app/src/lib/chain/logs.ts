// Event history. The Aevum RPC caps eth_getLogs at 1,000 blocks, so history comes from the Blockscout
// explorer API (Etherscan-compatible, CORS-enabled) and only the newest blocks are read over RPC.
import { decodeEventLog, type Abi, type Log, type PublicClient } from 'viem';

export interface RawLog {
  address: `0x${string}`;
  topics: `0x${string}`[];
  data: `0x${string}`;
  blockNumber: bigint;
  transactionHash: `0x${string}`;
  logIndex: number;
  timestamp?: number;
}

export interface DecodedLog<T = Record<string, unknown>> extends RawLog {
  eventName: string;
  args: T;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function fetchJson(url: string, tries = 4): Promise<any> {
  let last: unknown;
  for (let i = 0; i < tries; i++) {
    try {
      const r = await fetch(url);
      if (r.ok) return await r.json();
      last = new Error(`HTTP ${r.status}`);
    } catch (e) {
      last = e;
    }
    await sleep(600 * (i + 1));
  }
  throw last;
}

/** Explorer API (etherscan-compatible). Pages through results 1,000 at a time. */
async function explorerLogs(apiUrl: string, address: string, fromBlock: bigint): Promise<RawLog[]> {
  const out: RawLog[] = [];
  let from = fromBlock;
  for (let page = 0; page < 50; page++) {
    const j = await fetchJson(`${apiUrl}?module=logs&action=getLogs&fromBlock=${from}&toBlock=latest&address=${address}`);
    const rows: any[] = Array.isArray(j.result) ? j.result : [];
    for (const r of rows) {
      out.push({
        address: r.address,
        topics: (r.topics as (string | null)[]).filter((t): t is string => !!t) as `0x${string}`[],
        data: r.data,
        blockNumber: BigInt(r.blockNumber),
        transactionHash: r.transactionHash,
        logIndex: Number(r.logIndex),
        timestamp: r.timeStamp ? Number(r.timeStamp) : undefined,
      });
    }
    if (rows.length < 1000) break;
    from = BigInt(rows[rows.length - 1].blockNumber);
  }
  return out;
}

async function rpcLogs(client: PublicClient, address: `0x${string}`, fromBlock: bigint, toBlock: bigint, step = 1000n): Promise<RawLog[]> {
  const out: RawLog[] = [];
  for (let start = fromBlock; start <= toBlock; start += step) {
    const end = start + step - 1n > toBlock ? toBlock : start + step - 1n;
    const logs: Log[] = await client.getLogs({ address, fromBlock: start, toBlock: end });
    for (const l of logs) {
      out.push({ address: l.address, topics: l.topics as unknown as `0x${string}`[], data: l.data, blockNumber: l.blockNumber!, transactionHash: l.transactionHash!, logIndex: l.logIndex! });
    }
  }
  return out;
}

export async function getAllLogs(client: PublicClient, address: `0x${string}`, fromBlock: bigint, explorerApi?: string): Promise<RawLog[]> {
  const head = await client.getBlockNumber();
  if (!explorerApi) return rpcLogs(client, address, fromBlock, head, 50_000n);
  let logs: RawLog[] = [];
  try {
    logs = await explorerLogs(explorerApi, address, fromBlock);
  } catch {
    // explorer down: read the last ~2 hours over RPC so recent activity still shows
    return rpcLogs(client, address, head > 7_000n ? head - 7_000n : fromBlock, head);
  }
  // the indexer can lag a few blocks behind the chain head
  const indexedTo = logs.reduce((m, l) => (l.blockNumber > m ? l.blockNumber : m), fromBlock);
  const tailFrom = head > 300n && head - 300n > indexedTo ? head - 300n : indexedTo + 1n;
  const tail = tailFrom <= head ? await rpcLogs(client, address, tailFrom, head).catch(() => []) : [];
  const key = (l: RawLog) => `${l.transactionHash}:${l.logIndex}`;
  const seen = new Set(logs.map(key));
  for (const l of tail) if (!seen.has(key(l))) logs.push(l);
  return logs.sort((a, b) => (a.blockNumber === b.blockNumber ? a.logIndex - b.logIndex : a.blockNumber < b.blockNumber ? -1 : 1));
}

export function decodeLogs<T = any>(abi: Abi | readonly unknown[], logs: RawLog[]): DecodedLog<T>[] {
  const out: DecodedLog<T>[] = [];
  for (const l of logs) {
    try {
      const d = decodeEventLog({ abi: abi as Abi, topics: l.topics as any, data: l.data, strict: false });
      out.push({ ...l, eventName: (d.eventName ?? "") as unknown as string, args: d.args as unknown as T });
    } catch {
      /* not ours */
    }
  }
  return out;
}
