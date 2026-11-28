import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useApp } from '../state/app';
import { Tx, download } from '../components/ui';
import { Icon } from '../components/Icons';
import { refToString } from '../lib/invoiceKey';
import { formatCents, formatUnits, unitsToCents } from '../lib/money';
import { txLink } from '../lib/chain/chains';
import type { DecodedLog } from '../lib/chain/logs';

type Group = 'all' | 'payments' | 'authority' | 'pq' | 'hooks';

export function Audit() {
  const app = useApp();
  const [group, setGroup] = useState<Group>('all');
  const name = (id: bigint) => app.directory.find((d) => d.agentId === id)?.name ?? `agent #${id}`;
  const usd = (u: bigint) => `${formatCents(unitsToCents(u))} (${formatUnits(u)} tUSD8)`;

  const describe = (e: DecodedLog): { text: React.ReactNode; group: Group } | undefined => {
    const a = e.args as any;
    switch (e.eventName) {
      case 'DiamondCut':
        return { text: `Facets installed or upgraded (${a._diamondCut.length} cut(s)).`, group: 'authority' };
      case 'OwnershipTransferred':
        return { text: `Owner set to ${a.newOwner}.`, group: 'authority' };
      case 'GuardianSet':
        return { text: `Guardian set to ${a.guardian}.`, group: 'authority' };
      case 'AgentRegistered':
        return { text: `AI agent identity minted in ERC-8004 (agent #${a.agentId}), owned by the treasury.`, group: 'authority' };
      case 'MandateGranted':
        return { text: `Mandate #${a.mandateId} granted to key ${a.key.slice(0, 10)}… (agent #${a.agentId}): ${usd(a.perTxCap)} per payment, ${usd(a.dailyCap)} per 24h, ${a.payees.length} vendors.`, group: 'authority' };
      case 'MandatePayeesUpdated':
        return { text: `Mandate #${a.mandateId} allowlist: +${a.added.length} / -${a.removed.length}.`, group: 'authority' };
      case 'MandateRevokedEvt':
        return { text: `Mandate #${a.mandateId} revoked by ${a.by.slice(0, 10)}…: “${a.reason}”.`, group: 'authority' };
      case 'BatchStaged':
        return { text: <>Agent staged <Link to={`/settlement/${a.batchId}`}>batch #{a.batchId.toString()}</Link>: {a.lines.length} line(s), {usd(a.total)}{a.pqRequired ? ', post-quantum co-signature required' : ''}.</>, group: 'payments' };
      case 'BatchApproved':
        return { text: `Batch #${a.batchId} approved ${a.viaSignature ? 'by EIP-712 signature of' : 'by'} ${a.approver.slice(0, 10)}….`, group: 'payments' };
      case 'BatchRejected':
        return { text: `Batch #${a.batchId} rejected: “${a.reason}”.`, group: 'payments' };
      case 'BatchCancelled':
        return { text: `Batch #${a.batchId} withdrawn.`, group: 'payments' };
      case 'BatchExecuted':
        return { text: `Batch #${a.batchId} executed: ${a.lines} payment(s), ${usd(a.total)}${a.pqCosigned ? ', with post-quantum co-signature' : ''}.`, group: 'payments' };
      case 'PaymentSettled':
        return { text: `Paid ${usd(a.amount)} to ${name(a.payeeAgentId)} (${a.payee.slice(0, 10)}…), reference ${refToString(a.ref)}.`, group: 'payments' };
      case 'InvoiceBlocked':
        return { text: `Invoice key ${a.invoiceHash.slice(0, 10)}… blocked: “${a.reason}”.`, group: 'payments' };
      case 'PQRootSet':
        return { text: `Post-quantum key tree registered (depth ${a.depth}, ${2 ** Number(a.depth)} one-time keys, epoch ${a.epoch}).`, group: 'pq' };
      case 'PQKeyConsumed':
        return { text: `One-time key #${a.leafIndex} used and burned (epoch ${a.epoch}).`, group: 'pq' };
      case 'PQActionAuthorized':
        return { text: `Admin action ${a.actionHash.slice(0, 10)}… authorised by post-quantum key #${a.leafIndex}.`, group: 'pq' };
      case 'PQThresholdSet':
        return { text: `Post-quantum co-signature required from ${usd(a.threshold)}.`, group: 'pq' };
      case 'Deposited':
        return { text: `Deposit of ${usd(a.amount)} from ${a.from.slice(0, 10)}….`, group: 'payments' };
      case 'Withdrawn':
        return { text: `Withdrawal of ${usd(a.amount)} to ${a.to.slice(0, 10)}….`, group: 'payments' };
      case 'PausedSet':
        return { text: `Treasury ${a.paused ? 'paused' : 'unpaused'} by ${a.by.slice(0, 10)}….`, group: 'authority' };
      case 'HookFailed':
        return { text: `ERC-8004 ${a.hook} write-back failed (payment unaffected).`, group: 'hooks' };
      default:
        return undefined;
    }
  };

  const rows = useMemo(() => (app.treasury?.events ?? []).map((e) => ({ e, d: describe(e) })).filter((r) => r.d).reverse(), [app.treasury, app.directory]);
  const shown = rows.filter((r) => group === 'all' || r.d!.group === group);

  const exportCsv = () => {
    const lines = [['Block', 'Time (UTC)', 'Event', 'Description', 'Tx hash', 'Explorer']];
    for (const r of rows) {
      const txt = typeof r.d!.text === 'string' ? r.d!.text : r.e.eventName;
      lines.push([r.e.blockNumber.toString(), r.e.timestamp ? new Date(r.e.timestamp * 1000).toISOString() : '', r.e.eventName, txt, r.e.transactionHash, txLink(app.chainId, r.e.transactionHash) ?? '']);
    }
    download('quire-audit-trail.csv', lines.map((l) => l.map((c) => `"${String(c).replace(/"/g, '""')}"`).join(',')).join('\r\n'));
  };

  return (
    <div className="stack" style={{ gap: 22 }}>
      <header className="page-head">
        <span className="eyebrow">Verifiable on-chain record</span>
        <h1>Audit trail</h1>
        <p>Everything the treasury contract has done, newest first, decoded from its events. Each entry links to the transaction on the Aevum explorer.</p>
      </header>
      <div className="spread">
        <div className="segmented" role="group" aria-label="Filter events">
          {(
            [
              ['all', 'All'],
              ['payments', 'Payments'],
              ['authority', 'Authority'],
              ['pq', 'Post-quantum'],
              ['hooks', 'Hooks'],
            ] as const
          ).map(([k, l]) => (
            <button key={k} aria-pressed={group === k} onClick={() => setGroup(k)}>
              {l}
            </button>
          ))}
        </div>
        <button className="btn ghost small" onClick={exportCsv} disabled={!rows.length}>
          <Icon.Download /> Export CSV
        </button>
      </div>
      {!app.treasury ? (
        <div className="empty">{app.loading ? 'Reading events…' : 'No treasury loaded.'}</div>
      ) : (
        <div className="card table-wrap">
          <table className="ledger">
            <thead>
              <tr>
                <th>Block</th>
                <th>Event</th>
                <th>What happened</th>
                <th>Transaction</th>
              </tr>
            </thead>
            <tbody>
              {shown.map(({ e, d }) => (
                <tr key={`${e.transactionHash}-${e.logIndex}`}>
                  <td className="num small">
                    {e.blockNumber.toString()}
                    {e.timestamp && <div className="tiny muted">{new Date(e.timestamp * 1000).toLocaleString()}</div>}
                  </td>
                  <td className="mono small">{e.eventName.replace(/Evt$/, '')}</td>
                  <td className="small">{d!.text}</td>
                  <td>
                    <Tx h={e.transactionHash} label="" />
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
