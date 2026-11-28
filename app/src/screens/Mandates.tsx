import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useApp } from '../state/app';
import { Addr, Amount, Countdown, ErrorBox, Stamp, Tx } from '../components/ui';
import { Icon } from '../components/Icons';
import { explainError, type PlainError } from '../lib/chain/errors';
import { treasuryAbi, validationAbi, identityAbi } from '../lib/chain/abi';
import { sign } from '../lib/pq/wots';
import { centsToUnits } from '../lib/money';
import type { Mandate } from '../lib/chain/treasury';

export function Mandates() {
  const app = useApp();
  const t = app.treasury;
  const [err, setErr] = useState<PlainError>();
  const [validation, setValidation] = useState<{ count: number; avg: number }>();
  const canAdmin = app.role === 'owner' || app.role === 'guardian';

  useEffect(() => {
    const m = app.activeMandate;
    if (!m || !t) return;
    app.pub
      .readContract({ address: t.validationRegistry, abi: validationAbi, functionName: 'getSummary', args: [m.agentId, [t.address], ''] })
      .then((r: any) => setValidation({ count: Number(r[0]), avg: Number(r[1]) }))
      .catch(() => setValidation(undefined));
  }, [app.activeMandate, t, app.pub]);

  const run = async (f: () => Promise<unknown>) => {
    setErr(undefined);
    try {
      await f();
    } catch (e: any) {
      setErr(e?.plain ?? explainError(e));
    }
  };

  const used = t ? new Set(t.events.filter((e) => e.eventName === 'PQKeyConsumed' && (e.args as any).epoch === t.pq.epoch).map((e) => Number((e.args as any).leafIndex))) : new Set<number>();
  const next = app.pqNextLeaf();

  return (
    <div className="stack" style={{ gap: 22 }}>
      <header className="page-head">
        <span className="eyebrow">Least privilege</span>
        <h1>Mandates</h1>
        <p>The AI agent signs with a session key bound to its own ERC-8004 identity. The mandate is all it can do: stage payments to listed vendors, under caps, until it expires. Revocation is instant and also stops batches already staged.</p>
      </header>
      {!t ? (
        <div className="empty">{app.loading ? 'Reading the treasury…' : 'No treasury loaded.'}</div>
      ) : (
        <>
          <div className="row">
            {t.paused ? <Stamp kind="flagged">Treasury paused</Stamp> : <span className="pill ok">Treasury active</span>}
            <span className="small">
              Guardian <Addr a={t.guardian} /> can pause and revoke, never pay.
            </span>
            {app.role === 'owner' && (
              <button className={`btn small ${t.paused ? 'accent' : 'danger'}`} onClick={() => run(() => app.setPaused(!t.paused))}>
                {t.paused ? 'Unpause' : 'Pause everything'}
              </button>
            )}
            {app.role === 'guardian' && !t.paused && (
              <button className="btn small danger" onClick={() => run(() => app.setPaused(true))}>
                Pause everything
              </button>
            )}
          </div>
          <ErrorBox error={err} />

          {t.mandates.length === 0 && <div className="empty">No mandates granted yet.</div>}
          {[...t.mandates].reverse().map((m) => (
            <MandateCard key={m.id.toString()} m={m} canAdmin={canAdmin} onRevoke={(reason) => run(() => app.revokeMandate(m.id, reason))} onSelfRevoke={(reason) => run(() => app.revokeSelf(reason))} validation={m.id === app.activeMandate?.id ? validation : undefined} />
          ))}

          {app.role === 'owner' && <GrantMandate />}

          <section className="card card-pad stack">
            <div className="spread">
              <span className="eyebrow">Post-quantum one-time keys · epoch {t.pq.epoch.toString()}</span>
              <span className="small">
                {used.size} used of {t.pq.depth ? 2 ** t.pq.depth : 0} {next !== undefined && `· next #${next}`} · {app.pqAvailable ? 'key file present in this browser' : 'key file not in this browser'}
              </span>
            </div>
            {t.pq.depth ? (
              <div className="matrix" aria-label="One-time key usage">
                {Array.from({ length: 2 ** t.pq.depth }, (_, i) => (
                  <span key={i} className={used.has(i) ? 'used' : i === next ? 'next' : ''} title={`Key #${i}${used.has(i) ? ' (used)' : ''}`} />
                ))}
              </div>
            ) : (
              <p className="small muted">No key tree registered.</p>
            )}
            <p className="tiny muted" style={{ margin: 0 }}>
              Each square is a Winternitz one-time key. A key signs once and is burned on-chain, so a replayed or forged co-signature cannot pass. Rotating the tree itself needs a signature from the old tree.
            </p>
          </section>
        </>
      )}
    </div>
  );
}

function MandateCard({ m, canAdmin, onRevoke, onSelfRevoke, validation }: { m: Mandate; canAdmin: boolean; onRevoke: (r: string) => void; onSelfRevoke: (r: string) => void; validation?: { count: number; avg: number } }) {
  const app = useApp();
  const live = !m.revoked && Number(m.expiry) * 1000 > Date.now();
  const used = m.dailyCap ? Number(((m.dailyCap - m.remainingToday) * 1000n) / m.dailyCap) / 10 : 0;
  const isMine = app.agent?.account.address.toLowerCase() === m.key.toLowerCase() || app.wallet.account?.toLowerCase() === m.key.toLowerCase();
  return (
    <article className="card">
      <div className="card-pad spread">
        <div>
          <span className="eyebrow">Mandate #{m.id.toString()} · ERC-8004 agent #{m.agentId.toString()}</span>
          <h3 style={{ marginTop: 4 }}>
            Session key <Addr a={m.key} />
          </h3>
          {isMine && <span className="tiny muted">{app.agent ? `This browser holds the key (${app.agent.source === 'sandbox' ? 'local sandbox' : 'generated here'}).` : 'The connected wallet is this agent key.'}</span>}
        </div>
        {m.revoked ? <Stamp kind="flagged">Revoked</Stamp> : live ? <Stamp kind="approved">Active</Stamp> : <Stamp kind="held">Expired</Stamp>}
      </div>
      <div className="card-pad grid cols-4" style={{ paddingTop: 0 }}>
        <div className="stat">
          <div className="k">Per payment</div>
          <div className="v" style={{ fontSize: 18 }}>
            <Amount units={m.perTxCap} />
          </div>
        </div>
        <div className="stat">
          <div className="k">Per 24 hours</div>
          <div className="v" style={{ fontSize: 18 }}>
            <Amount units={m.dailyCap} />
          </div>
          <div className="progress" style={{ marginTop: 6 }} aria-label={`${used}% of the daily cap used`}>
            <i style={{ width: `${used}%` }} />
          </div>
          <div className="tiny muted">
            <Amount units={m.remainingToday} /> left in this window
          </div>
        </div>
        <div className="stat">
          <div className="k">Expires in</div>
          <div className="v" style={{ fontSize: 18 }}>
            <Countdown to={Number(m.expiry)} />
          </div>
          <div className="tiny muted">{new Date(Number(m.expiry) * 1000).toUTCString()}</div>
        </div>
        <div className="stat">
          <div className="k">Batch size / auto-approve</div>
          <div className="v" style={{ fontSize: 18 }}>
            {m.maxLines} lines
          </div>
          <div className="tiny muted">{m.autoApproveLimit ? `auto under ${(Number(m.autoApproveLimit) / 1e6).toFixed(2)} tUSD8` : 'every batch needs a human'}</div>
        </div>
      </div>
      <div className="card-pad" style={{ paddingTop: 0 }}>
        <span className="eyebrow">May pay these ERC-8004 identities</span>
        <div className="row" style={{ marginTop: 8 }}>
          {m.payees.map((p) => (
            <Link key={p.toString()} to={`/vendors/${p}`} className="identity" style={{ textDecoration: 'none', color: 'var(--ink)' }}>
              <span className="seal">{p.toString()}</span> {app.directory.find((d) => d.agentId === p)?.name ?? `Agent #${p}`}
            </Link>
          ))}
        </div>
        {validation && (
          <p className="small" style={{ marginTop: 12 }}>
            ERC-8004 validation record of this agent: {validation.count} proposal(s) answered by the treasury, average score {validation.avg}/100 (100 = approved, 50 = withdrawn, 0 = rejected).
          </p>
        )}
        <div className="row small" style={{ marginTop: 10 }}>
          <Tx h={m.grantedTx} label="granted" />
          <Tx h={m.revokedTx} label="revoked" />
          {m.revokedReason && <span className="muted">“{m.revokedReason}”</span>}
        </div>
        {live && (
          <div className="row" style={{ marginTop: 12 }}>
            {canAdmin && (
              <button className="btn danger" onClick={() => onRevoke('Revoked from the Quire desk')}>
                <Icon.Lock /> Revoke now
              </button>
            )}
            {isMine && (
              <button className="btn ghost" onClick={() => onSelfRevoke('Agent self-revocation from the desk')}>
                Agent revokes its own key
              </button>
            )}
            {!canAdmin && !isMine && <span className="small muted">Connect the owner or guardian wallet to revoke.</span>}
          </div>
        )}
      </div>
    </article>
  );
}

function GrantMandate() {
  const app = useApp();
  const t = app.treasury!;
  const [perTx, setPerTx] = useState('5000');
  const [daily, setDaily] = useState('20000');
  const [days, setDays] = useState('30');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<PlainError>();
  const [msg, setMsg] = useState<string>();
  const vendors = app.directory.filter((d) => d.role === 'vendor' && !/company$/i.test(d.name));

  const grant = async () => {
    setBusy(true);
    setErr(undefined);
    setMsg(undefined);
    try {
      // key: the agent key held here, or a new one generated in this browser
      const account = app.agent?.account ?? app.createAgentKey();
      const agentId = t.agentIds[t.agentIds.length - 1];
      if (agentId === undefined) throw new Error('Register an agent identity first (Desk → Open your own treasury).');
      const wallet = (await app.pub.readContract({ address: t.identityRegistry, abi: identityAbi, functionName: 'getAgentWallet', args: [agentId] })) as string;
      if (wallet.toLowerCase() !== account.address.toLowerCase()) {
        const deadline = (await app.pub.getBlock()).timestamp + 240n;
        const sig = await account.signTypedData({
          domain: { name: 'ERC8004IdentityRegistry', version: '1', chainId: app.chainId, verifyingContract: t.identityRegistry },
          types: { AgentWalletSet: [{ name: 'agentId', type: 'uint256' }, { name: 'newWallet', type: 'address' }, { name: 'owner', type: 'address' }, { name: 'deadline', type: 'uint256' }] },
          primaryType: 'AgentWalletSet',
          message: { agentId, newWallet: account.address, owner: t.address, deadline },
        });
        await app.ownerWrite('Bind session key to the agent identity', 'bindAgentWallet', [agentId, account.address, deadline, sig]);
      }
      const now = (await app.pub.getBlock()).timestamp;
      const params = {
        key: account.address,
        agentId,
        perTxCap: centsToUnits(Math.round(Number(perTx) * 100)),
        dailyCap: centsToUnits(Math.round(Number(daily) * 100)),
        validAfter: now,
        expiry: now + BigInt(Number(days) * 86400),
        maxLines: 16,
        autoApproveLimit: 0n,
        payees: vendors.map((v) => v.agentId),
      };
      if (t.pq.root !== '0x0000000000000000000000000000000000000000000000000000000000000000') {
        const tree = await app.pqTree();
        const leaf = app.pqNextLeaf();
        if (!tree || leaf === undefined) throw new Error('Granting authority needs a post-quantum co-signature, and this browser has no key file for this treasury.');
        const action = (await app.pub.readContract({ address: t.address, abi: treasuryAbi, functionName: 'grantMandateActionHash', args: [params] })) as `0x${string}`;
        const digest = (await app.pub.readContract({ address: t.address, abi: treasuryAbi, functionName: 'pqActionDigest', args: [leaf, action] })) as `0x${string}`;
        const s = sign(tree, leaf, digest);
        await app.ownerWrite(`Post-quantum authorisation (key #${leaf})`, 'pqAuthorize', [action, { leafIndex: s.leafIndex, chains: s.chains, proof: s.proof }]);
      }
      await app.ownerWrite('Grant mandate', 'grantMandate', [params], app.network === 'local' ? 0n : 20_000_000_000_000_000n);
      setMsg('Mandate granted. The agent key in this browser can now stage batches.');
      await app.refresh();
    } catch (e: any) {
      setErr(e?.plain ?? explainError(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <details className="card card-pad">
      <summary style={{ cursor: 'pointer' }}>Grant a new mandate</summary>
      <div className="stack" style={{ marginTop: 12 }}>
        <div className="grid cols-3">
          <label className="field">
            Per payment (USD)
            <input className="num" type="number" min="1" value={perTx} onChange={(e) => setPerTx(e.target.value)} />
          </label>
          <label className="field">
            Per 24 hours (USD)
            <input className="num" type="number" min="1" value={daily} onChange={(e) => setDaily(e.target.value)} />
          </label>
          <label className="field">
            Valid for (days)
            <input className="num" type="number" min="1" max="365" value={days} onChange={(e) => setDays(e.target.value)} />
          </label>
        </div>
        <p className="small muted" style={{ margin: 0 }}>
          Allowlist: {vendors.map((v) => v.name).join(', ') || 'no vendors found'}. If a post-quantum root is registered, Quire first submits a WOTS authorisation of exactly these parameters.
        </p>
        <button className="btn accent" disabled={busy} onClick={grant}>
          {busy ? <Icon.Spinner /> : <Icon.Key />} Grant mandate
        </button>
        {msg && <div className="flag info"><p>{msg}</p></div>}
        <ErrorBox error={err} />
      </div>
    </details>
  );
}
