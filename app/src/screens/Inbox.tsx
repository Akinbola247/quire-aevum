import { useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useApp } from '../state/app';
import { Icon, kindIcon } from '../components/Icons';
import { Money, VendorBadge } from '../components/ui';
import { loadWebLLM, webgpuAvailable, WEBLLM_MODEL } from '../lib/extract/model';
import { kindOf } from '../lib/ingest';

export function Inbox() {
  const app = useApp();
  const [over, setOver] = useState(false);
  const [modelState, setModelState] = useState<{ text: string; pct: number; ready?: boolean; error?: string }>();
  const input = useRef<HTMLInputElement>(null);

  const onFiles = async (list: FileList | null) => {
    if (!list?.length) return;
    const files = await Promise.all([...list].map(async (f) => ({ name: f.name, type: f.type, bytes: new Uint8Array(await f.arrayBuffer()) })));
    await app.addFiles(files);
  };

  const loadModel = async () => {
    setModelState({ text: 'Starting', pct: 0 });
    try {
      await loadWebLLM((text, pct) => setModelState({ text, pct }));
      setModelState({ text: 'Model ready on this device', pct: 1, ready: true });
      app.setEngine('webllm');
    } catch (e: any) {
      setModelState({ text: '', pct: 0, error: e?.message ?? String(e) });
    }
  };

  const busy = app.inbox.some((e) => e.status === 'reading' || e.status === 'extracting' || e.status === 'queued');
  const lineFor = (docId?: string) => app.lines.find((l) => l.key === docId);

  return (
    <div className="stack" style={{ gap: 22 }}>
      <header className="page-head">
        <span className="eyebrow">Step I · Read</span>
        <h1>Inbox</h1>
        <p>Drop invoices, credit notes, e-mails, spreadsheets or phone photos. Everything is parsed in this browser tab; the files never leave your device.</p>
      </header>

      <div className="grid cols-2">
        <div
          className={`dropzone ${over ? 'over' : ''}`}
          onDragOver={(e) => {
            e.preventDefault();
            setOver(true);
          }}
          onDragLeave={() => setOver(false)}
          onDrop={(e) => {
            e.preventDefault();
            setOver(false);
            onFiles(e.dataTransfer.files);
          }}
        >
          <Icon.Upload label="Upload" />
          <p style={{ margin: '8px 0' }}>
            <b>Drop files here</b> or{' '}
            <button className="btn link" onClick={() => input.current?.click()}>
              choose files
            </button>
          </p>
          <p className="tiny muted">PDF (text or scanned), JPG/PNG, .eml, .xlsx, .csv, .docx</p>
          <input ref={input} type="file" multiple hidden accept=".pdf,.png,.jpg,.jpeg,.eml,.xlsx,.xls,.csv,.docx,.txt" onChange={(e) => onFiles(e.target.files)} />
          <div className="row" style={{ justifyContent: 'center', marginTop: 10 }}>
            <button className="btn accent small" onClick={app.loadSamples} disabled={busy}>
              Load the sample folder (11 files)
            </button>
            {app.inbox.length > 0 && (
              <button className="btn ghost small" onClick={app.clearInbox} disabled={busy}>
                Clear
              </button>
            )}
          </div>
        </div>

        <div className="card card-pad stack">
          <span className="eyebrow">Extraction engine</span>
          <div className="segmented" role="group" aria-label="Extraction engine">
            {(
              [
                ['rules', 'Rules (instant)'],
                ['webllm', 'On-device model'],
                ['endpoint', 'Your endpoint'],
              ] as const
            ).map(([k, l]) => (
              <button key={k} aria-pressed={app.engine === k} onClick={() => (k === 'webllm' && !modelState?.ready ? loadModel() : app.setEngine(k))}>
                {l}
              </button>
            ))}
          </div>
          {app.engine === 'rules' && <p className="small muted">Deterministic label and pattern matching. Works everywhere, every value points at the text it came from.</p>}
          {app.engine === 'endpoint' && (
            <p className="small muted">
              Uses your OpenAI-compatible server ({app.endpoint.baseUrl}, {app.endpoint.model}). Change it in <Link to="/settings">Settings</Link>.
            </p>
          )}
          {(app.engine === 'webllm' || modelState) && (
            <div className="stack small">
              <span>
                <Icon.Chip /> {WEBLLM_MODEL} via WebLLM on WebGPU. About 1 GB, downloaded once and cached. {webgpuAvailable() ? '' : 'This browser has no WebGPU; the rules engine will be used.'}
              </span>
              {modelState && !modelState.error && (
                <>
                  <div className="progress" aria-label="Model download">
                    <i style={{ width: `${Math.round(modelState.pct * 100)}%` }} />
                  </div>
                  <span className="tiny muted">{modelState.text}</span>
                </>
              )}
              {modelState?.error && <span style={{ color: 'var(--oxblood)' }}>{modelState.error}</span>}
            </div>
          )}
          <p className="tiny muted" style={{ margin: 0 }}>
            Whatever the engine proposes is grounded: values that do not appear in the document are dropped. The model never sees hidden text and never chooses who gets paid.
          </p>
        </div>
      </div>

      {app.inbox.length === 0 ? (
        <div className="empty">No documents yet. Load the sample folder to see a full payment run, including a fraud attempt.</div>
      ) : (
        <div className="card table-wrap">
          <table className="ledger">
            <thead>
              <tr>
                <th>Document</th>
                <th>Status</th>
                <th>Vendor (ERC-8004)</th>
                <th>Invoice</th>
                <th className="r">Amount</th>
                <th>Checks</th>
              </tr>
            </thead>
            <tbody>
              {app.inbox.map((e) => {
                const line = lineFor(e.doc?.id);
                const blocks = line?.flags.filter((f) => f.severity === 'block').length ?? 0;
                const reviews = line?.flags.filter((f) => f.severity === 'review').length ?? 0;
                return (
                  <tr key={e.id} className={line && !line.included ? 'excluded' : ''}>
                    <td>
                      <Link to={`/inbox/${encodeURIComponent(e.id)}`} className="row" style={{ gap: 8, color: 'var(--ink)' }}>
                        {kindIcon(e.doc?.kind ?? kindOf(e.fileName))}
                        <span style={{ maxWidth: 260, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{e.fileName}</span>
                      </Link>
                      {e.doc?.attachments?.length ? <span className="tiny muted">+ {e.doc.attachments.map((a) => a.fileName).join(', ')}</span> : null}
                    </td>
                    <td style={{ minWidth: 140 }}>
                      {e.status === 'done' ? (
                        <span className="pill ok">Read</span>
                      ) : e.status === 'error' ? (
                        <span className="pill bad" title={e.error}>
                          Could not read
                        </span>
                      ) : (
                        <span className="stack" style={{ gap: 4 }}>
                          <span className="row small">
                            <Icon.Spinner /> {e.stage ?? 'Queued'}
                          </span>
                          {e.progress !== undefined && (
                            <span className="progress">
                              <i style={{ width: `${Math.round(e.progress * 100)}%` }} />
                            </span>
                          )}
                        </span>
                      )}
                    </td>
                    <td>{line ? <VendorBadge v={line.vendor} /> : <span className="muted">{e.invoice?.vendorName}</span>}</td>
                    <td className="mono">{e.invoice?.invoiceNumber || '—'}</td>
                    <td className="r">{e.invoice ? <Money cents={e.invoice.totalCents} currency={e.invoice.currency} /> : '—'}</td>
                    <td>
                      {!line ? null : blocks ? (
                        <span className="pill bad">{blocks} blocking</span>
                      ) : reviews ? (
                        <span className="pill warn">{reviews} to review</span>
                      ) : line.invoice.docType === 'credit-note' ? (
                        <span className="pill neutral">credit note</span>
                      ) : (
                        <span className="pill ok">clear</span>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      {app.lines.length > 0 && !busy && (
        <div className="spread">
          <span className="small muted">
            {app.lines.filter((l) => l.included).length} payable, {app.lines.filter((l) => !l.included).length} held or blocked. Open any document to see where each value came from.
          </span>
          <Link className="btn accent" to="/review">
            Review the batch <Icon.Review />
          </Link>
        </div>
      )}
    </div>
  );
}
