import { Link } from 'react-router-dom';
import { useApp } from '../state/app';
import { Amount, Stamp, Tx, TxProgress } from '../components/ui';

export function Settlement() {
  const app = useApp();
  const t = app.treasury;
  const vendor = (id: bigint) => app.directory.find((d) => d.agentId === id)?.name ?? `Agent #${id}`;
  return (
    <div className="stack" style={{ gap: 22 }}>
      <header className="page-head">
        <span className="eyebrow">Step III · Settle</span>
        <h1>Settlement</h1>
        <p>Every batch and every payment, read back from the chain. Each line is a PaymentSettled event carrying the invoice key and your reference.</p>
      </header>

      {app.activity.length > 0 && (
        <section className="card card-pad stack">
          <span className="eyebrow">This session</span>
          {app.activity.slice(0, 8).map((a) => (
            <div key={a.id} className="spread small">
              <span>{a.label}</span>
              {a.stage === 'signed' || a.stage === 'info' ? <span className="muted tiny">{new Date(a.at).toLocaleTimeString()}</span> : <TxProgress stage={a.stage} hash={a.hash} error={a.error} />}
            </div>
          ))}
        </section>
      )}

      {!t ? (
        <div className="empty">{app.loading ? 'Reading the treasury…' : 'No treasury loaded.'}</div>
      ) : t.batches.length === 0 ? (
        <div className="empty">No batches yet.</div>
      ) : (
        <div className="card table-wrap">
          <table className="ledger">
            <thead>
              <tr>
                <th>Batch</th>
                <th>Status</th>
                <th>Payees</th>
                <th className="r">Total</th>
                <th>Approval</th>
                <th>Transactions</th>
              </tr>
            </thead>
            <tbody>
              {t.batches.map((b) => (
                <tr key={b.id.toString()}>
                  <td>
                    <Link to={`/settlement/${b.id}`} className="num">
                      #{b.id.toString()}
                    </Link>
                    <div className="tiny muted">{new Date(Number(b.stagedAt) * 1000).toLocaleString()}</div>
                  </td>
                  <td>
                    {b.status === 'Executed' ? (
                      <Stamp kind="settled">Settled</Stamp>
                    ) : b.status === 'Rejected' || b.status === 'Cancelled' ? (
                      <Stamp kind="flagged">{b.status}</Stamp>
                    ) : (
                      <Stamp kind="held">Pending</Stamp>
                    )}
                  </td>
                  <td className="small">{[...new Set(b.lines.map((l) => vendor(l.payeeAgentId)))].join(', ')}</td>
                  <td className="r">
                    <Amount units={b.total} />
                  </td>
                  <td className="small">
                    {b.approvedViaSignature === undefined ? '—' : b.approvedViaSignature ? 'EIP-712 signature' : 'on-chain'}
                    {b.pqCosigned && <div className="pill ok" style={{ marginTop: 4 }}>PQ co-signed</div>}
                  </td>
                  <td className="stack" style={{ gap: 2 }}>
                    <Tx h={b.txs.staged} label="staged" />
                    <Tx h={b.txs.executed} label="settled" />
                    <Tx h={b.txs.rejected ?? b.txs.cancelled} label={b.txs.rejected ? 'rejected' : 'withdrawn'} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
