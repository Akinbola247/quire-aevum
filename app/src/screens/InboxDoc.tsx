import { useEffect, useMemo, useRef, useState, type JSX } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useApp } from '../state/app';
import { FlagList, Money, VendorBadge, Stamp } from '../components/ui';
import { kindIcon } from '../components/Icons';
import type { EvidenceField, IngestedDoc, Span } from '../lib/types';
import { formatCents } from '../lib/money';

interface Mark extends Span {
  kind: 'field' | 'bad';
  label: string;
}

function Highlighted({ text, marks, focus }: { text: string; marks: Mark[]; focus?: Span }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    ref.current?.querySelector('mark.focus')?.scrollIntoView({ block: 'center', behavior: 'smooth' });
  }, [focus]);
  const sorted = [...marks].filter((m) => m.end > m.start && m.end <= text.length).sort((a, b) => a.start - b.start);
  const parts: JSX.Element[] = [];
  let pos = 0;
  sorted.forEach((m, i) => {
    if (m.start < pos) return;
    parts.push(<span key={`t${i}`}>{text.slice(pos, m.start)}</span>);
    const isFocus = focus && focus.start === m.start && focus.end === m.end;
    parts.push(
      <mark key={`m${i}`} className={`${m.kind === 'bad' ? 'bad' : ''} ${isFocus ? 'focus' : ''}`} title={m.label}>
        {text.slice(m.start, m.end)}
      </mark>,
    );
    pos = m.end;
  });
  parts.push(<span key="end">{text.slice(pos)}</span>);
  return (
    <div className="doc-text" ref={ref} tabIndex={0} aria-label="Document text">
      {parts}
    </div>
  );
}

const FIELD_LABEL: Record<EvidenceField, string> = {
  vendorName: 'Vendor',
  invoiceNumber: 'Invoice number',
  invoiceDate: 'Invoice date',
  dueDate: 'Due date',
  totalCents: 'Total',
  walletAddress: 'Address in document',
  bankAccount: 'Bank details',
  vendorEmail: 'Vendor e-mail',
  appliesTo: 'Applies to',
};

export function InboxDoc() {
  const { docId } = useParams();
  const app = useApp();
  const idx = app.inbox.findIndex((e) => e.id === decodeURIComponent(docId ?? ''));
  const entry = app.inbox[idx];
  const line = app.lines.find((l) => l.key === entry?.doc?.id);
  const [view, setView] = useState<'source' | 'container'>('source');
  const [focus, setFocus] = useState<Span>();

  const shown: IngestedDoc | undefined = view === 'source' ? entry?.source : entry?.doc;
  const marks = useMemo(() => {
    if (!entry?.invoice || !shown) return [];
    const ms: Mark[] = [];
    if (shown === entry.source) {
      for (const [f, span] of Object.entries(entry.invoice.evidence) as [EvidenceField, Span][]) {
        ms.push({ ...span, kind: f === 'walletAddress' ? 'bad' : 'field', label: FIELD_LABEL[f] });
      }
    }
    // flag evidence: locate quoted text in what is displayed
    for (const fl of line?.flags ?? []) {
      if (fl.severity === 'info') continue;
      for (const ev of fl.evidence ?? []) {
        const needle = ev.text.replace(/^Sender: /, '').slice(0, 60);
        const at = shown.text.toLowerCase().indexOf(needle.toLowerCase());
        if (at >= 0 && !ms.some((m) => m.start <= at && m.end > at)) ms.push({ start: at, end: at + needle.length, kind: 'bad', label: fl.title });
      }
    }
    return ms;
  }, [entry, shown, line]);

  if (!entry)
    return (
      <div className="empty">
        This document is not in the current inbox (inbox contents live only in this browser tab). <Link to="/inbox">Back to the inbox</Link>
      </div>
    );

  const inv = entry.invoice;
  const prev = app.inbox[idx - 1];
  const next = app.inbox[idx + 1];
  const field = (f: EvidenceField, value: React.ReactNode) => {
    const span = inv?.evidence[f];
    return (
      <>
        <dt>{FIELD_LABEL[f]}</dt>
        <dd>
          {span ? (
            <button className="evi" onClick={() => { setView('source'); setFocus(span); }} title="Show where this came from">
              {value || '—'}
            </button>
          ) : (
            value || <span className="muted">not found</span>
          )}
        </dd>
      </>
    );
  };

  const status = !line ? undefined : line.included ? 'payable' : line.flags.some((f) => f.severity === 'block') ? 'blocked' : 'held';

  return (
    <div className="stack" style={{ gap: 20 }}>
      <nav className="spread small" aria-label="Documents">
        <Link to="/inbox">Inbox</Link>
        <span className="row">
          {prev && <Link to={`/inbox/${encodeURIComponent(prev.id)}`}>Previous</Link>}
          <span className="muted">
            {idx + 1} of {app.inbox.length}
          </span>
          {next && <Link to={`/inbox/${encodeURIComponent(next.id)}`}>Next</Link>}
        </span>
      </nav>
      <header className="spread">
        <div className="stack" style={{ gap: 6 }}>
          <span className="row eyebrow">
            {kindIcon(entry.doc?.kind ?? 'text')} {entry.doc?.kind}
            {entry.doc?.meta.ocrConfidence !== undefined && ` · OCR ${(entry.doc.meta.ocrConfidence * 100).toFixed(0)}%`}
            {entry.source?.meta.ocrConfidence !== undefined && entry.source !== entry.doc && ` · OCR ${(entry.source.meta.ocrConfidence * 100).toFixed(0)}%`}
            {inv && ` · extracted by ${inv.engine === 'rules' ? 'rules engine' : inv.engine === 'webllm' ? 'on-device model' : 'your endpoint'}`}
          </span>
          <h1 style={{ fontSize: 30 }}>{entry.fileName}</h1>
        </div>
        {status === 'payable' && <Stamp kind="approved" big>Payable</Stamp>}
        {status === 'blocked' && <Stamp kind="flagged" big>Flagged</Stamp>}
        {status === 'held' && <Stamp kind="held" big>Held</Stamp>}
      </header>

      {entry.status !== 'done' ? (
        <div className="empty">{entry.status === 'error' ? `Could not read this file: ${entry.error}` : 'Still reading…'}</div>
      ) : (
        <div className="grid cols-2" style={{ alignItems: 'start' }}>
          <div className="stack">
            {entry.doc?.attachments?.length ? (
              <div className="segmented" role="group" aria-label="Which part">
                <button aria-pressed={view === 'source'} onClick={() => setView('source')}>
                  Invoice ({entry.source?.fileName})
                </button>
                <button aria-pressed={view === 'container'} onClick={() => setView('container')}>
                  E-mail body
                </button>
              </div>
            ) : null}
            {entry.doc?.meta.from && (
              <div className="small">
                <b>From</b> {entry.doc.meta.from}
                <br />
                <b>Subject</b> {entry.doc.meta.subject}
              </div>
            )}
            {entry.source?.previewUrl && view === 'source' && <img src={entry.source.previewUrl} alt={`Original image of ${entry.fileName}`} style={{ width: '100%', border: '1px solid var(--rule)', borderRadius: 3 }} />}
            {shown && <Highlighted text={shown.text} marks={marks} focus={focus} />}
            {(() => {
              const hidden = [...(entry.doc?.hidden ?? []), ...(entry.doc?.attachments ?? []).flatMap((a) => a.hidden)];
              return hidden.length ? (
                <div className="stack" style={{ gap: 6 }}>
                  <span className="eyebrow" style={{ color: 'var(--oxblood)' }}>
                    Present in the file, invisible to a reader
                  </span>
                  {hidden.map((h, i) => (
                    <div key={i} className="evidence hidden-text">
                      [{h.reason}] {h.text}
                    </div>
                  ))}
                </div>
              ) : null;
            })()}
          </div>

          <div className="stack" style={{ gap: 16 }}>
            <div className="card card-pad">
              <span className="eyebrow">Extracted fields · click to see the source</span>
              {inv && (
                <dl className="fields" style={{ marginTop: 10 }}>
                  <dt>Type</dt>
                  <dd>{inv.docType}</dd>
                  {field('vendorName', inv.vendorName)}
                  {field('vendorEmail', inv.vendorEmail)}
                  {field('invoiceNumber', <span className="mono">{inv.invoiceNumber}</span>)}
                  {field('invoiceDate', inv.invoiceDate)}
                  {field('dueDate', inv.dueDate)}
                  {field('totalCents', <Money cents={inv.totalCents} currency={inv.currency} />)}
                  {inv.appliesTo && field('appliesTo', <span className="mono">{inv.appliesTo}</span>)}
                  {inv.payment.walletAddress && field('walletAddress', <span className="mono" style={{ wordBreak: 'break-all' }}>{inv.payment.walletAddress}</span>)}
                  <dt>Tax ID</dt>
                  <dd className="mono">{inv.vendorTaxId ?? '—'}</dd>
                  <dt>Confidence</dt>
                  <dd>{Math.round(inv.confidence * 100)}%{inv.ungrounded.length ? ` · dropped ungrounded: ${inv.ungrounded.join(', ')}` : ''}</dd>
                </dl>
              )}
              {inv && inv.lineItems.length > 0 && (
                <table className="ledger" style={{ marginTop: 12 }}>
                  <thead>
                    <tr>
                      <th>Line item</th>
                      <th className="r">Qty</th>
                      <th className="r">Amount</th>
                    </tr>
                  </thead>
                  <tbody>
                    {inv.lineItems.map((li, i) => (
                      <tr key={i}>
                        <td>{li.description}</td>
                        <td className="r num">{li.quantity ?? ''}</td>
                        <td className="r">
                          <Money cents={li.amountCents} />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>

            {line && (
              <div className="card card-pad stack">
                <span className="eyebrow">Who gets paid</span>
                <VendorBadge v={line.vendor} />
                <p className="small" style={{ margin: 0 }}>
                  {line.vendor
                    ? `If approved, ${formatCents(line.payableCents)} goes to the wallet ${line.vendor.name} registered for ERC-8004 agent #${line.vendor.agentId}. Any address printed in the document is ignored.`
                    : 'No registered identity matched, so this document cannot be paid.'}
                </p>
                {line.excludedReason && <p className="small" style={{ margin: 0, color: 'var(--oxblood)' }}>Not in the batch: {line.excludedReason}</p>}
              </div>
            )}
            {line && <FlagList flags={line.flags} />}
          </div>
        </div>
      )}
    </div>
  );
}
