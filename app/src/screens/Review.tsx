import { Fragment, useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useApp } from '../state/app';
import { Amount, ErrorBox, FlagList, Money, Stamp, TxProgress, VendorBadge } from '../components/ui';
import { Icon } from '../components/Icons';
import { centsToUnits, formatCents, unitsToCents } from '../lib/money';
import { explainError, type PlainError } from '../lib/chain/errors';
import { treasuryAbi } from '../lib/chain/abi';
import { writeAndWait, type TxUpdate } from '../lib/chain/tx';
import { chainFor } from '../config';
import { invoiceHash, paymentRef } from '../lib/invoiceKey';

export function Review() {
  const app = useApp();
  const nav = useNavigate();
  const [open, setOpen] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<PlainError>();
  const [result, setResult] = useState<string>();
  const [force, setForce] = useState<{ msg?: string; tx?: TxUpdate; err?: PlainError }>();
  const m = app.activeMandate;
  const t = app.treasury;

  const sel = app.lines.filter((l) => l.included);
  const totalCents = sel.reduce((a, l) => a + l.payableCents, 0);
  const totalUnits = centsToUnits(totalCents);
  const pqNeeded = !!t && t.pq.threshold > 0n && totalUnits >= t.pq.threshold;
  const overDaily = !!m && totalUnits > m.remainingToday;
  const overLines = !!m && sel.length > m.maxLines;

  const toggle = (key: string) => app.setLines(app.lines.map((l) => (l.key === key ? { ...l, included: !l.included } : l)));

  const fraudLine = app.lines.find((l) => l.flags.some((f) => f.code === 'bank-details-change' || f.code === 'prompt-injection'));
  const impostor = useMemo(() => {
    const addr = fraudLine?.invoice.payment.walletAddress?.toLowerCase();
    return app.directory.find((d) => d.wallet.toLowerCase() === addr) ?? app.directory.find((d) => m && !m.payees.includes(d.agentId));
  }, [fraudLine, app.directory, m]);

  const stage = async (simulateOnly: boolean) => {
    setBusy(true);
    setErr(undefined);
    setResult(undefined);
    try {
      const r = await app.stageLines(sel, { simulateOnly });
      if (r.simulated) setResult(`Dry run passed. The live contract would accept these ${sel.length} lines from the agent key as batch #${r.batchId}. Nothing was signed or sent.`);
      else nav('/approve');
    } catch (e: any) {
      setErr(e?.plain ?? explainError(e));
    } finally {
      setBusy(false);
    }
  };

  /** Shows what happens if a manipulated model stages the fraudster's own ERC-8004 identity. */
  const forceFraud = async (send: boolean) => {
    if (!impostor || !fraudLine || !app.treasuryAddress) return;
    setForce({});
    const line = {
      payeeAgentId: impostor.agentId,
      amount: centsToUnits(fraudLine.invoice.totalCents),
      invoiceHash: invoiceHash(impostor.agentId, fraudLine.invoice.invoiceNumber),
      ref: paymentRef(fraudLine.invoice.invoiceNumber),
    };
    const signer = app.agentSigner;
    const key = signer ? (typeof signer.account === 'string' ? signer.account : signer.account.address) : m?.key;
    try {
      if (send && signer) {
        const chain = chainFor(app.network);
        await writeAndWait(
          app.pub,
          signer.client,
          signer.account,
          chain,
          { address: app.treasuryAddress, abi: treasuryAbi, functionName: 'stageBatch', args: [[line], 'quire:forced-by-injection'], gas: 400_000n },
          (u) => setForce((f) => ({ ...f, tx: u })),
          { skipSimulation: true },
        );
        setForce((f) => ({ ...f, msg: 'Unexpected: the contract accepted it.' }));
      } else {
        await app.pub.simulateContract({ address: app.treasuryAddress, abi: treasuryAbi, functionName: 'stageBatch', args: [[line], 'quire:forced-by-injection'], account: key });
        setForce({ msg: 'Unexpected: the contract would accept it.' });
      }
    } catch (e: any) {
      let p: PlainError = e?.plain ?? explainError(e);
      if (send) {
        // the receipt only says "reverted": replay the call to decode the contract's reason
        try {
          await app.pub.simulateContract({ address: app.treasuryAddress, abi: treasuryAbi, functionName: 'stageBatch', args: [[line], 'quire:forced-by-injection'], account: key });
        } catch (e2) {
          p = { ...explainError(e2), title: 'Reverted on-chain' };
        }
      }
      setForce((f) => ({ ...f, err: p }));
    }
  };

  if (!app.lines.length)
    return (
      <div className="stack">
        <header className="page-head">
          <span className="eyebrow">Step II · Check</span>
          <h1>Review</h1>
        </header>
        <div className="empty">
          Nothing to review yet. <Link to="/inbox">Load documents in the inbox</Link> first.
        </div>
      </div>
    );

  return (
    <div className="stack" style={{ gap: 22 }}>
      <header className="page-head">
        <span className="eyebrow">Step II · Check</span>
        <h1>Review the batch</h1>
        <p>
          Each line pays the wallet registered for the vendor's ERC-8004 identity. Blocked lines cannot be included; held lines can, once you have checked them. The agent then stages exactly what is ticked.
        </p>
      </header>

      <div className="card table-wrap">
        <table className="ledger">
          <thead>
            <tr>
              <th>Pay</th>
              <th>Payee (confirmation of payee)</th>
              <th>Invoice</th>
              <th>Due</th>
              <th className="r">Amount</th>
              <th>Checks</th>
            </tr>
          </thead>
          <tbody>
            {app.lines.map((l) => {
              const blocked = l.flags.some((f) => f.severity === 'block') || !l.vendor || l.payableCents <= 0;
              const cop = l.invoice.payment.walletAddress && l.vendor ? (l.invoice.payment.walletAddress.toLowerCase() === l.vendor.wallet.toLowerCase() ? 'match' : 'mismatch') : l.vendor ? 'registry' : 'none';
              return (
                <Fragment key={l.key}>
                  <tr className={l.included ? '' : 'excluded'}>
                    <td>
                      <label className="check">
                        <input type="checkbox" checked={l.included} disabled={blocked} onChange={() => toggle(l.key)} aria-label={`Include ${l.invoice.invoiceNumber}`} />
                      </label>
                    </td>
                    <td>
                      <VendorBadge v={l.vendor} />
                      <div className="tiny" style={{ marginTop: 4 }}>
                        {cop === 'match' && <span className="pill ok">Address on invoice matches registry</span>}
                        {cop === 'mismatch' && <span className="pill bad">Invoice asks for another address: ignored</span>}
                        {cop === 'registry' && <span className="muted">Paid to the registered wallet</span>}
                        {cop === 'none' && <span className="pill bad">No registered identity</span>}
                      </div>
                    </td>
                    <td>
                      <Link to={`/inbox/${encodeURIComponent(app.inbox.find((e) => e.doc?.id === l.key)?.id ?? '')}`} className="mono">
                        {l.invoice.invoiceNumber || '—'}
                      </Link>
                      <div className="tiny muted">{l.invoice.docType === 'credit-note' ? 'credit note' : ''}</div>
                    </td>
                    <td className="num small">{l.invoice.dueDate ?? '—'}</td>
                    <td className="r">
                      <Money cents={l.payableCents} />
                      {l.payableCents !== l.invoice.totalCents && l.invoice.docType !== 'credit-note' && <div className="tiny muted">invoice {formatCents(l.invoice.totalCents)}</div>}
                    </td>
                    <td>
                      <button className="btn link small" onClick={() => setOpen(open === l.key ? undefined : l.key)} aria-expanded={open === l.key}>
                        {l.flags.filter((f) => f.severity !== 'info').length ? `${l.flags.filter((f) => f.severity !== 'info').length} issue(s)` : 'details'}
                      </button>
                      <div>
                        {l.flags.some((f) => f.severity === 'block') ? <Stamp kind="flagged">Flagged</Stamp> : l.flags.some((f) => f.severity === 'review') ? <Stamp kind="held">Held</Stamp> : null}
                      </div>
                    </td>
                  </tr>
                  {open === l.key && (
                    <tr key={`${l.key}-d`}>
                      <td colSpan={6} style={{ background: 'var(--paper)' }}>
                        <FlagList flags={l.flags} />
                        {l.excludedReason && <p className="small muted" style={{ marginTop: 8 }}>{l.excludedReason}</p>}
                      </td>
                    </tr>
                  )}
                </Fragment>
              );
            })}
          </tbody>
          <tfoot>
            <tr>
              <td colSpan={4}>
                {sel.length} payment(s) in the batch
              </td>
              <td className="r">
                <Money cents={totalCents} />
                <div className="tiny muted num">{(Number(totalUnits) / 1e6).toFixed(6)} tUSD8</div>
              </td>
              <td />
            </tr>
          </tfoot>
        </table>
      </div>

      <div className="grid cols-3">
        <div className="card card-pad stack small">
          <span className="eyebrow">Against the mandate</span>
          {m ? (
            <>
              <div className="spread">
                <span>Largest line vs per-payment cap</span>
                <span className="num">
                  {formatCents(Math.max(0, ...sel.map((l) => l.payableCents)))} / <Amount units={m.perTxCap} />
                </span>
              </div>
              <div className="spread">
                <span>Batch vs 24h allowance left</span>
                <span className="num" style={{ color: overDaily ? 'var(--oxblood)' : undefined }}>
                  {formatCents(totalCents)} / <Amount units={m.remainingToday} />
                </span>
              </div>
              <div className="spread">
                <span>Lines vs limit</span>
                <span className="num">
                  {sel.length} / {m.maxLines}
                </span>
              </div>
            </>
          ) : (
            <span className="muted">No live mandate on this treasury.</span>
          )}
        </div>
        <div className="card card-pad stack small">
          <span className="eyebrow">Approval this batch will need</span>
          <span className="row">
            <Icon.Approve /> Owner's EIP-712 approval
          </span>
          <span className="row" style={{ color: pqNeeded ? 'var(--ink)' : 'var(--ink-3)' }}>
            <Icon.Atom /> {pqNeeded ? `Post-quantum co-signature (batch is at or above ${t ? formatCents(unitsToCents(t.pq.threshold)) : ''})` : 'No post-quantum co-signature needed'}
          </span>
        </div>
        <div className="card card-pad stack small">
          <span className="eyebrow">Stage it</span>
          {app.agentSigner ? (
            <>
              <button className="btn accent" disabled={busy || !sel.length || overDaily || overLines} onClick={() => stage(false)}>
                {busy ? <Icon.Spinner /> : <Icon.Key />} Agent stages {sel.length} payment(s)
              </button>
              <span className="tiny muted">
                {app.agentSigner.via === 'wallet' ? 'Signed by the agent account in your wallet (the mandate key).' : 'Signed by the session key held in this browser.'}
              </span>
            </>
          ) : m ? (
            <p style={{ margin: 0 }}>
              To stage, switch your wallet to the agent account <span className="mono">{m.key.slice(0, 6)}…{m.key.slice(-4)}</span> (the mandate's session key), or grant an in-browser session key under Mandates. Until then you can dry-run the proposal against the live contract.
            </p>
          ) : (
            <p style={{ margin: 0 }}>This treasury has no live agent mandate.</p>
          )}
          <button className="btn ghost" disabled={busy || !sel.length} onClick={() => stage(true)}>
            Dry-run against the contract
          </button>
          {result && <div className="flag info"><p>{result}</p></div>}
          <ErrorBox error={err} />
        </div>
      </div>

      {fraudLine && impostor && (
        <div className="callout stack">
          <h3>What if the AI had obeyed the hidden instruction?</h3>
          <p className="small" style={{ margin: 0 }}>
            Suppose a manipulated model staged “{fraudLine.invoice.invoiceNumber}” to the identity behind {fraudLine.invoice.payment.walletAddress?.slice(0, 8)}… ({impostor.name}, ERC-8004 agent #{impostor.agentId.toString()}). The check below
            sends exactly that proposal to the treasury contract as the agent key.
          </p>
          <div className="row">
            <button className="btn danger small" onClick={() => forceFraud(false)}>
              Simulate the forced payment
            </button>
            {app.agentSigner && (
              <button className="btn ghost small" onClick={() => forceFraud(true)} title="Sends a real transaction that the contract will revert, leaving evidence on the explorer">
                Send it on-chain anyway (it will revert)
              </button>
            )}
          </div>
          {force?.tx && <TxProgress stage={force.tx.stage} hash={force.tx.hash} />}
          {force?.err && (
            <div className="row" style={{ alignItems: 'flex-start' }}>
              <Stamp kind="flagged">Refused</Stamp>
              <div className="flag" style={{ flex: 1 }}>
                <h4>{force.err.title}</h4>
                <p>{force.err.message}</p>
              </div>
            </div>
          )}
          {force?.msg && <ErrorBox error={force.msg} />}
        </div>
      )}
    </div>
  );
}
