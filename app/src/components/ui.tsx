import { useState, type ReactNode } from 'react';
import { useApp } from '../state/app';
import { addrLink, txLink } from '../lib/chain/chains';
import { formatCents, formatUnits, unitsToCents } from '../lib/money';
import { Icon } from './Icons';
import type { RiskFlag, VendorRecord } from '../lib/types';
import type { PlainError } from '../lib/chain/errors';

export const shortAddr = (a?: string) => (a ? `${a.slice(0, 6)}…${a.slice(-4)}` : '');

export function Addr({ a, label }: { a?: string; label?: string }) {
  const { chainId } = useApp();
  if (!a) return <span className="muted">none</span>;
  const href = addrLink(chainId, a);
  return (
    <span className="hash" title={a}>
      {label ? `${label} ` : ''}
      {href ? (
        <a href={href} target="_blank" rel="noreferrer">
          {shortAddr(a)}
        </a>
      ) : (
        shortAddr(a)
      )}
    </span>
  );
}

export function Tx({ h, label = 'tx' }: { h?: string; label?: string }) {
  const { chainId } = useApp();
  if (!h) return null;
  const href = txLink(chainId, h);
  return (
    <span className="hash">
      {label}{' '}
      {href ? (
        <a href={href} target="_blank" rel="noreferrer" title={`Open ${h} in the Aevum explorer`}>
          {h.slice(0, 10)}…{h.slice(-6)} <Icon.External />
        </a>
      ) : (
        <span title={h}>
          {h.slice(0, 10)}…{h.slice(-6)} <span className="tiny muted">(local)</span>
        </span>
      )}
    </span>
  );
}

/** On-chain amount: invoice dollars first, the actual token amount underneath. */
export function Amount({ units, strong }: { units: bigint; strong?: boolean }) {
  return (
    <span className="num" title={`${formatUnits(units)} tUSD8 on-chain`} style={strong ? { fontWeight: 600 } : undefined}>
      {formatCents(unitsToCents(units))}
      <span className="tiny muted" style={{ display: 'block' }}>
        {formatUnits(units)} tUSD8
      </span>
    </span>
  );
}

export const Money = ({ cents, currency = 'USD' }: { cents: number; currency?: string }) => <span className="num">{formatCents(cents, currency)}</span>;

export function Stamp({ kind, children, big }: { kind: 'approved' | 'settled' | 'flagged' | 'held'; children: ReactNode; big?: boolean }) {
  return <span className={`stamp ${kind} ${big ? 'big' : ''}`}>{children}</span>;
}

export function VendorBadge({ v }: { v?: VendorRecord }) {
  if (!v)
    return (
      <span className="identity unverified" title="No ERC-8004 identity matched">
        <span className="seal">?</span> Unverified
      </span>
    );
  return (
    <span className="identity" title={`ERC-8004 agent #${v.agentId}, registered wallet ${v.wallet}`}>
      <span className="seal">{String(v.agentId)}</span>
      <span>
        {v.name} <Addr a={v.wallet} />
      </span>
    </span>
  );
}

export function FlagList({ flags, onEvidence, compact }: { flags: RiskFlag[]; onEvidence?: (start: number, end: number) => void; compact?: boolean }) {
  if (!flags.length) return null;
  const order = { block: 0, review: 1, info: 2 } as const;
  return (
    <div className="stack" style={{ gap: 8 }}>
      {[...flags]
        .sort((a, b) => order[a.severity] - order[b.severity])
        .map((f, i) => (
          <div key={i} className={`flag ${f.severity === 'block' ? '' : f.severity}`} role={f.severity === 'block' ? 'alert' : undefined}>
            <h4>
              {f.severity === 'block' ? 'Blocked: ' : f.severity === 'review' ? 'Review: ' : ''}
              {f.title}
            </h4>
            {!compact && <p>{f.detail}</p>}
            {!compact &&
              f.evidence?.map((e, j) => (
                <div key={j} className={`evidence ${e.hidden ? 'hidden-text' : ''}`}>
                  {e.span && onEvidence ? (
                    <button className="btn link" style={{ fontFamily: 'var(--mono)', fontSize: 12, textAlign: 'left' }} onClick={() => onEvidence(e.span!.start, e.span!.end)}>
                      {e.text}
                    </button>
                  ) : (
                    e.text
                  )}
                </div>
              ))}
          </div>
        ))}
    </div>
  );
}

export function ErrorBox({ error }: { error?: PlainError | string }) {
  if (!error) return null;
  const e = typeof error === 'string' ? { title: 'Something went wrong', message: error } : error;
  return (
    <div className="flag" role="alert">
      <h4>{e.title}</h4>
      <p>{e.message}</p>
    </div>
  );
}

export function ConnectButton({ compact }: { compact?: boolean }) {
  const { wallet, network, role } = useApp();
  const [open, setOpen] = useState(false);
  if (wallet.account)
    return (
      <div className="row">
        <span className="identity" title={wallet.account}>
          <span className="seal" style={{ background: role === 'owner' ? 'var(--accent)' : role === 'guardian' ? 'var(--amber)' : role === 'agent' ? 'var(--ink)' : 'var(--ink-3)' }}>
            {role === 'owner' ? 'OW' : role === 'guardian' ? 'GD' : role === 'agent' ? 'AG' : 'VW'}
          </span>
          {shortAddr(wallet.account)} <span className="muted tiny">{role}</span>
        </span>
        {!compact && (
          <button className="btn ghost small" onClick={wallet.disconnect}>
            Disconnect
          </button>
        )}
      </div>
    );
  return (
    <div className="row" style={{ position: 'relative' }}>
      <button className="btn small" onClick={() => (wallet.providers.length > 1 ? setOpen(!open) : wallet.connect())} disabled={wallet.connecting} aria-expanded={open}>
        <Icon.Wallet /> {wallet.connecting ? 'Connecting…' : 'Connect wallet'}
      </button>
      {network === 'local' && (
        <button className="btn ghost small" onClick={wallet.connectSandbox} title="Anvil's public dev account 0, which owns the local demo treasury">
          Use sandbox owner
        </button>
      )}
      {open && (
        <div className="card card-pad" style={{ position: 'absolute', top: 46, right: 0, zIndex: 40, minWidth: 220 }}>
          {wallet.providers.map((p) => (
            <button key={p.info.uuid} className="btn ghost small" style={{ width: '100%', justifyContent: 'flex-start', marginBottom: 6 }} onClick={() => { setOpen(false); wallet.connect(p); }}>
              {p.info.icon && <img src={p.info.icon} alt="" width={18} height={18} />} {p.info.name}
            </button>
          ))}
        </div>
      )}
      {wallet.error && <span className="small" style={{ color: 'var(--oxblood)' }}>{wallet.error}</span>}
    </div>
  );
}

export function TxProgress({ stage, hash, error }: { stage?: string; hash?: string; error?: PlainError }) {
  if (!stage) return null;
  const label: Record<string, string> = {
    simulating: 'Checking against the contract…',
    signing: 'Waiting for signature…',
    submitted: 'Submitted, waiting for confirmation…',
    confirmed: 'Confirmed on-chain',
    failed: 'Failed',
  };
  return (
    <div className="row small" aria-live="polite">
      {stage === 'confirmed' ? <span className="pill ok">Confirmed</span> : stage === 'failed' ? <span className="pill bad">Failed</span> : <Icon.Spinner />}
      <span>{label[stage] ?? stage}</span>
      <Tx h={hash} />
      {error && <ErrorBox error={error} />}
    </div>
  );
}

export function Countdown({ to }: { to: number }) {
  const ms = to * 1000 - Date.now();
  if (ms <= 0) return <span className="pill bad">expired</span>;
  const d = Math.floor(ms / 86400000);
  const h = Math.floor((ms % 86400000) / 3600000);
  return (
    <span className="num">
      {d}d {h}h
    </span>
  );
}

export function download(name: string, data: string | Uint8Array, type = 'text/csv') {
  const blob = new Blob([typeof data === 'string' ? data : data.slice().buffer], { type });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}
