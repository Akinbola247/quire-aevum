import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useApp } from '../state/app';
import { Addr, Amount, Money, Tx } from '../components/ui';
import { identityAbi } from '../lib/chain/abi';
import { parseAgentUri, type RegistrationFile } from '../lib/chain/registry';
import { addrLink } from '../lib/chain/chains';
import { lookalikesOf } from './Vendors';

export function VendorDetail() {
  const { agentId } = useParams();
  const app = useApp();
  const v = app.directory.find((d) => d.agentId.toString() === agentId);
  const [reg, setReg] = useState<RegistrationFile>();

  useEffect(() => {
    if (!v || !app.deployment) return;
    app.pub
      .readContract({ address: app.deployment.contracts.identityRegistry, abi: identityAbi, functionName: 'tokenURI', args: [v.agentId] })
      .then((u) => setReg(parseAgentUri(u as string)))
      .catch(() => setReg(undefined));
  }, [v, app.pub, app.deployment]);

  if (!v) return <div className="empty">{app.loading ? 'Reading the registry…' : <>No identity #{agentId} here. <Link to="/vendors">All vendors</Link></>}</div>;
  const payments = app.treasury?.settlements.filter((s) => s.payeeAgentId === v.agentId) ?? [];
  const look = lookalikesOf(v, app.directory);
  const allowed = app.activeMandate?.payees.includes(v.agentId);

  return (
    <div className="stack" style={{ gap: 22 }}>
      <nav className="small">
        <Link to="/vendors">Vendors</Link> / #{v.agentId.toString()}
      </nav>
      <header className="page-head">
        <span className="eyebrow">ERC-8004 agent #{v.agentId.toString()} · {v.role}</span>
        <h1>{v.name}</h1>
        <p>{v.description}</p>
      </header>
      {look.length > 0 && (
        <div className="flag">
          <h4>Look-alike identities exist</h4>
          <p>
            {look.map((l) => `#${l.agentId} “${l.name}” (${l.emailDomains.join(', ')})`).join('; ')}. Anyone can register an identity, which is why Quire pays only identities on the agent's allowlist and checks the sender
            domain of every document.
          </p>
        </div>
      )}
      <div className="grid cols-2" style={{ alignItems: 'start' }}>
        <div className="card card-pad">
          <dl className="fields">
            <dt>Legal name</dt>
            <dd>{v.legalName}</dd>
            <dt>Registered wallet</dt>
            <dd className="mono" style={{ wordBreak: 'break-all' }}>
              {v.wallet}
            </dd>
            <dt>Identity owner</dt>
            <dd>
              <Addr a={v.owner} />
            </dd>
            <dt>Tax ID</dt>
            <dd className="mono">{v.taxId ?? '—'}</dd>
            <dt>Domains</dt>
            <dd className="mono">{v.emailDomains.join(', ')}</dd>
            <dt>Agent may pay</dt>
            <dd>{allowed ? <span className="pill ok">yes, on the mandate allowlist</span> : <span className="pill neutral">no</span>}</dd>
            <dt>History</dt>
            <dd>
              {v.history?.count ? (
                <>
                  {v.history.count} settlement(s) recorded by this treasury, average <Money cents={v.history.averageCents} />
                </>
              ) : (
                'none yet'
              )}
            </dd>
            <dt>Registry</dt>
            <dd>{app.deployment && addrLink(app.chainId, app.deployment.contracts.identityRegistry) ? <a href={addrLink(app.chainId, app.deployment.contracts.identityRegistry)} target="_blank" rel="noreferrer">Identity Registry on the explorer</a> : 'local'}</dd>
          </dl>
        </div>
        <div className="card card-pad">
          <span className="eyebrow">Registration file (agentURI, stored on-chain)</span>
          <pre className="doc-text" style={{ marginTop: 8, maxHeight: 360 }}>
            {reg ? JSON.stringify(reg, null, 2) : 'Loading…'}
          </pre>
        </div>
      </div>
      <section className="stack">
        <h2>Payments from this treasury</h2>
        {payments.length === 0 ? (
          <div className="empty">No settlements to this vendor yet.</div>
        ) : (
          <div className="card table-wrap">
            <table className="ledger">
              <thead>
                <tr>
                  <th>Reference</th>
                  <th>Batch</th>
                  <th className="r">Amount</th>
                  <th>Transaction</th>
                </tr>
              </thead>
              <tbody>
                {payments.map((p, i) => (
                  <tr key={i}>
                    <td className="mono">{p.ref}</td>
                    <td>
                      <Link to={`/settlement/${p.batchId}`}>#{p.batchId.toString()}</Link>
                    </td>
                    <td className="r">
                      <Amount units={p.amountUnits} />
                    </td>
                    <td>
                      <Tx h={p.txHash} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
