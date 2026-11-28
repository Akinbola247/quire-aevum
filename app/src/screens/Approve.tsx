import { useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useApp } from '../state/app';
import { Addr, Amount, ErrorBox, Stamp } from '../components/ui';
import { Icon } from '../components/Icons';
import { explainError, type PlainError } from '../lib/chain/errors';
import { refToString } from '../lib/invoiceKey';
import type { BatchView } from '../lib/chain/treasury';

type Step = 'idle' | 'sign' | 'pq' | 'submit' | 'done' | 'failed';

export function Approve() {
  const app = useApp();
  const t = app.treasury;
  const pending = t?.batches.filter((b) => b.status === 'Staged' || b.status === 'Approved') ?? [];
  const [selId, setSelId] = useState<string>();
  const b = pending.find((x) => x.id.toString() === selId) ?? pending[0];

  return (
    <div className="stack" style={{ gap: 22 }}>
      <header className="page-head">
        <span className="eyebrow">Step III · Approve</span>
        <h1>Approve</h1>
        <p>The agent can only propose. Money moves after the owner signs an EIP-712 approval of this exact batch, and, above the threshold, a one-time post-quantum co-signature.</p>
      </header>
      {!t ? (
        <div className="empty">{app.loading ? 'Reading the treasury…' : 'No treasury loaded.'}</div>
      ) : pending.length === 0 ? (
        <div className="empty">
          Nothing waiting for approval. <Link to="/review">Stage a batch from the review page</Link>, or see <Link to="/settlement">past settlements</Link>.
        </div>
      ) : (
        <>
          {pending.length > 1 && (
            <div className="segmented" role="group" aria-label="Pending batches">
              {pending.map((p) => (
                <button key={p.id.toString()} aria-pressed={p.id === b.id} onClick={() => setSelId(p.id.toString())}>
                  Batch #{p.id.toString()}
                </button>
              ))}
            </div>
          )}
          <BatchApproval key={b.id.toString()} b={b} />
        </>
      )}
    </div>
  );
}

function BatchApproval({ b }: { b: BatchView }) {
  const app = useApp();
  const [step, setStep] = useState<Step>('idle');
  const [err, setErr] = useState<PlainError>();
  const [reason, setReason] = useState('');
  const [failedAt, setFailedAt] = useState<Step>();
  const current = useRef<Step>('idle');
  const vendor = (id: bigint) => app.directory.find((d) => d.agentId === id);
  const expired = Number(b.expiresAt) * 1000 < Date.now();
  const canApprove = app.role === 'owner';
  const needsPqKey = b.pqRequired && !app.pqAvailable;

  const approve = async () => {
    setErr(undefined);
    setFailedAt(undefined);
    try {
      await app.approveAndExecute(b, (s) => {
        current.current = s as Step;
        setStep(s as Step);
      });
    } catch (e: any) {
      setFailedAt(current.current);
      setStep('failed');
      setErr(e?.plain ?? explainError(e));
    }
  };
  const reject = async () => {
    setErr(undefined);
    try {
      await app.rejectBatch(b, reason || 'Rejected by approver');
    } catch (e: any) {
      setErr(e?.plain ?? explainError(e));
    }
  };
  const withdraw = async () => {
    setErr(undefined);
    try {
      await app.cancelBatch(b);
    } catch (e: any) {
      setErr(e?.plain ?? explainError(e));
    }
  };

  const steps: { k: Step; label: string; detail: string; show: boolean }[] = [
    { k: 'sign', label: 'Owner approval (EIP-712)', detail: 'Your wallet shows batch id, lines hash, total and a one-hour deadline. Signing costs no gas.', show: true },
    {
      k: 'pq',
      label: 'Post-quantum co-signature',
      detail: 'This browser signs the batch digest with an unused Winternitz one-time key from your registered tree. Hash-based, so it stays secure even against an attacker with a quantum computer; the key is burned on-chain after use.',
      show: b.pqRequired,
    },
    { k: 'submit', label: 'Execute on Aevum', detail: 'The contract re-checks the mandate, re-resolves every payee in ERC-8004, then transfers tUSD8. All or nothing.', show: true },
  ];
  const order: Step[] = ['sign', 'pq', 'submit', 'done'];
  const state = (k: Step) => {
    if (failedAt === k) return 'failed';
    const at = step === 'failed' ? failedAt : step;
    if (step === 'done' || (at && order.indexOf(at) > order.indexOf(k))) return 'done';
    return step === k ? 'active' : '';
  };

  return (
    <div className="grid cols-2" style={{ alignItems: 'start' }}>
      <div className="card">
        <div className="card-pad spread">
          <div>
            <span className="eyebrow">Batch #{b.id.toString()} · staged by agent</span>
            <h2 style={{ marginTop: 4 }}>
              <Amount units={b.total} strong />
            </h2>
            <Addr a={b.stagedBy} label="key" />
          </div>
          {step === 'done' ? <Stamp kind="settled" big>Settled</Stamp> : b.status === 'Approved' ? <Stamp kind="approved">Approved</Stamp> : <Stamp kind="held">Awaiting you</Stamp>}
        </div>
        <div className="table-wrap">
          <table className="ledger">
            <thead>
              <tr>
                <th>Vendor</th>
                <th>Reference</th>
                <th>Registered wallet</th>
                <th className="r">Amount</th>
              </tr>
            </thead>
            <tbody>
              {b.lines.map((l, i) => (
                <tr key={i}>
                  <td>
                    <Link to={`/vendors/${l.payeeAgentId}`}>{vendor(l.payeeAgentId)?.name ?? `Agent #${l.payeeAgentId}`}</Link>
                    <div className="tiny muted">ERC-8004 #{l.payeeAgentId.toString()}</div>
                  </td>
                  <td className="mono">{refToString(l.ref)}</td>
                  <td>
                    <Addr a={l.payee} />
                  </td>
                  <td className="r">
                    <Amount units={l.amount} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="card-pad small stack" style={{ gap: 4 }}>
          <span>
            Lines hash <span className="hash">{b.linesHash}</span>
          </span>
          <span>
            Expires {new Date(Number(b.expiresAt) * 1000).toUTCString()} {expired && <span className="pill bad">expired</span>}
          </span>
          <Link to={`/settlement/${b.id}`}>Batch timeline</Link>
        </div>
      </div>

      <div className="stack">
        <ol className="timeline card card-pad" aria-label="Approval steps">
          {steps
            .filter((s) => s.show)
            .map((s) => (
              <li key={s.k} className={state(s.k)}>
                <span className="node">{state(s.k) === 'done' ? <Icon.Check /> : state(s.k) === 'active' ? <Icon.Spinner /> : state(s.k) === 'failed' ? <Icon.X /> : null}</span>
                <div>
                  <b>{s.label}</b>
                  <p className="small muted" style={{ margin: 0 }}>
                    {s.detail}
                  </p>
                </div>
              </li>
            ))}
        </ol>
        {!canApprove && (
          <div className="flag review">
            <h4>Only the treasury owner can approve</h4>
            <p>
              {app.role === 'agent' ? 'You are connected as the agent account, which can only stage. Switch your wallet to the owner account to approve.' : app.wallet.account ? 'The connected wallet is not the owner of this treasury.' : 'Connect the owner wallet.'} {app.network === 'local' ? 'In the local sandbox, use “Use sandbox owner” at the top.' : ''}
            </p>
          </div>
        )}
        {needsPqKey && canApprove && (
          <div className="flag review">
            <h4>The post-quantum key file is not in this browser</h4>
            <p>This batch is above the threshold. Import the key file of this treasury in Settings to co-sign.</p>
          </div>
        )}
        <button className="btn accent" disabled={!canApprove || expired || needsPqKey || (step !== 'idle' && step !== 'failed')} onClick={approve}>
          <Icon.Approve /> {b.pqRequired ? 'Approve, co-sign and pay' : 'Approve and pay'}
        </button>
        <ErrorBox error={err} />
        <details className="card card-pad">
          <summary className="small" style={{ cursor: 'pointer' }}>
            Reject or withdraw
          </summary>
          <div className="stack" style={{ marginTop: 10 }}>
            <label className="field">
              Reason (recorded on-chain and in the ERC-8004 validation registry)
              <input type="text" value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. amount for HP-2041 disputed" />
            </label>
            <div className="row">
              <button className="btn danger small" disabled={app.role === 'viewer'} onClick={reject}>
                Reject batch
              </button>
              {app.agentSigner && (
                <button className="btn ghost small" onClick={withdraw}>
                  Agent withdraws it
                </button>
              )}
            </div>
            <p className="tiny muted" style={{ margin: 0 }}>
              Rejecting frees the invoices so a corrected batch can be staged. The agent's validation record shows the rejection.
            </p>
          </div>
        </details>
      </div>
    </div>
  );
}
