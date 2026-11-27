// Turns custom errors, wallet errors and RPC failures into sentences an AP clerk understands.
import { BaseError, ContractFunctionRevertedError, decodeErrorResult, UserRejectedRequestError, type Hex } from 'viem';
import { treasuryAbi, identityAbi } from './abi';
import { formatUnits } from '../money';

const amt = (v: unknown) => `${formatUnits(BigInt(v as any))} tUSD8`;
const line = (v: unknown) => `Line ${Number(v) + 1}`;
const date = (v: unknown) => new Date(Number(v) * 1000).toUTCString().replace(' GMT', ' UTC');
const short = (a: unknown) => {
  const s = String(a);
  return s.length > 12 ? `${s.slice(0, 6)}…${s.slice(-4)}` : s;
};
const INVOICE_STATUS = ['new', 'already staged in another batch', 'already paid', 'blocked by an approver'];
const BATCH_STATUS = ['unknown', 'waiting for approval', 'approved', 'already paid', 'rejected', 'cancelled'];

export const PLAIN: Record<string, (a: readonly unknown[]) => string> = {
  Paused: () => 'The treasury is paused by its guardian. Nothing can be staged or paid until the owner unpauses it.',
  NotGuardianOrOwner: (a) => `Only the treasury owner or guardian can do this (you are ${short(a[0])}).`,
  NotContractOwner: (a) => `Only the treasury owner (${short(a[1])}) can do this; the connected wallet is ${short(a[0])}.`,
  NotEntryPoint: () => 'This call is reserved for the ERC-4337 EntryPoint.',
  Reentrancy: () => 'Blocked a re-entrant call.',
  ZeroAddress: () => 'An address was empty.',
  InvalidConfig: (a) => `The settings are not valid (${a[0]}).`,
  NoActiveMandate: (a) => `The agent key ${short(a[0])} has no mandate on this treasury, so it cannot stage payments.`,
  MandateRevoked: (a) => `The agent's mandate #${a[0]} was revoked. Grant a new mandate to continue.`,
  MandateExpired: (a) => `The agent's mandate #${a[0]} expired on ${date(a[1])}.`,
  MandateNotYetValid: (a) => `The agent's mandate #${a[0]} only starts on ${date(a[1])}.`,
  KeyNotAgentWallet: (a) => `The agent key ${short(a[1])} is no longer the wallet registered for agent #${a[0]} in the ERC-8004 registry (it is ${short(a[2])}), so the key is disarmed.`,
  KeyAlreadyHasMandate: (a) => `Key ${short(a[0])} already has a live mandate (#${a[1]}). Revoke it first.`,
  EmptyBatch: () => 'The batch has no lines.',
  TooManyLines: (a) => `The batch has ${a[0]} lines; the mandate allows at most ${a[1]}.`,
  ZeroAmount: (a) => `${line(a[0])} has a zero amount.`,
  PerTxCapExceeded: (a) => `${line(a[0])} asks for ${amt(a[1])}, above the agent's per-payment cap of ${amt(a[2])}.`,
  DailyCapExceeded: (a) => `This needs ${amt(a[0])}, but only ${amt(a[1])} of the agent's 24-hour allowance is left.`,
  PayeeNotAllowed: (a) => `${line(a[0])}: vendor agent #${a[1]} is not on the agent's payee allowlist. The contract refused it — exactly what stops a manipulated AI from paying a stranger.`,
  PayeeNotRegistered: (a) => `${line(a[0])}: vendor agent #${a[1]} has no wallet registered in ERC-8004.`,
  DuplicateInvoice: (a) => `${line(a[0])}: this invoice is ${INVOICE_STATUS[Number(a[2])] ?? 'known'}. The treasury never pays the same vendor invoice twice.`,
  StageSignatureExpired: (a) => `The agent's signature expired at ${date(a[0])}.`,
  BadStageSignature: (a) => `The staging signature came from ${short(a[0])}, not the agent key ${short(a[1])}.`,
  BatchNotFound: (a) => `Batch #${a[0]} does not exist.`,
  BadBatchStatus: (a) => `Batch #${a[0]} is ${BATCH_STATUS[Number(a[1])] ?? 'in another state'}.`,
  BatchExpired: (a) => `Batch #${a[0]} expired on ${date(a[1])} without being paid. Stage it again.`,
  LinesMismatch: (a) => `The lines submitted for batch #${a[0]} differ from what the agent staged. Reload the batch.`,
  PayeeWalletChanged: (a) =>
    `${line(a[0])}: vendor #${a[1]} changed its registered wallet since staging (${short(a[2])} → ${short(a[3])}). Payment held for re-verification; nothing was sent.`,
  ApprovalRequired: (a) => `Batch #${a[0]} needs the owner's approval.`,
  ApprovalExpired: (a) => `The approval signature expired at ${date(a[0])}. Approve again.`,
  BadApprovalSignature: (a) => `The approval was signed by ${short(a[0])}, who is not the treasury owner.`,
  InsufficientTreasuryBalance: (a) => `The treasury holds ${amt(a[1])} but this batch needs ${amt(a[0])}. Top it up first.`,
  NotBatchParty: () => 'Only the agent that staged this batch, or the owner, can withdraw it.',
  PQRootNotSet: () => 'No post-quantum key tree is registered for this treasury yet.',
  PQSignatureRequired: (a) => `Batches of ${amt(a[1])} or more need a post-quantum co-signature (this one is ${amt(a[0])}).`,
  PQLeafUsed: (a) => `One-time key #${a[1]} was already used. Each post-quantum key signs exactly once; the next unused key will be picked.`,
  PQBadProof: () => 'The post-quantum signature does not verify against the registered key tree (wrong tree or corrupted key file).',
  PQLeafOutOfRange: (a) => `One-time key #${a[0]} is outside the registered tree.`,
  PQActionNotAuthorized: () => 'This admin change needs a post-quantum co-signature first.',
  FunctionNotFound: (a) => `The treasury has no function ${a[0]} (wrong address or an older deployment).`,
  ERC20InsufficientBalance: (a) => `Insufficient tUSD8: ${short(a[0])} has ${amt(a[1])}, needs ${amt(a[2])}.`,
  ERC20InsufficientAllowance: () => 'The token allowance is too low.',
  ERC721NonexistentToken: (a) => `ERC-8004 agent #${a[0]} does not exist.`,
  OwnableUnauthorizedAccount: (a) => `${short(a[0])} is not allowed to do this.`,
};

export interface PlainError {
  title: string;
  message: string;
  code?: string;
  retryable: boolean;
}

export function explainError(err: unknown): PlainError {
  if (err instanceof BaseError) {
    if (err.walk((e) => e instanceof UserRejectedRequestError)) {
      return { title: 'Cancelled', message: 'You declined in your wallet. Nothing was sent.', code: 'rejected', retryable: true };
    }
    const revert = err.walk((e) => e instanceof ContractFunctionRevertedError) as ContractFunctionRevertedError | null;
    if (revert?.data?.errorName) {
      const f = PLAIN[revert.data.errorName];
      return { title: 'The contract refused', message: f ? f(revert.data.args ?? []) : `${revert.data.errorName}`, code: revert.data.errorName, retryable: false };
    }
    const raw = findRevertData(err);
    if (raw) {
      const decoded = decodeRevert(raw);
      if (decoded) return { title: 'The contract refused', message: decoded.message, code: decoded.name, retryable: false };
    }
    const msg = err.shortMessage || err.message;
    if (/insufficient funds/i.test(msg)) return { title: 'No gas', message: 'This wallet has no QDAY to pay for gas. Claim some at faucet.qday.info.', code: 'gas', retryable: true };
    if (/nonce too low|replacement transaction underpriced|already known/i.test(msg)) return { title: 'Transaction conflict', message: 'A transaction with the same nonce is pending. Wait a moment and try again.', code: 'nonce', retryable: true };
    if (/fetch|network|timeout|timed out|ECONNRESET|socket|HTTP request failed|connection/i.test(msg)) return { title: 'Network trouble', message: 'The Aevum RPC did not answer after several retries. Your funds are safe; try again in a moment.', code: 'network', retryable: true };
    if (/chain|switch/i.test(msg) && /wallet/i.test(msg)) return { title: 'Wrong network', message: 'Switch your wallet to QDay Aevum Testnet (chain 44005).', code: 'chain', retryable: true };
    return { title: 'Something went wrong', message: msg, retryable: true };
  }
  const m = err instanceof Error ? err.message : String(err);
  return { title: 'Something went wrong', message: m, retryable: true };
}

function findRevertData(err: BaseError): Hex | undefined {
  let data: Hex | undefined;
  err.walk((e: any) => {
    const d = e?.data?.data ?? e?.data ?? e?.cause?.data;
    if (typeof d === 'string' && d.startsWith('0x') && d.length >= 10) {
      data = d as Hex;
      return true;
    }
    return false;
  });
  return data;
}

export function decodeRevert(data: Hex): { name: string; message: string } | undefined {
  for (const abi of [treasuryAbi, identityAbi]) {
    try {
      const r = decodeErrorResult({ abi: abi as any, data });
      const f = PLAIN[r.errorName];
      return { name: r.errorName, message: f ? f((r.args ?? []) as unknown[]) : r.errorName };
    } catch {
      /* try next */
    }
  }
  return undefined;
}
