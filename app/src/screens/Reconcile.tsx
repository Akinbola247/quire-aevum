import { useMemo, useRef, useState } from 'react';
import { useApp } from '../state/app';
import { Money, Tx, download } from '../components/ui';
import { Icon } from '../components/Icons';
import { parseLedgerCsv, reconcile, summarise, type KnownCredit, type ReconRow } from '../lib/recon/reconcile';
import { auditCsv, quickbooksBankCsv, settlementsCsv, xeroBankStatement, xeroBillsForUnrecorded } from '../lib/recon/exports';
import { auditReportPdf } from '../lib/recon/report';

const LABEL: Record<ReconRow['status'], string> = {
  matched: 'Matched',
  'short-paid': 'Short-paid',
  'over-paid': 'Over-paid',
  'duplicate-in-ledger': 'Duplicate in ledger',
  'missing-settlement': 'Missing settlement',
  'unrecorded-payment': 'Unrecorded payment',
  open: 'Open',
};

export function Reconcile() {
  const app = useApp();
  const [ledgerCsv, setLedgerCsv] = useState<string>();
  const [ledgerName, setLedgerName] = useState('');
  const [filter, setFilter] = useState<'attention' | 'all'>('attention');
  const input = useRef<HTMLInputElement>(null);

  const settlements = useMemo(
    () => (app.treasury?.settlements ?? []).map((s) => ({ ...s, vendorName: app.directory.find((d) => d.agentId === s.payeeAgentId)?.legalName || app.directory.find((d) => d.agentId === s.payeeAgentId)?.name || `Agent #${s.payeeAgentId}` })),
    [app.treasury, app.directory],
  );
  const credits: KnownCredit[] = useMemo(
    () => app.lines.filter((l) => l.invoice.docType === 'credit-note' && l.invoice.appliesTo).map((l) => ({ number: l.invoice.invoiceNumber, appliesTo: l.invoice.appliesTo!, amountCents: Math.abs(l.invoice.totalCents) })),
    [app.lines],
  );
  const rows = useMemo(() => (ledgerCsv ? reconcile(parseLedgerCsv(ledgerCsv), settlements, credits) : []), [ledgerCsv, settlements, credits]);
  const s = summarise(rows);
  const shown = filter === 'all' ? rows : rows.filter((r) => r.severity === 'error' || r.severity === 'warn');

  const loadSample = async () => {
    const txt = await (await fetch(`${import.meta.env.BASE_URL}samples/erp/larkspur-ap-ledger-export.csv`)).text();
    setLedgerCsv(txt);
    setLedgerName('larkspur-ap-ledger-export.csv');
  };
  const onFile = async (f?: File) => {
    if (!f) return;
    setLedgerCsv(await f.text());
    setLedgerName(f.name);
  };
  const explorer = app.explorer ?? 'local';
  const stamp = new Date().toISOString().slice(0, 10);

  return (
    <div className="stack" style={{ gap: 22 }}>
      <header className="page-head">
        <span className="eyebrow">Step IV · Reconcile</span>
        <h1>Reconcile</h1>
        <p>On-chain settlements on one side, your accounting system's bill export on the other. Quire matches them by vendor and invoice number and explains every difference.</p>
      </header>

      <div className="grid cols-2">
        <div className="card card-pad stack">
          <span className="eyebrow">Your ledger</span>
          {ledgerCsv ? (
            <span className="row small">
              <Icon.Sheet /> {ledgerName} · {parseLedgerCsv(ledgerCsv).length} bills
            </span>
          ) : (
            <p className="small muted" style={{ margin: 0 }}>
              A CSV export of bills from Xero, QuickBooks or any AP system (vendor, invoice number, amount, status).
            </p>
          )}
          <div className="row">
            <button className="btn accent small" onClick={loadSample}>
              Load the sample ERP export
            </button>
            <button className="btn ghost small" onClick={() => input.current?.click()}>
              <Icon.Upload /> Upload CSV
            </button>
            <input ref={input} type="file" accept=".csv,text/csv" hidden onChange={(e) => onFile(e.target.files?.[0])} />
          </div>
        </div>
        <div className="card card-pad stack">
          <span className="eyebrow">On-chain</span>
          <span className="small">
            {settlements.length} settlement event(s) from treasury {app.treasuryAddress?.slice(0, 10)}…{credits.length ? ` · ${credits.length} credit note(s) known from the inbox` : ''}
          </span>
          {credits.length === 0 && <span className="tiny muted">Tip: load the inbox first so credit notes can explain short payments.</span>}
        </div>
      </div>

      {rows.length > 0 && (
        <>
          <div className="grid cols-4">
            <div className="stat accent">
              <div className="k">Matched</div>
              <div className="v">{s.matched}</div>
            </div>
            <div className={`stat ${s.discrepancies ? 'warn' : ''}`}>
              <div className="k">Need attention</div>
              <div className="v">{s.discrepancies}</div>
            </div>
            <div className="stat">
              <div className="k">Open bills</div>
              <div className="v">{s.open}</div>
            </div>
            <div className="stat">
              <div className="k">Settled on-chain</div>
              <div className="v">
                <Money cents={s.settledCents} />
              </div>
            </div>
          </div>

          <div className="spread">
            <div className="segmented" role="group" aria-label="Filter">
              <button aria-pressed={filter === 'attention'} onClick={() => setFilter('attention')}>
                Needs attention ({s.discrepancies})
              </button>
              <button aria-pressed={filter === 'all'} onClick={() => setFilter('all')}>
                Everything ({rows.length})
              </button>
            </div>
            <div className="row">
              <button className="btn small" onClick={() => download(`xero-bank-statement-${stamp}.csv`, xeroBankStatement(rows, explorer))}>
                <Icon.Download /> Xero statement
              </button>
              <button className="btn ghost small" onClick={() => download(`xero-bills-unrecorded-${stamp}.csv`, xeroBillsForUnrecorded(rows))}>
                Xero bills
              </button>
              <button className="btn ghost small" onClick={() => download(`quickbooks-bank-${stamp}.csv`, quickbooksBankCsv(rows))}>
                QuickBooks
              </button>
              <button className="btn ghost small" onClick={() => download(`quire-audit-${stamp}.csv`, auditCsv(rows, explorer))}>
                Audit CSV
              </button>
              <button
                className="btn ghost small"
                onClick={async () =>
                  download(
                    `quire-reconciliation-${stamp}.pdf`,
                    await auditReportPdf(rows, {
                      organisation: app.deployment?.treasury?.organisation ?? 'Treasury',
                      treasury: app.treasuryAddress ?? '',
                      chainName: app.network === 'aevum' ? 'QDay Aevum testnet (44005)' : 'Local sandbox (31337)',
                      explorer,
                      generatedAt: new Date(),
                      ledgerFile: ledgerName,
                    }),
                    'application/pdf',
                  )
                }
              >
                PDF report
              </button>
              <button className="btn ghost small" onClick={() => download(`settlements-${stamp}.csv`, settlementsCsv(settlements, explorer))}>
                Settlements
              </button>
            </div>
          </div>

          <div className="grid cols-2">
            {shown.map((r, i) => (
              <article key={i} className={`card card-pad flag ${r.severity === 'error' ? '' : r.severity === 'warn' ? 'review' : 'info'}`} style={{ borderRadius: 3 }}>
                <div className="spread">
                  <span className={`pill ${r.severity === 'error' ? 'bad' : r.severity === 'warn' ? 'warn' : r.severity === 'ok' ? 'ok' : 'neutral'}`}>{LABEL[r.status]}</span>
                  {r.differenceCents !== 0 && r.status !== 'open' && (
                    <span className="num small" style={{ color: r.differenceCents > 0 ? 'var(--oxblood)' : 'var(--amber)' }}>
                      {r.differenceCents > 0 ? '+' : ''}
                      <Money cents={r.differenceCents} />
                    </span>
                  )}
                </div>
                <h3 style={{ margin: '10px 0 6px', fontSize: 18 }}>{r.title}</h3>
                <p className="small">{r.explanation}</p>
                <p className="small" style={{ margin: 0 }}>
                  <b>Next step:</b> {r.action}
                </p>
                <div className="row tiny muted" style={{ marginTop: 8 }}>
                  {r.ledger && <span>Bill {r.ledger.billId} · ledger {(r.ledger.amountCents / 100).toFixed(2)}</span>}
                  {r.settlement && <Tx h={r.settlement.txHash} label="settled" />}
                </div>
              </article>
            ))}
          </div>

          <details className="card card-pad">
            <summary style={{ cursor: 'pointer' }}>Match matrix</summary>
            <div className="table-wrap" style={{ marginTop: 10 }}>
              <table className="ledger">
                <thead>
                  <tr>
                    <th>Status</th>
                    <th>Bill</th>
                    <th>Vendor</th>
                    <th>Invoice</th>
                    <th className="r">Ledger</th>
                    <th className="r">Settled</th>
                    <th className="r">Difference</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((r, i) => (
                    <tr key={i}>
                      <td>{LABEL[r.status]}</td>
                      <td className="mono">{r.ledger?.billId ?? '—'}</td>
                      <td>{r.ledger?.vendor ?? r.settlement?.vendorName}</td>
                      <td className="mono">{r.ledger?.invoiceNumber ?? r.settlement?.ref}</td>
                      <td className="r">{r.ledger ? <Money cents={r.ledger.amountCents} /> : '—'}</td>
                      <td className="r">{r.settlement ? <Money cents={r.settlement.amountCents} /> : '—'}</td>
                      <td className="r">{r.status === 'open' ? '—' : <Money cents={r.differenceCents} />}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </details>
        </>
      )}
    </div>
  );
}
