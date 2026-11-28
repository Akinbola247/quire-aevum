import { Link } from 'react-router-dom';
import { useApp } from '../state/app';
import { Addr, Money } from '../components/ui';
import { levenshtein, normName } from '../lib/risk/vendor';
import type { DirectoryEntry } from '../lib/chain/registry';

export function lookalikesOf(v: DirectoryEntry, all: DirectoryEntry[]) {
  return all.filter(
    (o) =>
      o.agentId !== v.agentId &&
      (levenshtein(normName(o.name), normName(v.name)) <= 4 || o.emailDomains.some((d) => v.emailDomains.some((e) => d !== e && levenshtein(d, e) <= 2))),
  );
}

export function Vendors() {
  const app = useApp();
  const allow = new Set(app.activeMandate?.payees.map(String) ?? []);
  const paidTo = (id: bigint) => app.treasury?.settlements.filter((s) => s.payeeAgentId === id) ?? [];
  return (
    <div className="stack" style={{ gap: 22 }}>
      <header className="page-head">
        <span className="eyebrow">ERC-8004 identity registry</span>
        <h1>Vendors</h1>
        <p>
          Every payee is an ERC-8004 identity: an on-chain registration file plus the wallet the vendor proved it controls. Quire pays that wallet and nothing else. History comes from the Reputation Registry, where treasuries
          record each settlement.
        </p>
      </header>
      {!app.deployment && app.directory.length > 0 && (
        <div className="flag review">
          <h4>Preview directory</h4>
          <p>The contracts are not deployed on this network yet, so this is the list the deployment will register (same names, domains and public wallets). Agent ids are provisional.</p>
        </div>
      )}
      {app.directory.length === 0 ? (
        <div className="empty">{app.loading ? 'Reading the registry…' : 'No identities found on this network.'}</div>
      ) : (
        <div className="card table-wrap">
          <table className="ledger">
            <thead>
              <tr>
                <th>Agent</th>
                <th>Vendor</th>
                <th>Registered wallet</th>
                <th>Domain</th>
                <th className="r">History</th>
                <th>Agent may pay</th>
              </tr>
            </thead>
            <tbody>
              {app.directory.map((v) => {
                const look = lookalikesOf(v, app.directory);
                return (
                  <tr key={v.agentId.toString()}>
                    <td className="num">#{v.agentId.toString()}</td>
                    <td>
                      <Link to={`/vendors/${v.agentId}`}>{v.name}</Link>
                      <div className="tiny muted">{v.legalName}</div>
                      {look.length > 0 && <div className="tiny" style={{ color: 'var(--oxblood)' }}>resembles {look.map((l) => `#${l.agentId}`).join(', ')}</div>}
                    </td>
                    <td>
                      <Addr a={v.wallet} />
                    </td>
                    <td className="mono small">{v.emailDomains.join(', ')}</td>
                    <td className="r small">
                      {v.history?.count ? (
                        <>
                          {v.history.count} payments
                          <div className="tiny muted">
                            avg <Money cents={v.history.averageCents} />
                          </div>
                        </>
                      ) : (
                        <span className="muted">none</span>
                      )}
                      {paidTo(v.agentId).length > 0 && null}
                    </td>
                    <td>{allow.has(v.agentId.toString()) ? <span className="pill ok">allowlisted</span> : <span className="pill neutral">not allowed</span>}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
