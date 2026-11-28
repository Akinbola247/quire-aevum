// Seeds a fresh deployment: vendor identities in ERC-8004, the demo treasury (Larkspur Analytics), its AI agent
// identity + mandate, the post-quantum key root, funding, and a first history batch (vendor reputation).
// Idempotent: progress is stored in deployments/<chainId>.json.
//   npx tsx scripts/seed.ts --network=local|aevum
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { encodeFunctionData, parseEther, parseEventLogs, type Hex, keccak256, toHex } from 'viem';
import { generatePrivateKey } from 'viem/accounts';
import { network, loadEnv, appendEnv, readState, writeState, deploymentsDir, log, keyOf } from './lib/env';
import { VENDORS, IMPOSTOR, HISTORY, totalOf, vendorOf, BUYER } from './corpus';
import { treasuryAbi, factoryAbi, identityAbi, mockTokenAbi } from '../src/lib/chain/abi';
import { registrationFile, toDataUri } from '../src/lib/chain/registry';
import { waitForReceipt } from '../src/lib/chain/tx';
import { centsToUnits } from '../src/lib/money';
import { invoiceHash, paymentRef } from '../src/lib/invoiceKey';
import { buildTree, hex, fromHex } from '../src/lib/pq/wots';

const net = network();
const env = loadEnv();
const pub = net.pub;
const chainId = net.chain.id;
const contracts = JSON.parse(readFileSync(join(deploymentsDir, `${chainId}.contracts.json`), 'utf8'));
const state = readState(chainId);
Object.assign(state, { network: net.name, chainId, contracts, explorer: net.chain.blockExplorers?.default.url ?? null });
state.txs ??= {};
const save = () => writeState(chainId, state);

const deployer = net.wallet(keyOf(net, 'DEPLOYER_PK'));
const agent = net.wallet(keyOf(net, 'AGENT_PK'));
const guardianPk = keyOf(net, 'VENDOR_EXTRA_6_PK'); // dedicated guardian key (mnemonic index 12)
const guardian = net.wallet(guardianPk);

async function send(w: ReturnType<typeof net.wallet>, req: { address: `0x${string}`; abi: any; functionName: string; args?: any[]; value?: bigint }, label: string) {
  for (let attempt = 1; ; attempt++) {
    try {
      await pub.simulateContract({ ...req, account: w.account } as any);
      const hash = await w.client.writeContract({ ...req, account: w.account, chain: net.chain } as any);
      const receipt = await waitForReceipt(pub, hash);
      if (receipt.status !== 'success') throw new Error(`${label} reverted: ${hash}`);
      log(label, hash);
      return receipt;
    } catch (e: any) {
      if (attempt >= 3 || !/fetch|network|timeout|ECONNRESET|socket|HTTP request failed|nonce/i.test(String(e?.message))) throw e;
      log(`retry ${label} (${attempt})`);
      await new Promise((r) => setTimeout(r, 2000 * attempt));
    }
  }
}

async function sendValue(to: `0x${string}`, value: bigint, label: string) {
  const hash = await deployer.client.sendTransaction({ account: deployer.account, chain: net.chain, to, value });
  await waitForReceipt(pub, hash);
  log(label, hash);
  return hash;
}

async function topUp(addr: `0x${string}`, min: bigint, amount: bigint, label: string) {
  const bal = await pub.getBalance({ address: addr });
  if (bal < min) await sendValue(addr, amount, `gas -> ${label}`);
}

async function main() {
  log(`network ${net.name} (${chainId}), deployer ${deployer.account.address}`);
  const identity = contracts.identityRegistry as `0x${string}`;

  // ---------------------------------------------------------------- vendors self-register in ERC-8004
  state.vendors ??= {};
  for (const v of [...VENDORS, IMPOSTOR]) {
    if (state.vendors[v.key]?.agentId) continue;
    const w = net.wallet(keyOf(net, v.walletEnv));
    await topUp(w.account.address, parseEther('0.002'), parseEther('0.004'), v.key);
    const draft = registrationFile({
      name: v.name,
      description: v.description,
      web: `https://${v.domain}`,
      email: `accounts@${v.domain}`,
      chainId,
      identityRegistry: identity,
      quire: { role: 'vendor', legalName: v.legalName, taxId: v.taxId, emailDomains: [v.domain], aliases: v.aliases, settlementToken: 'tUSD8' },
    });
    const rc = await send(w, { address: identity, abi: identityAbi, functionName: 'register', args: [toDataUri(draft)] }, `register ${v.key}`);
    const ev = parseEventLogs({ abi: identityAbi, logs: rc.logs, eventName: 'Registered' })[0] as any;
    const agentId = ev.args.agentId as bigint;
    // second write: the registration file now names its own agentId (spec: registrations[])
    const final = { ...draft, registrations: [{ agentId: Number(agentId), agentRegistry: `eip155:${chainId}:${identity}` }] };
    const rc2 = await send(w, { address: identity, abi: identityAbi, functionName: 'setAgentURI', args: [agentId, toDataUri(final)] }, `setAgentURI ${v.key}`);
    state.vendors[v.key] = { agentId: agentId.toString(), wallet: w.account.address, name: v.name, registerTx: rc.transactionHash, uriTx: rc2.transactionHash };
    save();
  }

  // ---------------------------------------------------------------- demo treasury
  const scale = (usd: number) => centsToUnits(Math.round(usd * 100));
  const pqThreshold = scale(10_000);
  if (!state.treasury) {
    const rc = await send(deployer, { address: contracts.treasuryFactory, abi: factoryAbi, functionName: 'createTreasury', args: [guardian.account.address, pqThreshold, keccak256(toHex(`larkspur-analytics:${Date.now()}`))] }, 'createTreasury');
    const ev = parseEventLogs({ abi: factoryAbi, logs: rc.logs, eventName: 'TreasuryCreated' })[0] as any;
    state.treasury = { address: ev.args.treasury, owner: deployer.account.address, guardian: guardian.account.address, organisation: BUYER.name, createdTx: rc.transactionHash, createdBlock: rc.blockNumber.toString() };
    save();
  }
  const T = state.treasury.address as `0x${string}`;
  const tw = (fn: string, args: any[] = [], value?: bigint) => ({ address: T, abi: treasuryAbi, functionName: fn, args, value });

  // ---------------------------------------------------------------- AI agent identity + session key binding
  if (!state.agent?.agentId) {
    const agentFile = registrationFile({
      name: 'Quire AP agent · Larkspur Analytics',
      description: 'Reads invoices on-device, proposes tUSD8 payment batches under an on-chain mandate. Cannot pay without human approval.',
      chainId,
      identityRegistry: identity,
      quire: { role: 'ap-agent' },
    });
    const rc = await send(deployer, tw('registerAgent', [toDataUri(agentFile)]), 'registerAgent');
    const ev = parseEventLogs({ abi: treasuryAbi, logs: rc.logs, eventName: 'AgentRegistered' })[0] as any;
    state.agent = { agentId: ev.args.agentId.toString(), key: agent.account.address, registerTx: rc.transactionHash };
    save();
  }
  const agentId = BigInt(state.agent.agentId);
  const currentWallet = (await pub.readContract({ address: identity, abi: identityAbi, functionName: 'getAgentWallet', args: [agentId] })) as string;
  if (currentWallet.toLowerCase() !== agent.account.address.toLowerCase()) {
    const block = await pub.getBlock();
    const deadline = block.timestamp + 240n;
    const sig = await agent.account.signTypedData({
      domain: { name: 'ERC8004IdentityRegistry', version: '1', chainId, verifyingContract: identity },
      types: { AgentWalletSet: [{ name: 'agentId', type: 'uint256' }, { name: 'newWallet', type: 'address' }, { name: 'owner', type: 'address' }, { name: 'deadline', type: 'uint256' }] },
      primaryType: 'AgentWalletSet',
      message: { agentId, newWallet: agent.account.address, owner: T, deadline },
    });
    const rc = await send(deployer, tw('bindAgentWallet', [agentId, agent.account.address, deadline, sig]), 'bindAgentWallet');
    state.agent.bindTx = rc.transactionHash;
    save();
  }

  // ---------------------------------------------------------------- mandate (before the PQ root: afterwards it needs a WOTS co-signature)
  const vendorIds = VENDORS.map((v) => BigInt(state.vendors[v.key].agentId));
  if (!state.mandate) {
    const now = (await pub.getBlock()).timestamp;
    const params = {
      key: agent.account.address,
      agentId,
      perTxCap: scale(5_000),
      dailyCap: scale(20_000),
      validAfter: now,
      expiry: now + 60n * 86400n,
      maxLines: 16,
      autoApproveLimit: 0n,
      payees: vendorIds,
    };
    const rc = await send(deployer, tw('grantMandate', [params]), 'grantMandate');
    const ev = parseEventLogs({ abi: treasuryAbi, logs: rc.logs, eventName: 'MandateGranted' })[0] as any;
    state.mandate = { id: ev.args.mandateId.toString(), grantTx: rc.transactionHash, perTxCapUsd: 5000, dailyCapUsd: 20000, expiry: params.expiry.toString() };
    save();
  }
  await topUp(agent.account.address, parseEther('0.01'), parseEther('0.02'), 'agent key');

  // ---------------------------------------------------------------- funding (EIP-2612 permit deposit)
  const token = contracts.token as `0x${string}`;
  if (net.name === 'local') {
    const bal = (await pub.readContract({ address: token, abi: mockTokenAbi, functionName: 'balanceOf', args: [deployer.account.address] })) as bigint;
    if (bal < scale(50_000)) await send(deployer, { address: token, abi: mockTokenAbi, functionName: 'mint', args: [deployer.account.address, scale(100_000)] }, 'mint mock tUSD8');
  }
  const tBal = (await pub.readContract({ address: token, abi: mockTokenAbi, functionName: 'balanceOf', args: [T] })) as bigint;
  const want = BigInt(env.TREASURY_FUNDING_UNITS ?? scale(30_000).toString());
  if (tBal < want) {
    const have = (await pub.readContract({ address: token, abi: mockTokenAbi, functionName: 'balanceOf', args: [deployer.account.address] })) as bigint;
    const amount = have < want - tBal ? have : want - tBal;
    if (amount > 0n) {
      const [name, nonce, version] = await Promise.all([
        pub.readContract({ address: token, abi: mockTokenAbi, functionName: 'name' }) as Promise<string>,
        pub.readContract({ address: token, abi: mockTokenAbi, functionName: 'nonces', args: [deployer.account.address] }) as Promise<bigint>,
        pub.readContract({ address: token, abi: [{ type: 'function', name: 'version', inputs: [], outputs: [{ type: 'string' }], stateMutability: 'view' }], functionName: 'version' }).catch(() => '1') as Promise<string>,
      ]);
      const deadline = (await pub.getBlock()).timestamp + 3600n;
      const sig = await deployer.account.signTypedData({
        domain: { name, version, chainId, verifyingContract: token },
        types: { Permit: [{ name: 'owner', type: 'address' }, { name: 'spender', type: 'address' }, { name: 'value', type: 'uint256' }, { name: 'nonce', type: 'uint256' }, { name: 'deadline', type: 'uint256' }] },
        primaryType: 'Permit',
        message: { owner: deployer.account.address, spender: T, value: amount, nonce, deadline },
      });
      const r = sig.slice(0, 66) as Hex;
      const s = `0x${sig.slice(66, 130)}` as Hex;
      const v = parseInt(sig.slice(130, 132), 16);
      const rc = await send(deployer, tw('depositWithPermit', [deployer.account.address, amount, deadline, v, r, s]), `depositWithPermit ${amount}`);
      state.txs.fund = [...(state.txs.fund ?? []), rc.transactionHash];
      save();
    } else log('deployer has no tUSD8 to deposit yet (claim at https://faucet.qday.info)');
  }

  // ---------------------------------------------------------------- ERC-4337: EntryPoint deposit so the agent can stage gaslessly
  if (contracts.entryPoint && contracts.entryPoint !== '0x0000000000000000000000000000000000000000') {
    const code = await pub.getCode({ address: contracts.entryPoint });
    if (code && code !== '0x') {
      const dep = (await pub.readContract(tw('getDeposit') as any)) as bigint;
      if (dep < parseEther('0.01')) {
        const rc = await send(deployer, tw('addDeposit', [], parseEther('0.03')), 'EntryPoint deposit');
        state.txs.entryPointDeposit = rc.transactionHash;
        save();
      }
    }
  }

  // ---------------------------------------------------------------- post-quantum key tree (owner)
  if (!state.pq) {
    let seedHex = net.name === 'local' ? keccak256(toHex('quire-local-sandbox-pq-seed (public, local only)')) : env.PQ_SEED;
    if (!seedHex) {
      seedHex = generatePrivateKey();
      appendEnv('PQ_SEED', seedHex);
    }
    const pubSeed = keccak256(toHex(`quire-pq-pubseed:${T}`));
    const depth = 6;
    const tree = buildTree(fromHex(seedHex), fromHex(pubSeed), depth);
    const rc = await send(deployer, tw('setPqRoot', [hex(tree.root), pubSeed, depth]), 'setPqRoot');
    state.pq = { root: hex(tree.root), pubSeed, depth, setTx: rc.transactionHash };
    save();
  }

  // ---------------------------------------------------------------- history batch (gives vendors on-chain reputation)
  if (!state.history) {
    const lines = HISTORY.map((inv) => {
      const id = BigInt(state.vendors[inv.vendor].agentId);
      return { payeeAgentId: id, amount: scale(totalOf(inv)), invoiceHash: invoiceHash(id, inv.number), ref: paymentRef(inv.number) };
    });
    const total = lines.reduce((a, l) => a + l.amount, 0n);
    const bal = (await pub.readContract({ address: token, abi: mockTokenAbi, functionName: 'balanceOf', args: [T] })) as bigint;
    if (bal < total) {
      log(`treasury holds ${bal}, history needs ${total}: skipping history until funded`);
    } else {
      const rc = await send(agent, tw('stageBatch', [lines, 'quire:history/october']), 'stage history batch');
      const ev = parseEventLogs({ abi: treasuryAbi, logs: rc.logs, eventName: 'BatchStaged' })[0] as any;
      const batchId = ev.args.batchId as bigint;
      const committed = ev.args.lines;
      const deadline = (await pub.getBlock()).timestamp + 3600n;
      const sig = await deployer.account.signTypedData({
        domain: { name: 'Quire Treasury', version: '1', chainId, verifyingContract: T },
        types: { ApproveBatch: [{ name: 'batchId', type: 'uint256' }, { name: 'linesHash', type: 'bytes32' }, { name: 'total', type: 'uint256' }, { name: 'deadline', type: 'uint256' }] },
        primaryType: 'ApproveBatch',
        message: { batchId, linesHash: ev.args.linesHash, total, deadline },
      });
      const rc2 = await send(agent, tw('executeBatch', [batchId, committed, deadline, sig, []]), 'execute history batch');
      state.history = { batchId: batchId.toString(), stageTx: rc.transactionHash, executeTx: rc2.transactionHash, invoices: HISTORY.map((h) => h.number) };
      save();
    }
  }
  log('seed complete; state in', join(deploymentsDir, `${chainId}.json`));
}

main().catch((e) => {
  console.error(e?.shortMessage ?? e);
  process.exit(1);
});
