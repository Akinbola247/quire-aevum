import { useNavigate, Link } from 'react-router-dom';
import { useApp } from '../state/app';
import { Amount, Addr, Countdown, Stamp } from '../components/ui';
import { Icon } from '../components/Icons';
import { OwnTreasury } from './OwnTreasury';
import { formatCents, unitsToCents } from '../lib/money';

export function Desk() {
  const app = useApp();
  const nav = useNavigate();
  const t = app.treasury;
  const m = app.activeMandate;
  const pending = t?.batches.filter((b) => b.status === 'Staged' || b.status === 'Approved') ?? [];
  const isDemo = app.deployment?.treasury?.address?.toLowerCase() === app.treasuryAddress?.toLowerCase();
  const usedLeaves = t ? t.events.filter((e) => e.eventName === 'PQKeyConsumed' && (e.args as any).epoch === t.pq.epoch).length : 0;

  const startSample = async () => {
    nav('/inbox');
    if (!app.inbox.length) await app.loadSamples();
  };

  return (
    <div className="stack" style={{ gap: 28 }}>
      <section className="grid cols-2" style={{ alignItems: 'end' }}>
        <div className="page-head" style={{ marginBottom: 0 }}>
          <span className="eyebrow">Quire · native AI assistant for accounts payable on Aevum</span>
          <h1>
            The model proposes.
            <br />
            The registry disposes.
          </h1>
          <p>
            Quire reads a messy folder of invoices on your device, turns them into a tUSD8 payment batch, and lets an AI agent stage it under a narrow on-chain mandate. Every payee comes from its ERC-8004 identity, never from
            the document. You approve once; big batches also need a post-quantum co-signature. Then Quire reconciles what settled against your books.
          </p>
          <div className="row">
            <button className="btn accent" onClick={startSample}>
              <Icon.Inbox /> Open the sample inbox
            </button>
            <Link className="btn ghost" to="/review">
              Go to review
            </Link>
          </div>
        </div>
        <ol className="steps card card-pad ruled" aria-label="How a payment run works">
          <li>
            <div>
              <b>Read.</b> PDFs, phone photos (OCR), e-mails with attachments, spreadsheets, Word and CSV, parsed in the browser. An on-device model (WebLLM) or the rules engine proposes the fields.
            </div>
          </li>
          <li>
            <div>
              <b>Check.</b> Hidden instructions to the AI, look-alike senders, changed payment details, duplicates, credit notes, and amounts out of line with the vendor's on-chain history.
            </div>
          </li>
          <li>
            <div>
              <b>Stage, approve, settle.</b> The agent's session key can only stage. You sign one EIP-712 approval; large batches add a WOTS signature. Settlement writes reputation back to ERC-8004.
            </div>
          </li>
          <li>
            <div>
              <b>Reconcile.</b> On-chain settlements against your ledger export, discrepancies in plain words, Xero and QuickBooks files out.
            </div>
          </li>
        </ol>
      </section>

      {!app.deployment && (
        <div className="callout">
          <h3>Contracts are not deployed on this network yet</h3>
          <p className="small">Switch to the local sandbox in Settings, or come back once the Aevum deployment is live. Inbox reading and every document check still work offline.</p>
        </div>
      )}

      {t && (
        <section className="stack">
          <div className="spread">
            <h2>{isDemo ? app.deployment.treasury.organisation : 'Your treasury'}</h2>
            <Addr a={t.address} label="TreasuryDiamond" />
          </div>
          <div className="grid cols-4">
            <div className="stat accent">
              <div className="k">Treasury balance</div>
              <div className="v">
                <Amount units={t.balance} />
              </div>
            </div>
            <div className="stat">
              <div className="k">Settled through Quire</div>
              <div className="v">
                <Amount units={t.totalSettled} />
              </div>
            </div>
            <div className="stat">
              <div className="k">Payments settled</div>
              <div className="v">{t.paymentsSettled.toString()}</div>
            </div>
            <div className={`stat ${pending.length ? 'warn' : ''}`}>
              <div className="k">Waiting for approval</div>
              <div className="v">{pending.length}</div>
            </div>
          </div>
          <div className="grid cols-3">
            <div className="card card-pad">
              <span className="eyebrow">Agent mandate</span>
              {m ? (
                <div className="stack small" style={{ marginTop: 8, gap: 6 }}>
                  <div className="spread">
                    <span>Session key</span>
                    <Addr a={m.key} />
                  </div>
                  <div className="spread">
                    <span>ERC-8004 identity</span>
                    <span className="num">agent #{m.agentId.toString()}</span>
                  </div>
                  <div className="spread">
                    <span>Per payment / per 24h</span>
                    <span className="num">
                      {formatCents(unitsToCents(m.perTxCap))} / {formatCents(unitsToCents(m.dailyCap))}
                    </span>
                  </div>
                  <div className="spread">
                    <span>Allowlisted vendors</span>
                    <span className="num">{m.payees.length}</span>
                  </div>
                  <div className="spread">
                    <span>Expires in</span>
                    <Countdown to={Number(m.expiry)} />
                  </div>
                  <Link to="/mandates" className="small">
                    Manage or revoke
                  </Link>
                </div>
              ) : (
                <p className="small muted" style={{ marginTop: 8 }}>
                  No live mandate. The agent cannot stage anything.
                </p>
              )}
            </div>
            <div className="card card-pad">
              <span className="eyebrow">Post-quantum co-signing</span>
              <div className="stack small" style={{ marginTop: 8, gap: 6 }}>
                <div className="spread">
                  <span>Required from</span>
                  <span className="num">{t.pq.threshold ? formatCents(unitsToCents(t.pq.threshold)) : 'off'}</span>
                </div>
                <div className="spread">
                  <span>One-time keys used</span>
                  <span className="num">
                    {usedLeaves} / {t.pq.depth ? 2 ** t.pq.depth : 0}
                  </span>
                </div>
                <div className="spread">
                  <span>Root</span>
                  <span className="hash">{t.pq.root.slice(0, 10)}…</span>
                </div>
                <p className="tiny muted" style={{ margin: 0 }}>
                  Winternitz signatures are hash-based: a quantum computer that breaks ECDSA still cannot forge them. Upgrades, owner changes and new mandates need one too.
                </p>
              </div>
            </div>
            <div className="card card-pad">
              <span className="eyebrow">What you can do here</span>
              <div className="stack small" style={{ marginTop: 8 }}>
                {app.role === 'owner' ? (
                  <p>You are the treasury owner: you approve batches and hold the post-quantum key file.</p>
                ) : app.role === 'guardian' ? (
                  <p>You are the guardian: you can pause the treasury and revoke agent keys instantly, but never move funds.</p>
                ) : (
                  <p>
                    You are viewing. Run the inbox, see every check, and dry-run the agent's proposal against the live contract (no wallet, no gas). {isDemo && app.network === 'aevum' ? 'To stage and pay yourself, open your own treasury below.' : ''}
                  </p>
                )}
                {pending.length > 0 && (
                  <div className="row">
                    <Stamp kind="held">{pending.length} pending</Stamp>
                    <Link to="/approve">Review the pending batch</Link>
                  </div>
                )}
              </div>
            </div>
          </div>
        </section>
      )}

      <OwnTreasury />
    </div>
  );
}
