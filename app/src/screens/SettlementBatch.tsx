import { Link, useParams } from 'react-router-dom';
import { useApp } from '../state/app';
import { Addr, Amount, Stamp, Tx, download } from '../components/ui';
import { Icon } from '../components/Icons';
import { refToString } from '../lib/invoiceKey';
import { receiptPdf } from '../lib/recon/report';
import { formatCents, formatUnits, unitsToCents } from '../lib/money';
import { txLink } from '../lib/chain/chains';

export function SettlementBatch() {
  const { batchId } = useParams();
  const app = useApp();
  const b = app.treasury?.batches.find((x) => x.id.toString() === batchId);
  if (!app.treasury) return <div className="empty">{app.loading ? 'Reading the treasury…' : 'No treasury loaded.'}</div>;
  if (!b)
    return (
      <div className="empty">
        Batch #{batchId} is not on this treasury. <Link to="/settlement">All batches</Link>
      </div>
    );
  const settlements = app.treasury.settlements.filter((s) => s.batchId === b.id);
  const vendor = (id: bigint) => app.directory.find((d) => d.agentId === id);
  const pqEvent = app.treasury.events.find((e) => e.eventName === 'PQKeyConsumed' && e.transactionHash === b.txs.executed);
  const org = app.deployment?.treasury?.address?.toLowerCase() === app.treasuryAddress?.toLowerCase() ? app.deployment.treasury.organisation : 'Treasury owner';

  const steps = [
    { label: 'Staged by the agent key', done: true, tx: b.txs.staged, detail: `Mandate #${b.mandateId}, key ${b.stagedBy.slice(0, 8)}…; payees resolved in ERC-8004; a validation request opened for the agent.` },
    { label: b.approvedViaSignature ? 'Approved by owner signature (EIP-712)' : 'Approved by the owner', done: b.approvedViaSignature !== undefined, tx: b.approvedViaSignature ? undefined : b.txs.approved, detail: 'The owner approved exactly this lines hash and total.' },
    ...(b.pqRequired ? [{ label: 'Post-quantum co-signature', done: !!b.pqCosigned, tx: undefined as string | undefined, detail: pqEvent ? `One-time key #${(pqEvent.args as any).leafIndex} consumed (epoch ${(pqEvent.args as any).epoch}).` : 'Required at or above the threshold.' }] : []),
    { label: b.status === 'Rejected' ? 'Rejected' : b.status === 'Cancelled' ? 'Withdrawn by the agent' : 'Settled in tUSD8', done: ['Executed', 'Rejected', 'Cancelled'].includes(b.status), tx: b.txs.executed ?? b.txs.rejected ?? b.txs.cancelled, detail: b.status === 'Executed' ? `${settlements.length} payment(s); reputation feedback written to ERC-8004 for each vendor.` : b.rejectReason ?? '' },
  ];

  const receipt = async (i: number) => {
    const s = settlements[i];
    const v = vendor(s.payeeAgentId);
    const bytes = await receiptPdf({
      organisation: org,
      treasury: app.treasuryAddress!,
      vendorName: v?.name ?? `Agent #${s.payeeAgentId}`,
      vendorAgentId: s.payeeAgentId.toString(),
      payee: s.payee,
      reference: s.ref,
      amountUsd: formatCents(unitsToCents(s.amountUnits)),
      amountToken: formatUnits(s.amountUnits),
      batchId: s.batchId.toString(),
      lineIndex: s.lineIndex,
      invoiceHash: s.invoiceHash,
      txHash: s.txHash,
      explorerTx: txLink(app.chainId, s.txHash),
      settledAt: s.timestamp ? new Date(s.timestamp * 1000).toUTCString() : undefined,
    });
    download(`remittance-${s.ref}.pdf`, bytes, 'application/pdf');
  };

  return (
    <div className="stack" style={{ gap: 22 }}>
      <nav className="small">
        <Link to="/settlement">Settlement</Link> / Batch #{b.id.toString()}
      </nav>
      <header className="spread">
        <div className="page-head" style={{ marginBottom: 0 }}>
          <span className="eyebrow">Batch #{b.id.toString()} · {b.lines.length} line(s)</span>
          <h1>
            <Amount units={b.total} />
          </h1>
        </div>
        {b.status === 'Executed' ? <Stamp kind="settled" big>Settled</Stamp> : b.status === 'Staged' || b.status === 'Approved' ? <Stamp kind="held" big>Pending</Stamp> : <Stamp kind="flagged" big>{b.status}</Stamp>}
      </header>
      <div className="grid cols-2" style={{ alignItems: 'start' }}>
        <ol className="timeline card card-pad">
          {steps.map((s, i) => (
            <li key={i} className={s.done ? 'done' : ''}>
              <span className="node">{s.done ? <Icon.Check /> : null}</span>
              <div>
                <b>{s.label}</b>
                <p className="small muted" style={{ margin: '2px 0' }}>
                  {s.detail}
                </p>
                <Tx h={s.tx} />
              </div>
            </li>
          ))}
        </ol>
        <div className="card table-wrap">
          <table className="ledger">
            <thead>
              <tr>
                <th>Payment</th>
                <th>Paid to</th>
                <th className="r">Amount</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {(settlements.length ? settlements.map((s) => ({ ...s, ref: s.ref })) : b.lines.map((l, i) => ({ payeeAgentId: l.payeeAgentId, payee: l.payee, amountUnits: l.amount, ref: refToString(l.ref), lineIndex: i, txHash: undefined as any }))).map((s, i) => (
                <tr key={i}>
                  <td className="mono">{s.ref}</td>
                  <td>
                    <Link to={`/vendors/${s.payeeAgentId}`}>{vendor(s.payeeAgentId)?.name ?? `Agent #${s.payeeAgentId}`}</Link>
                    <div>
                      <Addr a={s.payee} />
                    </div>
                  </td>
                  <td className="r">
                    <Amount units={s.amountUnits} />
                  </td>
                  <td>
                    {settlements.length > 0 && (
                      <button className="btn ghost small" onClick={() => receipt(i)} aria-label={`Download remittance advice for ${s.ref}`}>
                        <Icon.Download /> Receipt
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
      <p className="small muted">
        Lines hash <span className="hash">{b.linesHash}</span> · request URI <span className="mono">{b.uri}</span>
      </p>
    </div>
  );
}
