// Hand-drawn line icon set (24px grid, 1.6 stroke). No emoji anywhere.
import type { ReactNode } from 'react';

const I = ({ children, label, className = 'icon' }: { children: ReactNode; label?: string; className?: string }) => (
  <svg viewBox="0 0 24 24" className={className} aria-hidden={label ? undefined : true} role={label ? 'img' : undefined} aria-label={label}>
    {children}
  </svg>
);

export const Icon = {
  Desk: (p: { label?: string }) => (
    <I {...p}>
      <path d="M3 9h18M5 9v10M19 9v10M8 5h8l2 4H6z" />
    </I>
  ),
  Inbox: (p: { label?: string }) => (
    <I {...p}>
      <path d="M3 13l2.5-7h13L21 13v6H3z" />
      <path d="M3 13h5l1.5 2.5h5L16 13h5" />
    </I>
  ),
  Review: (p: { label?: string }) => (
    <I {...p}>
      <path d="M6 3h9l4 4v14H6z" />
      <path d="M9 11h7M9 15h7M9 7h3" />
    </I>
  ),
  Approve: (p: { label?: string }) => (
    <I {...p}>
      <path d="M4 20h16" />
      <path d="M8 16l-1-4h10l-1 4z" />
      <path d="M10 12V8a2 2 0 1 1 4 0v4" />
    </I>
  ),
  Settle: (p: { label?: string }) => (
    <I {...p}>
      <path d="M4 7h13l-3-3M20 17H7l3 3" />
    </I>
  ),
  Reconcile: (p: { label?: string }) => (
    <I {...p}>
      <path d="M4 5h7v14H4zM13 5h7v14h-7z" />
      <path d="M6.5 9h2M6.5 13h2M15.5 9h2M15.5 13h2" />
    </I>
  ),
  Key: (p: { label?: string }) => (
    <I {...p}>
      <circle cx="8" cy="15" r="4" />
      <path d="M11 12l9-9M17 6l2 2M15 8l2 2" />
    </I>
  ),
  Audit: (p: { label?: string }) => (
    <I {...p}>
      <path d="M5 4h14v16H5z" />
      <path d="M8 8h8M8 12h8M8 16h5" />
    </I>
  ),
  Settings: (p: { label?: string }) => (
    <I {...p}>
      <path d="M4 7h10M18 7h2M4 17h4M12 17h8" />
      <circle cx="16" cy="7" r="2" />
      <circle cx="10" cy="17" r="2" />
    </I>
  ),
  Shield: (p: { label?: string }) => (
    <I {...p}>
      <path d="M12 3l7 3v5c0 5-3 8-7 10-4-2-7-5-7-10V6z" />
    </I>
  ),
  Check: (p: { label?: string }) => (
    <I {...p}>
      <path d="M5 12.5l4.5 4.5L19 7.5" />
    </I>
  ),
  X: (p: { label?: string }) => (
    <I {...p}>
      <path d="M6 6l12 12M18 6L6 18" />
    </I>
  ),
  Alert: (p: { label?: string }) => (
    <I {...p}>
      <path d="M12 4l9 16H3z" />
      <path d="M12 10v4M12 17v.5" />
    </I>
  ),
  External: (p: { label?: string }) => (
    <I {...p}>
      <path d="M14 4h6v6M20 4l-9 9M18 14v6H4V6h6" />
    </I>
  ),
  File: (p: { label?: string }) => (
    <I {...p}>
      <path d="M6 3h8l4 4v14H6z" />
      <path d="M14 3v4h4" />
    </I>
  ),
  Mail: (p: { label?: string }) => (
    <I {...p}>
      <path d="M3 6h18v12H3z" />
      <path d="M3 6l9 7 9-7" />
    </I>
  ),
  Sheet: (p: { label?: string }) => (
    <I {...p}>
      <path d="M4 4h16v16H4z" />
      <path d="M4 10h16M4 15h16M10 4v16" />
    </I>
  ),
  Image: (p: { label?: string }) => (
    <I {...p}>
      <path d="M4 5h16v14H4z" />
      <path d="M4 16l5-5 4 4 3-3 4 4" />
      <circle cx="15.5" cy="8.5" r="1.3" />
    </I>
  ),
  Upload: (p: { label?: string }) => (
    <I {...p}>
      <path d="M12 16V4M7 9l5-5 5 5M4 20h16" />
    </I>
  ),
  Download: (p: { label?: string }) => (
    <I {...p}>
      <path d="M12 4v12M7 11l5 5 5-5M4 20h16" />
    </I>
  ),
  Wallet: (p: { label?: string }) => (
    <I {...p}>
      <path d="M4 7h15v12H4z" />
      <path d="M4 7l11-3v3M15 13h4" />
    </I>
  ),
  Lock: (p: { label?: string }) => (
    <I {...p}>
      <path d="M6 11h12v9H6z" />
      <path d="M9 11V8a3 3 0 0 1 6 0v3" />
    </I>
  ),
  Atom: (p: { label?: string }) => (
    <I {...p}>
      <ellipse cx="12" cy="12" rx="9" ry="3.6" />
      <ellipse cx="12" cy="12" rx="9" ry="3.6" transform="rotate(60 12 12)" />
      <ellipse cx="12" cy="12" rx="9" ry="3.6" transform="rotate(120 12 12)" />
    </I>
  ),
  Menu: (p: { label?: string }) => (
    <I {...p}>
      <path d="M4 7h16M4 12h16M4 17h16" />
    </I>
  ),
  Spinner: () => (
    <svg viewBox="0 0 24 24" className="icon" aria-hidden="true">
      <circle cx="12" cy="12" r="8" stroke="currentColor" strokeOpacity=".2" strokeWidth="2.4" fill="none" />
      <path d="M12 4a8 8 0 0 1 8 8" stroke="currentColor" strokeWidth="2.4" fill="none" strokeLinecap="round">
        <animateTransform attributeName="transform" type="rotate" from="0 12 12" to="360 12 12" dur="0.9s" repeatCount="indefinite" />
      </path>
    </svg>
  ),
  Chip: (p: { label?: string }) => (
    <I {...p}>
      <path d="M7 7h10v10H7z" />
      <path d="M10 3v4M14 3v4M10 17v4M14 17v4M3 10h4M3 14h4M17 10h4M17 14h4" />
    </I>
  ),
};

export function kindIcon(kind: string) {
  switch (kind) {
    case 'email':
      return <Icon.Mail />;
    case 'xlsx':
    case 'csv':
      return <Icon.Sheet />;
    case 'image':
      return <Icon.Image />;
    default:
      return <Icon.File />;
  }
}
