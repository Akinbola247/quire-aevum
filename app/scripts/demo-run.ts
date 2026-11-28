// Scripted end-to-end run of the whole product against a deployed + seeded network, recording every tx hash.
//   npx tsx scripts/demo-run.ts --network=aevum|local
// Steps: read inbox (all 11 sample files) -> checks -> forced-fraud attempt (reverts on-chain) -> agent stages the
// clean batch (ERC-4337 via the QDay bundler when available, else direct) -> owner EIP-712 approval + WOTS co-sign ->
// execute -> PQ-authorised temporary mandate -> guardian revokes it -> revoked key's attempt reverts ->
// reconciliation against the ERP export with Xero/QuickBooks/PDF exports written to demo/.
import { readdirSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { encodeFunctionData, keccak256, parseEther, parseEventLogs, toHex, type Hex } from 'viem';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import { network, keyOf, loadEnv, readState, writeState, REPO, log } from './lib/env';
import { nodeEnv, shutdownOcr } from './node-env';
import { ingestFile } from '../src/lib/ingest';
import { extractHeuristic } from '../src/lib/extract/heuristic';
import { analyse, invoiceSource, type InboxItem } from '../src/lib/pipeline';
import { loadDirectory, vendorHistory, registrationFile, toDataUri } from '../src/lib/chain/registry';
import { readTreasury, asLineTuple } from '../src/lib/chain/treasury';
import { treasuryAbi, identityAbi } from '../src/lib/chain/abi';
import { waitForReceipt } from '../src/lib/chain/tx';
import { explainError } from '../src/lib/chain/errors';
import { centsToUnits, formatCents } from '../src/lib/money';
import { invoiceHash, paymentRef } from '../src/lib/invoiceKey';
import { buildTree, sign, fromHex } from '../src/lib/pq/wots';
import { parseLedgerCsv, reconcile, summarise } from '../src/lib/recon/reconcile';
import { xeroBankStatement, quickbooksBankCsv, auditCsv } from '../src/lib/recon/exports';
import { auditReportPdf } from '../src/lib/recon/report';

const net = network();
const env = loadEnv();
const pub = net.pub;
const chainId = net.chain.id;
const state = readState(chainId);
const T = state.treasury.address as `0x${string}`;
const C = state.contracts;
const owner = net.wallet(keyOf(net, 'DEPLOYER_PK'));
const agent = net.wallet(keyOf(net, 'AGENT_PK'));
const guardian = net.wallet(keyOf(net, 'VENDOR_EXTRA_6_PK'));
const demo: Record<string, any> = { ranAt: new Date().toISOString(), network: net.name, txs: {} };
const outDir = join(REPO, 'demo', net.name);
mkdirSync(outDir, { recursive: true });

const rec = (k: string, h: string) => {
  demo.txs[k] = h;
  log(k, h);
};

async function send(w: ReturnType<typeof net.wallet>, fn: string, args: readonly unknown[], opts: { value?: bigint; expectRevert?: boolean; gas?: bigint } = {}) {
  if (!opts.expectRevert) await pub.simulateContract({ address: T, abi: treasuryAbi, functionName: fn as any, args: args as any, account: w.account, value: opts.value });
  const hash = await w.client.writeContract({ address: T, abi: treasuryAbi, functionName: fn as any, args: args as any, account: w.account, chain: net.chain, value: opts.value, gas: opts.gas ?? (opts.expectRevert ? 500_000n : undefined) } as any);
  const r = await waitForReceipt(pub, hash);
  if (opts.expectRevert ? r.status === 'success' : r.status !== 'success') throw new Error(`${fn}: unexpected status ${r.status} (${hash})`);
  return r;
}

async function reason(fn: string, args: readonly unknown[], account: `0x${string}`) {
  try {
    await pub.simulateContract({ address: T, abi: treasuryAbi, functionName: fn as any, args: args as any, account });
    return 'accepted (unexpected)';
  } catch (e) {
    return explainError(e).message;
  }
}

// ---------------------------------------------------------------- ERC-4337 staging through the QDay bundler
async function stageViaBundler(lines: any[], uri: string): Promise<{ userOpHash: Hex; txHash: Hex } | undefined> {
  const bundler = env.BUNDLER_URL ?? 'https://bundler.qday.info';
  if (net.name !== 'aevum') return undefined;
  const rpc = async (method: string, params: unknown[]) => {
    const r = await fetch(bundler, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) });
    const j = await r.json();
    if (j.error) throw new Error(`${method}: ${JSON.stringify(j.error)}`);
    return j.result;
  };
  const epAbi = [
    { type: 'function', name: 'getNonce', stateMutability: 'view', inputs: [{ name: 'sender', type: 'address' }, { name: 'key', type: 'uint192' }], outputs: [{ type: 'uint256' }] },
    {
      type: 'function',
      name: 'getUserOpHash',
      stateMutability: 'view',
      inputs: [{ name: 'op', type: 'tuple', components: [{ name: 'sender', type: 'address' }, { name: 'nonce', type: 'uint256' }, { name: 'initCode', type: 'bytes' }, { name: 'callData', type: 'bytes' }, { name: 'accountGasLimits', type: 'bytes32' }, { name: 'preVerificationGas', type: 'uint256' }, { name: 'gasFees', type: 'bytes32' }, { name: 'paymasterAndData', type: 'bytes' }, { name: 'signature', type: 'bytes' }] }],
      outputs: [{ type: 'bytes32' }],
    },
  ] as const;
  const ep = C.entryPoint as `0x${string}`;
  const callData = encodeFunctionData({ abi: treasuryAbi, functionName: 'stageBatchFor', args: [agent.account.address, lines, uri] as any });
  const nonce = (await pub.readContract({ address: ep, abi: epAbi, functionName: 'getNonce', args: [T, BigInt(agent.account.address) & ((1n << 192n) - 1n)] })) as bigint;
  const block = await pub.getBlock();
  const prio = BigInt(await rpc('rundler_maxPriorityFeePerGas', []).catch(() => '0x47868c00'));
  const maxFee = (block.baseFeePerGas ?? 0n) * 2n + prio;
  const dummySig = `0x${'ff'.repeat(65)}` as Hex;
  const unpacked: any = { sender: T, nonce: toHex(nonce), callData, maxFeePerGas: toHex(maxFee), maxPriorityFeePerGas: toHex(prio), signature: dummySig, callGasLimit: '0x0', verificationGasLimit: '0x0', preVerificationGas: '0x0' };
  // a valid-length signature from the right key is needed for estimation: sign a placeholder hash
  unpacked.signature = await agent.account.signMessage({ message: { raw: keccak256('0x01') } });
  const est = await rpc('eth_estimateUserOperationGas', [unpacked, ep]);
  unpacked.callGasLimit = toHex((BigInt(est.callGasLimit) * 13n) / 10n);
  unpacked.verificationGasLimit = toHex((BigInt(est.verificationGasLimit) * 13n) / 10n);
  unpacked.preVerificationGas = toHex((BigInt(est.preVerificationGas) * 11n) / 10n);
  const pack = (hi: string, lo: string) => toHex((BigInt(hi) << 128n) | BigInt(lo), { size: 32 });
  const packed = { sender: T, nonce, initCode: '0x' as Hex, callData, accountGasLimits: pack(unpacked.verificationGasLimit, unpacked.callGasLimit), preVerificationGas: BigInt(unpacked.preVerificationGas), gasFees: pack(unpacked.maxPriorityFeePerGas, unpacked.maxFeePerGas), paymasterAndData: '0x' as Hex, signature: '0x' as Hex };
  const userOpHash = (await pub.readContract({ address: ep, abi: epAbi, functionName: 'getUserOpHash', args: [packed] })) as Hex;
  unpacked.signature = await agent.account.signMessage({ message: { raw: userOpHash } });
  await rpc('eth_sendUserOperation', [unpacked, ep]);
  for (let i = 0; i < 90; i++) {
    const r = await rpc('eth_getUserOperationReceipt', [userOpHash]).catch(() => null);
    if (r) {
      if (!r.success) throw new Error(`UserOperation reverted: ${r.reason ?? ''}`);
      return { userOpHash, txHash: r.receipt.transactionHash };
    }
    await new Promise((res) => setTimeout(res, 2000));
  }
  throw new Error('UserOperation not mined in 3 minutes');
}

async function main() {
  log(`demo run on ${net.name}, treasury ${T}`);
  const api = net.explorerApi;
  const fromBlock = BigInt(C.deployBlock ?? 0);
  let t = await readTreasury(pub, T, BigInt(state.treasury.createdBlock ?? fromBlock), api);
  const dir = (await loadDirectory(pub, C.identityRegistry, fromBlock, api)).filter((d) => d.role !== 'ap-agent');
  const directory = await Promise.all(dir.map(async (v) => ({ ...v, history: await vendorHistory(pub, C.reputationRegistry, v.agentId, [T]) })));
  const mandate = t.mandates.find((m) => !m.revoked && m.key.toLowerCase() === agent.account.address.toLowerCase())!;

  // 1. inbox
  const inboxDir = join(REPO, 'samples', 'inbox');
  const items: InboxItem[] = [];
  for (const f of readdirSync(inboxDir).sort()) {
    const doc = await ingestFile(f, new Uint8Array(readFileSync(join(inboxDir, f))), nodeEnv);
    const source = invoiceSource(doc);
    items.push({ doc, source, invoice: { ...extractHeuristic(source, { senderEmail: doc.meta.from?.match(/<([^>]+)>/)?.[1] }), docId: doc.id } });
  }
  await shutdownOcr();
  const lines = await analyse(items, {
    directory,
    allowlist: new Set(mandate.payees.map(String)),
    perTxCapUnits: mandate.perTxCap,
    invoiceStatus: async (h) => Number(((await pub.readContract({ address: T, abi: treasuryAbi, functionName: 'invoiceStatus', args: [h] })) as any)[0]),
  });
  demo.inbox = lines.map((l, i) => ({ file: items[i].doc.fileName, invoice: l.invoice.invoiceNumber, vendor: l.vendor?.name ?? null, payable: formatCents(l.payableCents), included: l.included, flags: l.flags.filter((f) => f.severity !== 'info').map((f) => `${f.severity}: ${f.title}`) }));
  for (const d of demo.inbox) log(`${d.included ? 'PAY ' : 'HOLD'} ${d.file.padEnd(44)} ${String(d.invoice).padEnd(13)} ${d.payable.padStart(11)}  ${d.flags.join(' | ')}`);
  const sel = lines.filter((l) => l.included);

  // 2. the injected instruction, executed anyway: the contract refuses (failed tx on the explorer)
  const fraud = lines.find((l) => l.flags.some((f) => f.code === 'prompt-injection'))!;
  const impostor = directory.find((d) => d.wallet.toLowerCase() === fraud.invoice.payment.walletAddress?.toLowerCase()) ?? directory.find((d) => !mandate.payees.includes(d.agentId))!;
  const forced = [{ payeeAgentId: impostor.agentId, amount: centsToUnits(fraud.invoice.totalCents), invoiceHash: invoiceHash(impostor.agentId, fraud.invoice.invoiceNumber), ref: paymentRef(fraud.invoice.invoiceNumber) }];
  demo.forcedFraudReason = await reason('stageBatch', [forced, 'quire:forced-by-injection'], agent.account.address);
  const rForced = await send(agent, 'stageBatch', [forced, 'quire:forced-by-injection'], { expectRevert: true });
  rec('forcedFraudStage_reverted', rForced.transactionHash);
  log('  reason:', demo.forcedFraudReason);

  // 3. agent stages the clean batch (4337 when possible)
  const stageLines = sel.map((l) => ({ payeeAgentId: l.vendor!.agentId, amount: centsToUnits(l.payableCents), invoiceHash: l.invoiceHash!, ref: l.ref }));
  const uri = `quire:inbox/${new Date().toISOString().slice(0, 10)}#${sel.length}-invoices`;
  let stageTx: Hex | undefined;
  try {
    const r = await stageViaBundler(stageLines, uri);
    if (r) {
      stageTx = r.txHash;
      demo.userOpHash = r.userOpHash;
      demo.stagedVia = 'erc4337-bundler';
    }
  } catch (e: any) {
    log('bundler path failed, falling back to a direct transaction:', e?.message?.slice(0, 300));
    demo.bundlerError = e?.message?.slice(0, 500);
  }
  if (!stageTx) {
    const r = await send(agent, 'stageBatch', [stageLines, uri]);
    stageTx = r.transactionHash;
    demo.stagedVia = 'direct';
  }
  rec('stageBatch', stageTx);
  const rcStage = await pub.getTransactionReceipt({ hash: stageTx });
  const ev = parseEventLogs({ abi: treasuryAbi, logs: rcStage.logs, eventName: 'BatchStaged' })[0] as any;
  const batchId = ev.args.batchId as bigint;
  demo.batchId = batchId.toString();
  demo.batchTotal = formatCents(sel.reduce((a, l) => a + l.payableCents, 0));

  // 4. owner approval (EIP-712) + post-quantum co-signature, relayed by the agent
  const deadline = (await pub.getBlock()).timestamp + 3600n;
  const approval = await owner.account.signTypedData({
    domain: { name: 'Quire Treasury', version: '1', chainId, verifyingContract: T },
    types: { ApproveBatch: [{ name: 'batchId', type: 'uint256' }, { name: 'linesHash', type: 'bytes32' }, { name: 'total', type: 'uint256' }, { name: 'deadline', type: 'uint256' }] },
    primaryType: 'ApproveBatch',
    message: { batchId, linesHash: ev.args.linesHash, total: ev.args.total, deadline },
  });
  const seed = net.name === 'local' ? keccak256(toHex('quire-local-sandbox-pq-seed (public, local only)')) : (env.PQ_SEED as Hex);
  const tree = buildTree(fromHex(seed), fromHex(state.pq.pubSeed), state.pq.depth);
  t = await readTreasury(pub, T, BigInt(state.treasury.createdBlock ?? fromBlock), api);
  const used = new Set(t.events.filter((e) => e.eventName === 'PQKeyConsumed').map((e) => Number((e.args as any).leafIndex)));
  let leaf = 0;
  while (used.has(leaf)) leaf++;
  const pq: any[] = [];
  if (ev.args.pqRequired) {
    const digest = (await pub.readContract({ address: T, abi: treasuryAbi, functionName: 'pqBatchDigest', args: [leaf, batchId] })) as Hex;
    const s = sign(tree, leaf, digest);
    pq.push({ leafIndex: s.leafIndex, chains: s.chains, proof: s.proof });
    demo.pqLeaf = leaf;
    leaf++;
  }
  const rExec = await send(agent, 'executeBatch', [batchId, asLineTuple(ev.args.lines), deadline, approval, pq]);
  rec('executeBatch', rExec.transactionHash);

  // 5. PQ-authorised temporary mandate, guardian revocation, revoked key refused
  const tempPk = generatePrivateKey();
  const temp = net.wallet(tempPk);
  const agentFile = registrationFile({ name: 'Quire AP agent (temporary key demo)', description: 'Short-lived mandate used to demonstrate revocation.', chainId, identityRegistry: C.identityRegistry, quire: { role: 'ap-agent' } });
  const rReg = await send(owner, 'registerAgent', [toDataUri(agentFile)]);
  rec('registerTempAgent', rReg.transactionHash);
  const tempAgentId = (parseEventLogs({ abi: treasuryAbi, logs: rReg.logs, eventName: 'AgentRegistered' })[0] as any).args.agentId as bigint;
  const dl = (await pub.getBlock()).timestamp + 240n;
  const bindSig = await temp.account.signTypedData({
    domain: { name: 'ERC8004IdentityRegistry', version: '1', chainId, verifyingContract: C.identityRegistry },
    types: { AgentWalletSet: [{ name: 'agentId', type: 'uint256' }, { name: 'newWallet', type: 'address' }, { name: 'owner', type: 'address' }, { name: 'deadline', type: 'uint256' }] },
    primaryType: 'AgentWalletSet',
    message: { agentId: tempAgentId, newWallet: temp.account.address, owner: T, deadline: dl },
  });
  rec('bindTempAgentWallet', (await send(owner, 'bindAgentWallet', [tempAgentId, temp.account.address, dl, bindSig])).transactionHash);
  const now = (await pub.getBlock()).timestamp;
  const params = { key: temp.account.address, agentId: tempAgentId, perTxCap: centsToUnits(10_000), dailyCap: centsToUnits(50_000), validAfter: now, expiry: now + 86400n, maxLines: 4, autoApproveLimit: 0n, payees: [directory[0].agentId] };
  demo.grantWithoutPqReason = await reason('grantMandate', [params], owner.account.address);
  const action = (await pub.readContract({ address: T, abi: treasuryAbi, functionName: 'grantMandateActionHash', args: [params] })) as Hex;
  const aDigest = (await pub.readContract({ address: T, abi: treasuryAbi, functionName: 'pqActionDigest', args: [leaf, action] })) as Hex;
  const aSig = sign(tree, leaf, aDigest);
  rec('pqAuthorize_grantMandate', (await send(owner, 'pqAuthorize', [action, { leafIndex: aSig.leafIndex, chains: aSig.chains, proof: aSig.proof }])).transactionHash);
  const rGrant = await send(owner, 'grantMandate', [params], { value: parseEther(net.name === 'local' ? '0.01' : '0.003') });
  rec('grantTempMandate', rGrant.transactionHash);
  const tempMandateId = (parseEventLogs({ abi: treasuryAbi, logs: rGrant.logs, eventName: 'MandateGranted' })[0] as any).args.mandateId as bigint;
  if ((await pub.getBalance({ address: guardian.account.address })) < parseEther('0.001')) {
    const h = await owner.client.sendTransaction({ account: owner.account, chain: net.chain, to: guardian.account.address, value: parseEther('0.003') });
    await waitForReceipt(pub, h);
  }
  rec('guardianRevoke', (await send(guardian, 'revokeMandate', [tempMandateId, 'Guardian drill: key reported lost'])).transactionHash);
  const tryLines = [{ payeeAgentId: directory[0].agentId, amount: centsToUnits(100), invoiceHash: keccak256(toHex(`revoked-attempt-${Date.now()}`)), ref: paymentRef('REVOKED-TEST') }];
  demo.revokedKeyReason = await reason('stageBatch', [tryLines, 'quire:revoked-key'], temp.account.address);
  rec('revokedKeyStage_reverted', (await send(temp, 'stageBatch', [tryLines, 'quire:revoked-key'], { expectRevert: true })).transactionHash);

  // 6. reconcile
  t = await readTreasury(pub, T, BigInt(state.treasury.createdBlock ?? fromBlock), api);
  const settlements = t.settlements.map((s) => ({ ...s, vendorName: directory.find((d) => d.agentId === s.payeeAgentId)?.legalName ?? '' }));
  const credits = lines.filter((l) => l.invoice.docType === 'credit-note' && l.invoice.appliesTo).map((l) => ({ number: l.invoice.invoiceNumber, appliesTo: l.invoice.appliesTo!, amountCents: Math.abs(l.invoice.totalCents) }));
  const rows = reconcile(parseLedgerCsv(readFileSync(join(REPO, 'samples', 'erp', 'larkspur-ap-ledger-export.csv'), 'utf8')), settlements, credits);
  demo.reconciliation = { summary: summarise(rows), rows: rows.map((r) => ({ status: r.status, title: r.title, explanation: r.explanation, action: r.action })) };
  const explorer = net.chain.blockExplorers?.default.url ?? 'local';
  writeFileSync(join(outDir, 'xero-bank-statement.csv'), xeroBankStatement(rows, explorer));
  writeFileSync(join(outDir, 'quickbooks-bank.csv'), quickbooksBankCsv(rows));
  writeFileSync(join(outDir, 'audit.csv'), auditCsv(rows, explorer));
  writeFileSync(join(outDir, 'reconciliation-report.pdf'), await auditReportPdf(rows, { organisation: state.treasury.organisation, treasury: T, chainName: net.name === 'aevum' ? 'QDay Aevum testnet (44005)' : 'Local sandbox (31337)', explorer, generatedAt: new Date(), ledgerFile: 'larkspur-ap-ledger-export.csv' }));
  for (const r of rows.filter((x) => x.severity !== 'ok' && x.severity !== 'info')) log(`${r.status.padEnd(20)} ${r.title}: ${r.explanation}`);

  state.demo = demo;
  writeState(chainId, state);
  writeFileSync(join(outDir, 'demo-run.json'), JSON.stringify(demo, (_k, v) => (typeof v === 'bigint' ? v.toString() : v), 2));
  log('demo run complete');
}

main().catch(async (e) => {
  console.error(e?.shortMessage ?? e);
  state.demoPartial = demo;
  writeState(chainId, state);
  await shutdownOcr().catch(() => {});
  process.exit(1);
});
