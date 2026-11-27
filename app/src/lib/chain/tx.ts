// Transaction lifecycle with simulation first, retries on transport errors, and confirmation tracking.
import type { Abi, Account, Chain, Hash, PublicClient, TransactionReceipt, WalletClient } from 'viem';
import { explainError, type PlainError } from './errors';

export type TxStage = 'simulating' | 'signing' | 'submitted' | 'confirmed' | 'failed';

export interface TxUpdate {
  stage: TxStage;
  hash?: Hash;
  receipt?: TransactionReceipt;
  error?: PlainError;
  attempt?: number;
}

export interface WriteArgs {
  address: `0x${string}`;
  abi: Abi | readonly unknown[];
  functionName: string;
  args?: readonly unknown[];
  value?: bigint;
  gas?: bigint;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

const isTransport = (e: unknown) => /fetch|network|timeout|timed out|ECONNRESET|socket|HTTP request failed|connection|502|503|504/i.test(String((e as any)?.shortMessage ?? (e as any)?.message ?? e));

/**
 * 1. simulate (decodes custom errors before anything is signed, no gas wasted)
 * 2. send, retrying only on transport errors *before* a hash exists (never double-sends)
 * 3. wait for the receipt with patient polling; a reverted receipt is surfaced as `failed`.
 */
export async function writeAndWait(
  publicClient: PublicClient,
  walletClient: WalletClient,
  account: Account | `0x${string}`,
  chain: Chain,
  w: WriteArgs,
  onUpdate: (u: TxUpdate) => void = () => {},
  opts: { skipSimulation?: boolean; confirmations?: number } = {},
): Promise<TransactionReceipt> {
  try {
    if (!opts.skipSimulation) {
      onUpdate({ stage: 'simulating' });
      await publicClient.simulateContract({ ...w, abi: w.abi as Abi, account, chain } as any);
    }
    let hash: Hash | undefined;
    for (let attempt = 1; attempt <= 3 && !hash; attempt++) {
      onUpdate({ stage: 'signing', attempt });
      try {
        hash = await walletClient.writeContract({ ...w, abi: w.abi as Abi, account, chain } as any);
      } catch (e) {
        if (attempt < 3 && isTransport(e)) {
          await sleep(1000 * attempt);
          continue;
        }
        throw e;
      }
    }
    onUpdate({ stage: 'submitted', hash });
    const receipt = await waitForReceipt(publicClient, hash!, opts.confirmations ?? 1);
    if (receipt.status !== 'success') {
      const error = { title: 'Reverted on-chain', message: 'The transaction was mined but reverted. Nothing was transferred.', retryable: false };
      onUpdate({ stage: 'failed', hash, receipt, error });
      throw Object.assign(new Error(error.message), { plain: error, receipt });
    }
    onUpdate({ stage: 'confirmed', hash, receipt });
    return receipt;
  } catch (e: any) {
    if (e?.plain) throw e;
    const error = explainError(e);
    onUpdate({ stage: 'failed', error });
    throw Object.assign(e instanceof Error ? e : new Error(String(e)), { plain: error });
  }
}

export async function waitForReceipt(client: PublicClient, hash: Hash, confirmations = 1, timeoutMs = 180_000): Promise<TransactionReceipt> {
  const started = Date.now();
  let lastErr: unknown;
  while (Date.now() - started < timeoutMs) {
    try {
      return await client.waitForTransactionReceipt({ hash, confirmations, pollingInterval: 1_500, timeout: 60_000, retryCount: 6 });
    } catch (e) {
      lastErr = e;
      await sleep(1_500);
    }
  }
  throw lastErr ?? new Error(`No receipt for ${hash} after ${timeoutMs / 1000}s`);
}
