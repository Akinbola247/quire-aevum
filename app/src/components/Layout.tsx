import { useEffect, useState, type ReactNode } from 'react';
import { Link, NavLink, useLocation } from 'react-router-dom';
import { useApp } from '../state/app';
import { Wordmark, QuireMark, StampFilter } from './Logo';
import { Icon } from './Icons';
import { ConnectButton, Addr } from './ui';

function Toasts() {
  const app = useApp();
  return (
    <div className="toast-wrap" aria-live="polite">
      {app.toasts.map((t) => (
        <div key={t.id} className={`toast ${t.kind}`}>
          {t.text}{' '}
          {t.link && (
            <a href={t.link} target="_blank" rel="noreferrer">
              View on explorer
            </a>
          )}
        </div>
      ))}
    </div>
  );
}

export function SiteFooter() {
  return (
    <footer className="site-foot">
      <div className="site-inner spread">
        <span className="row">
          <QuireMark size={26} />
          <span className="small muted">Quire · built for the QDay Aevum Builder Challenge #1 · testnet only, no real funds.</span>
        </span>
        <nav className="row small" aria-label="Footer">
          <Link to="/desk">Desk</Link>
          <Link to="/vendors">Vendors</Link>
          <Link to="/docs">Docs</Link>
          <a href="https://github.com/Akinbola247/quire-aevum" target="_blank" rel="noreferrer">
            Source
          </a>
        </nav>
      </div>
    </footer>
  );
}

/** Marketing / documentation pages: top navigation, no sidebar. */
export function SiteLayout({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const loc = useLocation();
  useEffect(() => setOpen(false), [loc.pathname]);
  return (
    <>
      <StampFilter />
      <a href="#main" className="sr-only">
        Skip to content
      </a>
      <header className="site-head">
        <div className="site-inner spread">
          <Link to="/" style={{ textDecoration: 'none' }} aria-label="Quire home">
            <Wordmark />
          </Link>
          <button className="btn ghost small site-menu" onClick={() => setOpen(!open)} aria-expanded={open} aria-controls="sitenav">
            <Icon.Menu /> Menu
          </button>
          <nav id="sitenav" className={`site-nav ${open ? 'open' : ''}`} aria-label="Site">
            <a href="#/" onClick={(e) => { e.preventDefault(); document.getElementById('how')?.scrollIntoView({ behavior: 'smooth' }); }}>
              How it works
            </a>
            <NavLink to="/vendors">Vendors</NavLink>
            <NavLink to="/docs">Docs</NavLink>
            <NavLink to="/desk" className="btn small accent">
              Open the desk
            </NavLink>
          </nav>
        </div>
      </header>
      <main id="main" className="site-main">
        {children}
      </main>
      <SiteFooter />
      <Toasts />
    </>
  );
}

/** Application pages: sidebar navigation + wallet bar. */
export function Layout({ children }: { children: ReactNode }) {
  const app = useApp();
  const [open, setOpen] = useState(false);
  const loc = useLocation();
  useEffect(() => setOpen(false), [loc.pathname]);
  const pending = app.treasury?.batches.filter((b) => b.status === 'Staged' || b.status === 'Approved').length ?? 0;
  const flagged = app.lines.filter((l) => !l.included && l.flags.some((f) => f.severity === 'block')).length;
  const links: { to: string; label: string; icon: ReactNode; badge?: number }[] = [
    { to: '/desk', label: 'Desk', icon: <Icon.Desk /> },
    { to: '/inbox', label: 'Inbox', icon: <Icon.Inbox />, badge: app.inbox.length || undefined },
    { to: '/review', label: 'Review', icon: <Icon.Review />, badge: flagged || undefined },
    { to: '/approve', label: 'Approve', icon: <Icon.Approve />, badge: pending || undefined },
    { to: '/settlement', label: 'Settlement', icon: <Icon.Settle /> },
    { to: '/reconcile', label: 'Reconcile', icon: <Icon.Reconcile /> },
    { to: '/mandates', label: 'Mandates', icon: <Icon.Key /> },
    { to: '/vendors', label: 'Vendors', icon: <Icon.Shield /> },
    { to: '/audit', label: 'Audit trail', icon: <Icon.Audit /> },
    { to: '/docs', label: 'Docs', icon: <Icon.File /> },
    { to: '/settings', label: 'Settings', icon: <Icon.Settings /> },
  ];
  return (
    <>
      <StampFilter />
      <a href="#main" className="sr-only">
        Skip to content
      </a>
      <div className="mobile-bar">
        <Link to="/" className="row" style={{ textDecoration: 'none', color: 'var(--ink)' }}>
          <QuireMark size={28} />
          <b style={{ fontFamily: 'var(--serif)', fontSize: 22, fontWeight: 400 }}>Quire</b>
        </Link>
        <button className="btn ghost small" onClick={() => setOpen(!open)} aria-expanded={open} aria-controls="sidenav">
          <Icon.Menu /> Menu
        </button>
      </div>
      <div className="shell">
        <aside className={`side ${open ? 'open' : ''}`} id="sidenav">
          <Link to="/" style={{ textDecoration: 'none' }} aria-label="Quire home">
            <Wordmark />
          </Link>
          <nav className="nav" aria-label="Main">
            {links.map((l) => (
              <NavLink key={l.to} to={l.to} className={({ isActive }) => (isActive ? 'active' : '')}>
                {l.icon}
                <span>{l.label}</span>
                {l.badge ? <span className="badge">{l.badge}</span> : <span />}
              </NavLink>
            ))}
          </nav>
          <div className="side-foot">
            <div className="stack" style={{ gap: 4 }}>
              <span className="eyebrow">Network</span>
              <span className="row small">
                <span className={`dot ${app.loading ? 'live' : ''}`} style={{ color: app.loadError ? 'var(--oxblood)' : 'var(--accent)' }} />
                {app.network === 'aevum' ? 'QDay Aevum testnet · 44005' : 'Local sandbox · 31337'}
              </span>
              {app.treasuryAddress && <Addr a={app.treasuryAddress} label="Treasury" />}
            </div>
            <p className="tiny muted" style={{ margin: 0 }}>
              Documents are read on this device. Nothing is uploaded.
            </p>
          </div>
        </aside>
        {open && <div onClick={() => setOpen(false)} style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,.25)', zIndex: 25 }} aria-hidden="true" />}
        <main className="main" id="main">
          <div className="topbar no-print">
            <span className="tiny muted">
              {app.treasury ? (
                <>
                  {app.deployment?.treasury?.address?.toLowerCase() === app.treasuryAddress?.toLowerCase() ? app.deployment.treasury.organisation : 'Your treasury'} · balance{' '}
                  <span className="num">{(Number(app.treasury.balance) / 1e6).toFixed(6)} tUSD8</span>
                  {app.treasury.paused && (
                    <span className="pill bad" style={{ marginLeft: 8 }}>
                      PAUSED
                    </span>
                  )}
                </>
              ) : app.loading ? (
                'Reading the treasury from the chain…'
              ) : app.loadError ? (
                <span style={{ color: 'var(--oxblood)' }}>{app.loadError}</span>
              ) : !app.deployment ? (
                'No deployment on this network yet: document checks still work offline.'
              ) : null}
            </span>
            <ConnectButton />
          </div>
          {children}
        </main>
      </div>
      <Toasts />
    </>
  );
}
