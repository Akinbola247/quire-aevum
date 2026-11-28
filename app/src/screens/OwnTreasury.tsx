import { useState } from 'react';
import { keccak256, parseEventLogs, toHex, parseUnits } from 'viem';
import { useApp } from '../state/app';
import { ErrorBox, Addr, download } from '../components/ui';
import { Icon } from '../components/Icons';
import { factoryAbi, treasuryAbi, mockTokenAbi } from '../lib/chain/abi';
import { writeAndWait } from '../lib/chain/tx';
import { explainError, type PlainError } from '../lib/chain/errors';
import { registrationFile, toDataUri } from '../lib/chain/registry';
import { buildTree, hex } from '../lib/pq/wots';
import { centsToUnits } from '../lib/money';
import { chainFor, safeSet } from '../config';

const ZERO = '0x0000000000000000000000000000000000000000000000000000000000000000';

export function OwnTreasury() {
  const app = useApp();
  const [busy, setBusy] = useState<string>();
  const [err, setErr] = useState<PlainError>();
  const [fund, setFund] = useState('0.5');
  const t = app.treasury;
  const mine = !!t && !!app.wallet.account && t.owner.toLowerCase() === app.wallet.account.toLowerCase();
  const isDemo = app.deployment?.treasury?.address?.toLowerCase() === app.treasuryAddress?.toLowerCase();
  if (!app.deployment) return null;
  const chain = chainFor(app.network);

  const step = async (name: string, f: () => Promise<void>) => {
    setBusy(name);
    setErr(undefined);
    try {
      await f();
    } catch (e: any) {
      setErr(e?.plain ?? explainError(e));
    } finally {
      setBusy(undefined);
    }
  };

  const create = () =>
    step('create', async () => {
      const { client, account } = app.wallet;
      if (!client || !account) throw new Error('Connect a wallet with some QDAY for gas first.');
      await app.wallet.ensureChain();
      const r = await writeAndWait(app.pub, client, account, chain, {
        address: app.deployment.contracts.treasuryFactory,
        abi: factoryAbi,
        functionName: 'createTreasury',
        args: [account, centsToUnits(1_000_000), keccak256(toHex(`${account}:${Date.now()}`))],
      }, app.track('Create treasury'));
      const ev = parseEventLogs({ abi: factoryAbi, logs: r.logs, eventName: 'TreasuryCreated' })[0] as any;
      app.setTreasuryAddress(ev.args.treasury);
      app.toast('ok', 'Your treasury diamond is deployed.');
    });

  const agentSetup = () =>
    step('agent', async () => {
      let agentId = t!.agentIds[t!.agentIds.length - 1];
      if (agentId === undefined) {
        const file = registrationFile({ name: 'Quire AP agent', description: 'Proposes tUSD8 payment batches under an on-chain mandate.', chainId: app.chainId, identityRegistry: app.deployment.contracts.identityRegistry, quire: { role: 'ap-agent' } });
        const h = await app.ownerWrite('Mint the agent’s ERC-8004 identity', 'registerAgent', [toDataUri(file)]);
        const rc = await app.pub.getTransactionReceipt({ hash: h });
        agentId = (parseEventLogs({ abi: treasuryAbi, logs: rc.logs, eventName: 'AgentRegistered' })[0] as any).args.agentId;
      }
      const account = app.agent?.account ?? app.createAgentKey();
      const deadline = (await app.pub.getBlock()).timestamp + 240n;
      const sig = await account.signTypedData({
        domain: { name: 'ERC8004IdentityRegistry', version: '1', chainId: app.chainId, verifyingContract: app.deployment.contracts.identityRegistry },
        types: { AgentWalletSet: [{ name: 'agentId', type: 'uint256' }, { name: 'newWallet', type: 'address' }, { name: 'owner', type: 'address' }, { name: 'deadline', type: 'uint256' }] },
        primaryType: 'AgentWalletSet',
        message: { agentId, newWallet: account.address, owner: t!.address, deadline },
      });
      await app.ownerWrite('Bind the session key to the agent identity', 'bindAgentWallet', [agentId, account.address, deadline, sig]);
      const now = (await app.pub.getBlock()).timestamp;
      const vendors = app.directory.filter((d) => d.role === 'vendor' && !/company$/i.test(d.name));
      await app.ownerWrite(
        'Grant the agent mandate',
        'grantMandate',
        [{ key: account.address, agentId, perTxCap: centsToUnits(500_000), dailyCap: centsToUnits(2_000_000), validAfter: now, expiry: now + 30n * 86400n, maxLines: 16, autoApproveLimit: 0n, payees: vendors.map((v) => v.agentId) }],
        parseUnits('0.02', 18),
      );
      await app.refresh();
    });

  const pqSetup = () =>
    step('pq', async () => {
      const seed = crypto.getRandomValues(new Uint8Array(32));
      const pubSeed = crypto.getRandomValues(new Uint8Array(32));
      const depth = 6;
      const tree = buildTree(seed, pubSeed, depth);
      const file = { treasury: t!.address, chainId: app.chainId, seed: hex(seed), pubSeed: hex(pubSeed), depth, root: hex(tree.root), warning: 'SECRET: whoever holds this file can co-sign large payments for this treasury.' };
      safeSet(`quire.pq.${app.chainId}.${t!.address.toLowerCase()}`, JSON.stringify(file));
      download(`quire-pq-keyfile-${t!.address.slice(0, 8)}.json`, JSON.stringify(file, null, 2), 'application/json');
      await app.ownerWrite('Register the post-quantum key tree', 'setPqRoot', [hex(tree.root), hex(pubSeed), depth]);
      await app.refresh();
    });

  const fundIt = () =>
    step('fund', async () => {
      const { client, account } = app.wallet;
      if (!client || !account) throw new Error('Connect the owner wallet.');
      const token = t!.token;
      const amount = parseUnits(fund, 6);
      const [name, nonce] = await Promise.all([
        app.pub.readContract({ address: token, abi: mockTokenAbi, functionName: 'name' }) as Promise<string>,
        app.pub.readContract({ address: token, abi: mockTokenAbi, functionName: 'nonces', args: [account] }) as Promise<bigint>,
      ]);
      const version = (await app.pub.readContract({ address: token, abi: [{ type: 'function', name: 'version', inputs: [], outputs: [{ type: 'string' }], stateMutability: 'view' }], functionName: 'version' }).catch(() => '1')) as string;
      const deadline = (await app.pub.getBlock()).timestamp + 3600n;
      const sig = await client.signTypedData({
        account,
        domain: { name, version, chainId: app.chainId, verifyingContract: token },
        types: { Permit: [{ name: 'owner', type: 'address' }, { name: 'spender', type: 'address' }, { name: 'value', type: 'uint256' }, { name: 'nonce', type: 'uint256' }, { name: 'deadline', type: 'uint256' }] },
        primaryType: 'Permit',
        message: { owner: account, spender: t!.address, value: amount, nonce, deadline },
      });
      await app.ownerWrite('Deposit tUSD8 with an EIP-2612 permit', 'depositWithPermit', [account, amount, deadline, parseInt(sig.slice(130, 132), 16), sig.slice(0, 66), `0x${sig.slice(66, 130)}`]);
      await app.refresh();
    });

  const steps = [
    { k: 'create', title: 'Deploy your treasury', body: 'The factory deploys a TreasuryDiamond owned by your wallet, sharing the audited facets.', done: !!t && !isDemo, action: create, enabled: !!app.wallet.account },
    { k: 'agent', title: 'Give the AI agent an identity and a mandate', body: 'Mints an ERC-8004 identity owned by the treasury, generates the agent’s session key in this browser, binds it, and grants a 30-day mandate (5,000 per payment, 20,000 per day, registered vendors only) with a small gas stipend.', done: !!t && t.mandates.some((m) => !m.revoked) && !isDemo, action: agentSetup, enabled: mine },
    { k: 'pq', title: 'Create your post-quantum key file', body: '64 Winternitz one-time keys are generated here; only their Merkle root goes on-chain. The key file downloads to your computer: keep it like a cheque book.', done: !!t && t.pq.root !== ZERO && !isDemo, action: pqSetup, enabled: mine },
    { k: 'fund', title: 'Fund it with tUSD8', body: 'One signature (EIP-2612 permit) and one transaction. Get test tUSD8 at faucet.qday.info.', done: !!t && t.balance > 0n && !isDemo, action: fundIt, enabled: mine },
  ];

  return (
    <section className="card card-pad stack" aria-labelledby="own">
      <div className="spread">
        <h2 id="own">Open your own treasury</h2>
        {t && !isDemo && <Addr a={t.address} label="yours:" />}
      </div>
      <p className="small" style={{ margin: 0, maxWidth: '75ch' }}>
        To stage and approve real payments you need a treasury you own. It takes four steps and a few cents of QDAY in gas. {isDemo ? 'You are currently viewing the shared demo treasury.' : ''}
      </p>
      <ol className="timeline" style={{ marginTop: 8 }}>
        {steps.map((s, i) => (
          <li key={s.k} className={s.done ? 'done' : busy === s.k ? 'active' : ''}>
            <span className="node">{s.done ? <Icon.Check /> : busy === s.k ? <Icon.Spinner /> : <span className="tiny">{i + 1}</span>}</span>
            <div className="stack" style={{ gap: 6 }}>
              <b>{s.title}</b>
              <span className="small muted">{s.body}</span>
              {!s.done && (
                <span>
                  <button className="btn small" disabled={!s.enabled || !!busy} onClick={s.action}>
                    {busy === s.k ? 'Working…' : s.title}
                  </button>
                  {s.k === 'fund' && (
                    <input type="text" className="num" value={fund} onChange={(e) => setFund(e.target.value)} aria-label="tUSD8 amount" style={{ width: 110, marginLeft: 8, display: 'inline-block' }} />
                  )}
                </span>
              )}
            </div>
          </li>
        ))}
      </ol>
      {isDemo && !app.wallet.account && <p className="tiny muted">Connect a wallet to begin. Aevum gas: faucet.qday.info (5 QDAY per day).</p>}
      {!isDemo && (
        <button className="btn link small" onClick={() => app.setTreasuryAddress(app.deployment.treasury?.address)}>
          Back to the demo treasury
        </button>
      )}
      <ErrorBox error={err} />
    </section>
  );
}
