import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { createWalletClient, http, keccak256, toHex, type Hash, type LocalAccount, type WalletClient } from 'viem';
import { generatePrivateKey, mnemonicToAccount, privateKeyToAccount } from 'viem/accounts';
import { chainFor, defaultNetwork, deploymentFor, explorerApiFor, rpcFor, safeGet, safeSet, LOCAL_DEV_MNEMONIC, type NetworkName } from '../config';
import { makePublicClient, txLink } from '../lib/chain/chains';
import { treasuryAbi } from '../lib/chain/abi';
import { readTreasury, asLineTuple, type BatchView, type TreasuryState, type Mandate } from '../lib/chain/treasury';
import { loadDirectory, vendorHistory, type DirectoryEntry } from '../lib/chain/registry';
import { writeAndWait, type TxUpdate } from '../lib/chain/tx';
import { explainError, type PlainError } from '../lib/chain/errors';
import { ingestFile } from '../lib/ingest';
import { browserEnv } from '../lib/ingest/browserEnv';
import { extractHeuristic } from '../lib/extract/heuristic';
import { extractWithWebLLM, extractWithEndpoint, type EndpointConfig } from '../lib/extract/model';
import { analyse, invoiceSource, type InboxItem } from '../lib/pipeline';
import type { ExtractedInvoice, IngestedDoc, PayableLine } from '../lib/types';
import { centsToUnits } from '../lib/money';
import { buildTree, sign, verify, hex, fromHex, type WotsTree } from '../lib/pq/wots';
import { useWallet, type WalletState } from './wallet';
import previewDirectory from '../config/preview/directory.json';

export type Engine = 'rules' | 'webllm' | 'endpoint';

export interface InboxEntry {
  id: string;
  fileName: string;
  status: 'queued' | 'reading' | 'extracting' | 'done' | 'error';
  stage?: string;
  progress?: number;
  doc?: IngestedDoc;
  source?: IngestedDoc;
  invoice?: ExtractedInvoice;
  error?: string;
}

export interface Activity {
  id: string;
  label: string;
  stage: TxUpdate['stage'] | 'signed' | 'info';
  hash?: Hash;
  error?: PlainError;
  at: number;
  link?: string;
}

export interface Toast {
  id: number;
  kind: 'ok' | 'bad' | 'info';
  text: string;
  link?: string;
}

export type Role = 'owner' | 'guardian' | 'agent' | 'viewer';

interface AppCtx {
  network: NetworkName;
  setNetwork: (n: NetworkName) => void;
  chainId: number;
  deployment: any;
  pub: ReturnType<typeof makePublicClient>;
  explorer?: string;
  treasuryAddress?: `0x${string}`;
  setTreasuryAddress: (a?: `0x${string}`) => void;
  treasury?: TreasuryState;
  loading: boolean;
  loadError?: string;
  refresh: () => Promise<void>;
  directory: DirectoryEntry[];
  wallet: WalletState;
  role: Role;
  agent?: { account: LocalAccount; source: 'sandbox' | 'browser'; client: WalletClient; gas?: bigint };
  /** Who signs as the agent: a session key held in this browser, or the connected wallet when it IS the mandate key. */
  agentSigner?: { client: WalletClient; account: LocalAccount | `0x${string}`; via: 'browser-key' | 'wallet' };
  createAgentKey: () => LocalAccount;
  activeMandate?: Mandate;
  inbox: InboxEntry[];
  addFiles: (files: { name: string; bytes: Uint8Array; type?: string }[]) => Promise<void>;
  loadSamples: () => Promise<void>;
  clearInbox: () => void;
  lines: PayableLine[];
  setLines: (l: PayableLine[]) => void;
  engine: Engine;
  setEngine: (e: Engine) => void;
  endpoint: EndpointConfig;
  setEndpoint: (c: EndpointConfig) => void;
  reanalyse: () => Promise<void>;
  activity: Activity[];
  track: (label: string) => (u: TxUpdate) => void;
  note: (label: string, stage?: Activity['stage'], hash?: Hash) => void;
  toasts: Toast[];
  toast: (kind: Toast['kind'], text: string, link?: string) => void;
  stageLines: (lines: PayableLine[], opts?: { simulateOnly?: boolean }) => Promise<{ batchId?: bigint; simulated: boolean; hash?: Hash }>;
  approveAndExecute: (b: BatchView, onStep: (s: string) => void) => Promise<Hash>;
  rejectBatch: (b: BatchView, reason: string) => Promise<void>;
  cancelBatch: (b: BatchView) => Promise<void>;
  revokeMandate: (id: bigint, reason: string) => Promise<void>;
  revokeSelf: (reason: string) => Promise<void>;
  setPaused: (p: boolean) => Promise<void>;
  pqTree: () => Promise<WotsTree | undefined>;
  pqNextLeaf: () => number | undefined;
  pqAvailable: boolean;
  ownerWrite: (label: string, functionName: string, args: readonly unknown[], value?: bigint) => Promise<Hash>;
}

const Ctx = createContext<AppCtx>(null!);
export const useApp = () => useContext(Ctx);

const LOCAL_PQ_SEED = keccak256(toHex('quire-local-sandbox-pq-seed (public, local only)'));

export function AppProvider({ children }: { children: ReactNode }) {
  const [network, setNetworkState] = useState<NetworkName>(defaultNetwork());
  const chain = chainFor(network);
  const deployment = deploymentFor(network);
  const rpc = rpcFor(network);
  const pub = useMemo(() => makePublicClient(chain.id, rpc), [chain.id, rpc]);
  const explorer = chain.blockExplorers?.default.url;
  const wallet = useWallet(chain, rpc);

  const savedT = safeGet(`quire.treasury.${chain.id}`) as `0x${string}` | null;
  const [treasuryAddress, setTreasuryAddressState] = useState<`0x${string}` | undefined>(savedT ?? deployment?.treasury?.address);
  const [treasury, setTreasury] = useState<TreasuryState>();
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState<string>();
  const [directory, setDirectory] = useState<DirectoryEntry[]>([]);
  const [inbox, setInbox] = useState<InboxEntry[]>([]);
  const [lines, setLines] = useState<PayableLine[]>([]);
  const [engine, setEngineState] = useState<Engine>((safeGet('quire.engine') as Engine) || 'rules');
  const [endpoint, setEndpointState] = useState<EndpointConfig>(() => {
    try {
      return JSON.parse(safeGet('quire.endpoint') ?? '') as EndpointConfig;
    } catch {
      return { baseUrl: 'http://localhost:11434/v1', model: 'qwen2.5:3b' };
    }
  });
  const [activity, setActivity] = useState<Activity[]>([]);
  const [toasts, setToasts] = useState<Toast[]>([]);
  const [agentNonce, setAgentNonce] = useState(0);
  const treeCache = useRef<{ key: string; tree: WotsTree } | undefined>(undefined);
  const inboxRef = useRef<InboxEntry[]>([]);
  useEffect(() => {
    inboxRef.current = inbox;
  }, [inbox]);

  const setNetwork = (n: NetworkName) => {
    safeSet('quire.network', n);
    setNetworkState(n);
    setTreasury(undefined);
    setDirectory([]);
    const d = deploymentFor(n);
    setTreasuryAddressState((safeGet(`quire.treasury.${chainFor(n).id}`) as `0x${string}`) ?? d?.treasury?.address);
  };
  const setTreasuryAddress = (a?: `0x${string}`) => {
    safeSet(`quire.treasury.${chain.id}`, a ?? null);
    setTreasuryAddressState(a);
  };
  const setEngine = (e: Engine) => {
    safeSet('quire.engine', e);
    setEngineState(e);
  };
  const setEndpoint = (c: EndpointConfig) => {
    safeSet('quire.endpoint', JSON.stringify(c));
    setEndpointState(c);
  };

  const toast = useCallback((kind: Toast['kind'], text: string, link?: string) => {
    const id = Date.now() + Math.random();
    setToasts((t) => [...t, { id, kind, text, link }]);
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), 7000);
  }, []);

  // ------------------------------------------------------------ loading
  const refresh = useCallback(async () => {
    if (!deployment) {
      // No contracts on this network yet: use the bundled preview of the vendor directory so document checks
      // still resolve payees. Marked as a preview in the UI; nothing can be staged or paid.
      setDirectory(previewDirectory.map((v) => ({ ...v, agentId: BigInt(v.agentId), wallet: v.wallet as `0x${string}`, role: 'vendor' as const })));
      return;
    }
    if (!treasuryAddress) return;
    setLoading(true);
    setLoadError(undefined);
    try {
      const fromBlock = BigInt(deployment.contracts?.deployBlock ?? 0);
      const api = explorerApiFor(network);
      const [t, dir] = await Promise.all([
        readTreasury(pub, treasuryAddress, BigInt(deployment.treasury?.createdBlock ?? fromBlock), api),
        loadDirectory(pub, deployment.contracts.identityRegistry, fromBlock, api),
      ]);
      const vendors = dir.filter((d) => d.role !== 'ap-agent');
      const withHistory = await Promise.all(vendors.map(async (v) => ({ ...v, history: await vendorHistory(pub, deployment.contracts.reputationRegistry, v.agentId, [treasuryAddress]) })));
      setTreasury(t);
      setDirectory(withHistory);
    } catch (e) {
      setLoadError(explainError(e).message);
    } finally {
      setLoading(false);
    }
  }, [deployment, treasuryAddress, pub, network]);

  useEffect(() => {
    refresh();
  }, [refresh]);

  // ------------------------------------------------------------ roles & keys
  const role: Role = useMemo(() => {
    const a = wallet.account?.toLowerCase();
    if (!a || !treasury) return 'viewer';
    if (a === treasury.owner.toLowerCase()) return 'owner';
    if (a === treasury.guardian.toLowerCase()) return 'guardian';
    if (treasury.mandates.some((m) => !m.revoked && m.key.toLowerCase() === a)) return 'agent';
    return 'viewer';
  }, [wallet.account, treasury]);

  const agent = useMemo(() => {
    if (!treasuryAddress) return undefined;
    let account: LocalAccount | undefined;
    let source: 'sandbox' | 'browser' = 'browser';
    if (network === 'local' && deployment?.treasury?.address?.toLowerCase() === treasuryAddress.toLowerCase()) {
      account = mnemonicToAccount(LOCAL_DEV_MNEMONIC, { addressIndex: 3 });
      source = 'sandbox';
    } else {
      const pk = safeGet(`quire.agent.${chain.id}.${treasuryAddress.toLowerCase()}`);
      if (pk) account = privateKeyToAccount(pk as `0x${string}`);
    }
    if (!account) return undefined;
    return { account, source, client: createWalletClient({ account, chain, transport: http(rpc) }) };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [treasuryAddress, network, chain, rpc, deployment, agentNonce]);

  const createAgentKey = () => {
    const pk = generatePrivateKey();
    safeSet(`quire.agent.${chain.id}.${treasuryAddress!.toLowerCase()}`, pk);
    setAgentNonce((n) => n + 1);
    return privateKeyToAccount(pk);
  };

  const activeMandate = useMemo(() => {
    if (!treasury) return undefined;
    const live = treasury.mandates.filter((m) => !m.revoked && Number(m.expiry) * 1000 > Date.now());
    return live.find((m) => agent && m.key.toLowerCase() === agent.account.address.toLowerCase()) ?? live[live.length - 1];
  }, [treasury, agent]);

  const agentSigner = useMemo<AppCtx['agentSigner']>(() => {
    if (wallet.client && wallet.account && activeMandate && wallet.account.toLowerCase() === activeMandate.key.toLowerCase()) {
      return { client: wallet.client, account: wallet.account, via: 'wallet' };
    }
    if (agent) return { client: agent.client, account: agent.account, via: 'browser-key' };
    return undefined;
  }, [agent, wallet.client, wallet.account, activeMandate]);

  // ------------------------------------------------------------ activity
  const note = useCallback((label: string, stage: Activity['stage'] = 'info', hash?: Hash) => {
    setActivity((a) => [{ id: `${Date.now()}-${Math.random()}`, label, stage, hash, at: Date.now(), link: hash ? txLink(chain.id, hash) : undefined }, ...a]);
  }, [chain.id]);

  const track = useCallback(
    (label: string) => {
      const id = `${Date.now()}-${Math.random()}`;
      return (u: TxUpdate) => {
        setActivity((a) => {
          const item: Activity = { id, label, stage: u.stage, hash: u.hash, error: u.error, at: Date.now(), link: u.hash ? txLink(chain.id, u.hash) : undefined };
          const i = a.findIndex((x) => x.id === id);
          if (i < 0) return [item, ...a];
          const next = [...a];
          next[i] = { ...next[i], ...item, hash: u.hash ?? next[i].hash, link: item.link ?? next[i].link };
          return next;
        });
      };
    },
    [chain.id],
  );

  // ------------------------------------------------------------ inbox
  const analysisCtx = useCallback(
    () => ({
      directory,
      allowlist: activeMandate ? new Set(activeMandate.payees.map(String)) : undefined,
      perTxCapUnits: activeMandate?.perTxCap,
      invoiceStatus: treasuryAddress
        ? async (h: `0x${string}`) => Number(((await pub.readContract({ address: treasuryAddress, abi: treasuryAbi, functionName: 'invoiceStatus', args: [h] })) as any)[0])
        : undefined,
    }),
    [directory, activeMandate, treasuryAddress, pub],
  );

  // Always analyse with the *latest* directory and mandate, even when a long ingestion started before they loaded.
  const ctxRef = useRef(analysisCtx);
  useEffect(() => {
    ctxRef.current = analysisCtx;
  }, [analysisCtx]);
  const runAnalysis = useCallback(async (entries: InboxEntry[]) => {
    const items: InboxItem[] = entries.filter((e) => e.status === 'done' && e.doc && e.invoice).map((e) => ({ doc: e.doc!, source: e.source!, invoice: e.invoice! }));
    setLines(await analyse(items, ctxRef.current()));
  }, []);

  const extract = useCallback(
    async (source: IngestedDoc, doc: IngestedDoc): Promise<ExtractedInvoice> => {
      const sender = doc.meta.from?.match(/<([^>]+)>/)?.[1];
      try {
        if (engine === 'webllm') return { ...(await extractWithWebLLM(source, { senderEmail: sender })), docId: doc.id };
        if (engine === 'endpoint') return { ...(await extractWithEndpoint(source, endpoint, { senderEmail: sender })), docId: doc.id };
      } catch (e: any) {
        toast('bad', `Model extraction failed for ${doc.fileName} (${e?.message ?? e}). Used the rules engine instead.`);
      }
      return { ...extractHeuristic(source, { senderEmail: sender }), docId: doc.id };
    },
    [engine, endpoint, toast],
  );

  const addFiles = useCallback(
    async (files: { name: string; bytes: Uint8Array; type?: string }[]) => {
      const entries: InboxEntry[] = files.map((f, i) => ({ id: `${Date.now()}-${i}-${f.name}`, fileName: f.name, status: 'queued' }));
      setInbox((x) => [...x, ...entries]);
      const env = await browserEnv();
      const done: InboxEntry[] = [];
      for (let i = 0; i < files.length; i++) {
        const f = files[i];
        const id = entries[i].id;
        const patch = (p: Partial<InboxEntry>) => setInbox((x) => x.map((e) => (e.id === id ? { ...e, ...p } : e)));
        try {
          patch({ status: 'reading', stage: 'Opening' });
          const doc = await ingestFile(f.name, f.bytes, env, (stage, pct) => patch({ stage, progress: pct }), f.type);
          const source = invoiceSource(doc);
          patch({ status: 'extracting', stage: engine === 'rules' ? 'Reading fields' : 'Model proposing fields', doc, source });
          const invoice = await extract(source, doc);
          const entry: InboxEntry = { ...entries[i], status: 'done', doc, source, invoice, stage: undefined };
          patch(entry);
          done.push(entry);
        } catch (e: any) {
          patch({ status: 'error', error: e?.message ?? String(e) });
        }
      }
      await new Promise((r) => setTimeout(r, 0));
      await runAnalysis(inboxRef.current.map((e) => done.find((d) => d.id === e.id) ?? e));
    },
    [engine, extract, runAnalysis],
  );

  const loadSamples = useCallback(async () => {
    const base = import.meta.env.BASE_URL;
    const manifest = await (await fetch(`${base}samples/manifest.json`)).json();
    const files = await Promise.all(
      manifest.inbox.map(async (f: { file: string }) => ({ name: f.file.split('/').pop()!, bytes: new Uint8Array(await (await fetch(`${base}samples/${f.file}`)).arrayBuffer()) })),
    );
    await addFiles(files);
  }, [addFiles]);

  const reanalyse = useCallback(async () => runAnalysis(inbox), [inbox, runAnalysis]);
  useEffect(() => {
    if (inboxRef.current.some((e) => e.status === 'done')) runAnalysis(inboxRef.current);
    // re-run when the directory/mandate arrive
  }, [directory, activeMandate, runAnalysis]);

  // ------------------------------------------------------------ chain actions
  const requireOwnerClient = () => {
    if (!wallet.client || !wallet.account) throw new Error('Connect the owner wallet first.');
    return { client: wallet.client, account: wallet.account };
  };

  const ownerWrite = async (label: string, functionName: string, args: readonly unknown[], value?: bigint) => {
    const { client, account } = requireOwnerClient();
    await wallet.ensureChain();
    const r = await writeAndWait(pub, client, account, chain, { address: treasuryAddress!, abi: treasuryAbi, functionName, args, value }, track(label));
    toast('ok', `${label}: confirmed`, txLink(chain.id, r.transactionHash));
    return r.transactionHash;
  };

  const stageLines = async (sel: PayableLine[], opts: { simulateOnly?: boolean } = {}) => {
    const args = [
      sel.map((l) => ({ payeeAgentId: l.vendor!.agentId, amount: centsToUnits(l.payableCents), invoiceHash: l.invoiceHash!, ref: l.ref })),
      `quire:inbox/${new Date().toISOString().slice(0, 10)}#${sel.length}-invoices`,
    ] as const;
    const key = agentSigner ? (typeof agentSigner.account === 'string' ? agentSigner.account : agentSigner.account.address) : activeMandate?.key;
    if (!key) throw new Error('This treasury has no agent mandate yet.');
    if (!agentSigner || opts.simulateOnly) {
      // Dry run against the live contract as the agent key (eth_call: no signature, no gas)
      const r = await pub.simulateContract({ address: treasuryAddress!, abi: treasuryAbi, functionName: 'stageBatch', args: args as any, account: key });
      note(`Simulated staging of ${sel.length} line(s) as agent ${key.slice(0, 8)}…: accepted as batch #${r.result}`, 'info');
      return { batchId: r.result as bigint, simulated: true };
    }
    if (agentSigner.via === 'wallet') await wallet.ensureChain();
    const r = await writeAndWait(pub, agentSigner.client, agentSigner.account, chain, { address: treasuryAddress!, abi: treasuryAbi, functionName: 'stageBatch', args }, track(`Agent stages ${sel.length} payment(s)`));
    toast('ok', 'Batch staged by the agent key. It now waits for your approval.', txLink(chain.id, r.transactionHash));
    await refresh();
    return { simulated: false, hash: r.transactionHash };
  };

  const pqAvailable = useMemo(() => {
    if (!treasuryAddress) return false;
    if (network === 'local' && deployment?.treasury?.address?.toLowerCase() === treasuryAddress.toLowerCase()) return true;
    return !!safeGet(`quire.pq.${chain.id}.${treasuryAddress.toLowerCase()}`);
  }, [treasuryAddress, network, deployment, chain.id]);

  const pqTree = useCallback(async () => {
    if (!treasuryAddress || !treasury) return undefined;
    let seed: string | undefined;
    let pubSeed = treasury.pq.pubSeed;
    let depth = treasury.pq.depth;
    if (network === 'local' && deployment?.treasury?.address?.toLowerCase() === treasuryAddress.toLowerCase()) seed = LOCAL_PQ_SEED;
    else {
      const raw = safeGet(`quire.pq.${chain.id}.${treasuryAddress.toLowerCase()}`);
      if (raw) {
        const j = JSON.parse(raw);
        seed = j.seed;
        pubSeed = j.pubSeed;
        depth = j.depth;
      }
    }
    if (!seed) return undefined;
    const key = `${seed}:${pubSeed}:${depth}`;
    if (treeCache.current?.key === key) return treeCache.current.tree;
    await new Promise((r) => setTimeout(r, 20));
    const tree = buildTree(fromHex(seed), fromHex(pubSeed), depth);
    treeCache.current = { key, tree };
    return tree;
  }, [treasuryAddress, treasury, network, deployment, chain.id]);

  const pqNextLeaf = useCallback(() => {
    if (!treasury) return undefined;
    const used = new Set(
      treasury.events.filter((e) => e.eventName === 'PQKeyConsumed' && (e.args as any).epoch === treasury.pq.epoch).map((e) => Number((e.args as any).leafIndex)),
    );
    for (let i = 0; i < 2 ** treasury.pq.depth; i++) if (!used.has(i)) return i;
    return undefined;
  }, [treasury]);

  const approveAndExecute = async (b: BatchView, onStep: (s: string) => void) => {
    const { client, account } = requireOwnerClient();
    await wallet.ensureChain();
    const block = await pub.getBlock();
    const deadline = block.timestamp + 3600n;
    onStep('sign');
    const sig = await client.signTypedData({
      account,
      domain: { name: 'Quire Treasury', version: '1', chainId: chain.id, verifyingContract: treasuryAddress! },
      types: { ApproveBatch: [{ name: 'batchId', type: 'uint256' }, { name: 'linesHash', type: 'bytes32' }, { name: 'total', type: 'uint256' }, { name: 'deadline', type: 'uint256' }] },
      primaryType: 'ApproveBatch',
      message: { batchId: b.id, linesHash: b.linesHash, total: b.total, deadline },
    });
    note(`Owner signed the EIP-712 approval for batch #${b.id}`, 'signed');
    let pq: any[] = [];
    if (b.pqRequired) {
      onStep('pq');
      const tree = await pqTree();
      const leaf = pqNextLeaf();
      if (!tree || leaf === undefined) throw new Error('This batch needs a post-quantum co-signature, but this browser does not hold the treasury\'s PQ key file.');
      const digest = (await pub.readContract({ address: treasuryAddress!, abi: treasuryAbi, functionName: 'pqBatchDigest', args: [leaf, b.id] })) as `0x${string}`;
      const s = sign(tree, leaf, digest);
      if (!verify(hex(tree.root), treasury!.pq.pubSeed, digest, s)) throw new Error('Local PQ verification failed: the key file does not match the registered root.');
      note(`Post-quantum co-signature with one-time key #${leaf} (${(67 + tree.depth) * 32} bytes, WOTS w=16)`, 'signed');
      pq = [{ leafIndex: s.leafIndex, chains: s.chains, proof: s.proof }];
    }
    onStep('submit');
    const args = [b.id, asLineTuple(b.lines), deadline, sig, pq] as const;
    // the agent key relays the owner's signature (it holds gas); otherwise the owner submits it
    const relayer = agent ? { client: agent.client, account: agent.account } : { client, account };
    const r = await writeAndWait(pub, relayer.client, relayer.account, chain, { address: treasuryAddress!, abi: treasuryAbi, functionName: 'executeBatch', args }, track(`Execute batch #${b.id}`));
    onStep('done');
    toast('ok', `Batch #${b.id} settled: ${b.lines.length} payment(s).`, txLink(chain.id, r.transactionHash));
    await refresh();
    return r.transactionHash;
  };

  const rejectBatch = async (b: BatchView, reason: string) => {
    await ownerWrite(`Reject batch #${b.id}`, 'rejectBatch', [b.id, asLineTuple(b.lines), reason]);
    await refresh();
  };
  const cancelBatch = async (b: BatchView) => {
    if (!agentSigner) throw new Error('Only the agent key that staged the batch (or the owner) can withdraw it.');
    await writeAndWait(pub, agentSigner.client, agentSigner.account, chain, { address: treasuryAddress!, abi: treasuryAbi, functionName: 'cancelBatch', args: [b.id, asLineTuple(b.lines)] }, track(`Agent withdraws batch #${b.id}`));
    await refresh();
  };
  const revokeMandate = async (id: bigint, reason: string) => {
    await ownerWrite(`Revoke mandate #${id}`, 'revokeMandate', [id, reason]);
    await refresh();
  };
  const revokeSelf = async (reason: string) => {
    if (!agentSigner) throw new Error('Connect the agent account or hold its session key in this browser.');
    await writeAndWait(pub, agentSigner.client, agentSigner.account, chain, { address: treasuryAddress!, abi: treasuryAbi, functionName: 'revokeSelf', args: [reason] }, track('Agent revokes its own key'));
    await refresh();
  };
  const setPaused = async (p: boolean) => {
    await ownerWrite(p ? 'Pause treasury' : 'Unpause treasury', p ? 'pause' : 'unpause', []);
    await refresh();
  };

  const clearInbox = () => {
    setInbox([]);
    setLines([]);
  };

  const value: AppCtx = {
    network,
    setNetwork,
    chainId: chain.id,
    deployment,
    pub,
    explorer,
    treasuryAddress,
    setTreasuryAddress,
    treasury,
    loading,
    loadError,
    refresh,
    directory,
    wallet,
    role,
    agent,
    agentSigner,
    createAgentKey,
    activeMandate,
    inbox,
    addFiles,
    loadSamples,
    clearInbox,
    lines,
    setLines,
    engine,
    setEngine,
    endpoint,
    setEndpoint,
    reanalyse,
    activity,
    track,
    note,
    toasts,
    toast,
    stageLines,
    approveAndExecute,
    rejectBatch,
    cancelBatch,
    revokeMandate,
    revokeSelf,
    setPaused,
    pqTree,
    pqNextLeaf,
    pqAvailable,
    ownerWrite,
  };
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
