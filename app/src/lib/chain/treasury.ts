// Reads a TreasuryDiamond's full state: config, mandates, batches (event-sourced lines), settlements, audit trail.
import type { PublicClient } from 'viem';
import { treasuryAbi } from './abi';
import { decodeLogs, getAllLogs, type DecodedLog } from './logs';
import { refToString } from '../invoiceKey';
import { unitsToCents } from '../money';
import type { Settlement } from '../recon/reconcile';

export interface Line {
  payeeAgentId: bigint;
  payee: `0x${string}`;
  amount: bigint;
  invoiceHash: `0x${string}`;
  ref: `0x${string}`;
}

export interface Mandate {
  id: bigint;
  key: `0x${string}`;
  agentId: bigint;
  perTxCap: bigint;
  dailyCap: bigint;
  spentInWindow: bigint;
  windowStart: bigint;
  validAfter: bigint;
  expiry: bigint;
  revoked: boolean;
  maxLines: number;
  autoApproveLimit: bigint;
  remainingToday: bigint;
  payees: bigint[];
  grantedTx?: `0x${string}`;
  revokedTx?: `0x${string}`;
  revokedReason?: string;
}

export const BATCH_STATUS = ['None', 'Staged', 'Approved', 'Executed', 'Rejected', 'Cancelled'] as const;

export interface BatchView {
  id: bigint;
  mandateId: bigint;
  stagedBy: `0x${string}`;
  total: bigint;
  linesHash: `0x${string}`;
  pqRequired: boolean;
  expiresAt: bigint;
  stagedAt: bigint;
  status: (typeof BATCH_STATUS)[number];
  uri: string;
  lines: Line[];
  txs: { staged?: `0x${string}`; approved?: `0x${string}`; executed?: `0x${string}`; rejected?: `0x${string}`; cancelled?: `0x${string}` };
  approvedViaSignature?: boolean;
  pqCosigned?: boolean;
  rejectReason?: string;
}

export interface TreasuryState {
  address: `0x${string}`;
  owner: `0x${string}`;
  guardian: `0x${string}`;
  paused: boolean;
  token: `0x${string}`;
  identityRegistry: `0x${string}`;
  reputationRegistry: `0x${string}`;
  validationRegistry: `0x${string}`;
  entryPoint: `0x${string}`;
  balance: bigint;
  totalSettled: bigint;
  paymentsSettled: bigint;
  pq: { root: `0x${string}`; pubSeed: `0x${string}`; depth: number; epoch: bigint; threshold: bigint };
  agentIds: bigint[];
  mandates: Mandate[];
  batches: BatchView[];
  settlements: Omit<Settlement, 'vendorName'>[];
  events: DecodedLog[];
  deposit?: bigint;
}

export async function readTreasury(client: PublicClient, address: `0x${string}`, fromBlock: bigint, explorerApi?: string): Promise<TreasuryState> {
  const r = <T>(functionName: string, args: readonly unknown[] = []) => client.readContract({ address, abi: treasuryAbi, functionName: functionName as any, args: args as any }) as Promise<T>;
  const [owner, config, totals, pq, agentIds, logs] = await Promise.all([
    r<`0x${string}`>('owner'),
    r<any>('config'),
    r<any>('totals'),
    r<readonly [`0x${string}`, `0x${string}`, number, bigint, bigint]>('pqConfig'),
    r<readonly bigint[]>('treasuryAgents'),
    getAllLogs(client, address, fromBlock, explorerApi),
  ]);
  const events = decodeLogs(treasuryAbi, logs);
  const deposit = await r<bigint>('getDeposit').catch(() => undefined);

  // mandates
  const grantEvents = events.filter((e) => e.eventName === 'MandateGranted');
  const mandates: Mandate[] = await Promise.all(
    grantEvents.map(async (g) => {
      const id = (g.args as any).mandateId as bigint;
      const [m, remaining, payees] = await Promise.all([r<any>('getMandate', [id]), r<bigint>('remainingToday', [id]), r<readonly bigint[]>('payeesOf', [id])]);
      const live = await Promise.all(payees.map((p) => r<boolean>('isPayeeAllowed', [id, p])));
      const rev = events.find((e) => e.eventName === 'MandateRevokedEvt' && (e.args as any).mandateId === id);
      return {
        id,
        key: m.key,
        agentId: m.agentId,
        perTxCap: m.perTxCap,
        dailyCap: m.dailyCap,
        spentInWindow: m.spentInWindow,
        windowStart: m.windowStart,
        validAfter: m.validAfter,
        expiry: m.expiry,
        revoked: m.revoked,
        maxLines: Number(m.maxLines),
        autoApproveLimit: m.autoApproveLimit,
        remainingToday: remaining,
        payees: payees.filter((_, i) => live[i]),
        grantedTx: g.transactionHash,
        revokedTx: rev?.transactionHash,
        revokedReason: rev ? ((rev.args as any).reason as string) : undefined,
      };
    }),
  );

  // batches
  const staged = events.filter((e) => e.eventName === 'BatchStaged');
  const batches: BatchView[] = await Promise.all(
    staged.map(async (s) => {
      const a = s.args as any;
      const b = await r<any>('getBatch', [a.batchId]);
      const find = (name: string) => events.find((e) => e.eventName === name && (e.args as any).batchId === a.batchId);
      const appr = find('BatchApproved');
      const exec = find('BatchExecuted');
      const rej = find('BatchRejected');
      return {
        id: a.batchId,
        mandateId: a.mandateId,
        stagedBy: a.stagedBy,
        total: a.total,
        linesHash: a.linesHash,
        pqRequired: a.pqRequired,
        expiresAt: BigInt(a.expiresAt),
        stagedAt: BigInt(b.stagedAt),
        status: BATCH_STATUS[Number(b.status)],
        uri: a.uri,
        lines: (a.lines as any[]).map((l) => ({ payeeAgentId: l.payeeAgentId, payee: l.payee, amount: l.amount, invoiceHash: l.invoiceHash, ref: l.ref })),
        txs: {
          staged: s.transactionHash,
          approved: appr?.transactionHash,
          executed: exec?.transactionHash,
          rejected: rej?.transactionHash,
          cancelled: find('BatchCancelled')?.transactionHash,
        },
        approvedViaSignature: appr ? ((appr.args as any).viaSignature as boolean) : undefined,
        pqCosigned: exec ? ((exec.args as any).pqCosigned as boolean) : undefined,
        rejectReason: rej ? ((rej.args as any).reason as string) : undefined,
      } satisfies BatchView;
    }),
  );

  const settlements = events
    .filter((e) => e.eventName === 'PaymentSettled')
    .map((e) => {
      const a = e.args as any;
      return {
        batchId: a.batchId as bigint,
        invoiceHash: a.invoiceHash as `0x${string}`,
        payeeAgentId: a.payeeAgentId as bigint,
        payee: a.payee as `0x${string}`,
        amountUnits: a.amount as bigint,
        amountCents: unitsToCents(a.amount as bigint),
        ref: refToString(a.ref),
        txHash: e.transactionHash,
        blockNumber: e.blockNumber,
        timestamp: e.timestamp,
        lineIndex: Number(a.lineIndex),
      };
    });

  return {
    address,
    owner,
    guardian: config.guardian,
    paused: config.paused,
    token: config.token,
    identityRegistry: config.identityRegistry,
    reputationRegistry: config.reputationRegistry,
    validationRegistry: config.validationRegistry,
    entryPoint: config.entryPoint,
    balance: totals.balance,
    totalSettled: totals.totalSettled,
    paymentsSettled: totals.paymentsSettled,
    pq: { root: pq[0], pubSeed: pq[1], depth: Number(pq[2]), epoch: pq[3], threshold: pq[4] },
    agentIds: [...agentIds],
    mandates,
    batches: batches.sort((x, y) => Number(y.id - x.id)),
    settlements,
    events,
    deposit,
  };
}

/** The lines as the contract expects them back in executeBatch / rejectBatch / cancelBatch. */
export const asLineTuple = (lines: Line[]) => lines.map((l) => ({ payeeAgentId: l.payeeAgentId, payee: l.payee, amount: l.amount, invoiceHash: l.invoiceHash, ref: l.ref }));
