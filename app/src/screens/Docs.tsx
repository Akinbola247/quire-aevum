import { useEffect } from 'react';
import { useLocation } from 'react-router-dom';
import { useApp } from '../state/app';
import { addrLink } from '../lib/chain/chains';

function ArchitectureDiagram() {
  const box = (x: number, y: number, w: number, h: number, title: string, sub: string, accent = false) => (
    <g>
      <rect x={x} y={y} width={w} height={h} rx="3" fill={accent ? '#1f4d3a' : '#fbf8f1'} stroke="#1c1a16" strokeWidth="1.2" />
      <text x={x + 12} y={y + 22} fontFamily="Libre Caslon Display, Georgia, serif" fontSize="16" fill={accent ? '#f3eee3' : '#1c1a16'}>
        {title}
      </text>
      {sub.split('\n').map((l, i) => (
        <text key={i} x={x + 12} y={y + 42 + i * 15} fontFamily="Schibsted Grotesk, sans-serif" fontSize="11.5" fill={accent ? '#dfe7dc' : '#4a463d'}>
          {l}
        </text>
      ))}
    </g>
  );
  const arrow = (x1: number, y1: number, x2: number, y2: number, label?: string) => (
    <g>
      <line x1={x1} y1={y1} x2={x2} y2={y2} stroke="#1c1a16" strokeWidth="1.2" markerEnd="url(#ah)" />
      {label && (
        <text x={(x1 + x2) / 2 + 4} y={(y1 + y2) / 2 - 4} fontFamily="IBM Plex Mono, monospace" fontSize="10.5" fill="#6f695c">
          {label}
        </text>
      )}
    </g>
  );
  return (
    <svg viewBox="0 0 980 470" role="img" aria-label="Quire architecture: browser, treasury diamond, ERC-8004 registries, tUSD8" style={{ width: '100%', height: 'auto', background: '#f3eee3', border: '1px solid #d6cbb5' }}>
      <defs>
        <marker id="ah" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto">
          <path d="M0 0 L10 5 L0 10z" fill="#1c1a16" />
        </marker>
      </defs>
      <text x="20" y="28" fontFamily="Schibsted Grotesk" fontSize="11" letterSpacing="2" fill="#6f695c">
        YOUR BROWSER (NOTHING UPLOADED)
      </text>
      {box(20, 40, 200, 92, 'Ingest', 'pdf.js · tesseract.js OCR\npostal-mime · SheetJS · mammoth')}
      {box(240, 40, 200, 92, 'Extract', 'WebLLM (Qwen2.5 1.5B, WebGPU)\nor rules engine · grounding')}
      {box(460, 40, 210, 92, 'Check', 'injection · hidden text · look-alike\npayee · duplicates · credit notes\nhistory anomaly · caps')}
      {box(690, 40, 270, 92, 'Keys', 'agent session key (scoped)\nowner wallet (EIP-712)\nWOTS key file (post-quantum)')}
      {arrow(220, 86, 240, 86)}
      {arrow(440, 86, 460, 86)}
      <text x="20" y="178" fontFamily="Schibsted Grotesk" fontSize="11" letterSpacing="2" fill="#6f695c">
        AEVUM TESTNET (CHAIN 44005)
      </text>
      {box(240, 190, 500, 140, 'TreasuryDiamond (EIP-2535)', 'MandateFacet · BatchFacet · LedgerFacet · PQApprovalFacet\nAccountFacet (ERC-4337 v0.7) · PauseFacet · Ownership · Cut · Loupe\n\nstage (agent) → approve (owner, EIP-712) → [WOTS co-sign] → execute', true)}
      {box(20, 360, 290, 92, 'ERC-8004 Identity', 'payee wallet = getAgentWallet(id)\nagent key = wallet of the agent identity')}
      {box(330, 360, 300, 92, 'ERC-8004 Reputation · Validation', 'feedback per settlement (history)\nvalidation request per batch, answered\nby the treasury on approve / reject')}
      {box(650, 360, 310, 92, 'tUSD8 (EIP-2612)', 'depositWithPermit in · SafeERC20 out\nPaymentSettled(batch, invoiceHash, ref)')}
      {box(780, 190, 180, 140, 'QDay bundler', 'EntryPoint v0.7\nagent stages gasless\nvia stageBatchFor')}
      {arrow(565, 132, 490, 190, 'stage / approve / execute')}
      {arrow(825, 132, 860, 190, 'UserOp')}
      {arrow(780, 260, 740, 260)}
      {arrow(330, 330, 200, 360)}
      {arrow(490, 330, 480, 360)}
      {arrow(650, 330, 760, 360)}
    </svg>
  );
}

export function Docs() {
  const app = useApp();
  const { hash } = useLocation();
  useEffect(() => {
    const id = hash.split('#')[2];
    if (id) document.getElementById(id)?.scrollIntoView();
  }, [hash]);
  const d = app.deployment;
  const C = d?.contracts ?? {};
  const rows: [string, string | undefined, string][] = [
    ['TreasuryFactory', C.treasuryFactory, 'Deploys one TreasuryDiamond per organisation'],
    ['Demo TreasuryDiamond', d?.treasury?.address, `${d?.treasury?.organisation ?? ''} (fictional)`],
    ['ERC-8004 IdentityRegistry', C.identityRegistry, 'Reference implementation v2.0.0 behind ERC-1967 proxy'],
    ['ERC-8004 ReputationRegistry', C.reputationRegistry, 'Reference implementation v2.0.0'],
    ['ERC-8004 ValidationRegistry', C.validationRegistry, 'Reference implementation v2.0.0'],
    ['DiamondCutFacet', C.diamondCutFacet, 'EIP-2535 upgrades, PQ-gated'],
    ['DiamondLoupeFacet', C.diamondLoupeFacet, 'Introspection, ERC-165'],
    ['OwnershipFacet', C.ownershipFacet, 'ERC-173, two-step, PQ-gated'],
    ['PauseFacet', C.pauseFacet, 'Guardian brake'],
    ['MandateFacet', C.mandateFacet, 'Session keys, caps, allowlist, revoke'],
    ['BatchFacet', C.batchFacet, 'Stage / approve / execute / reject'],
    ['LedgerFacet', C.ledgerFacet, 'Invoice keys, permit deposits, views'],
    ['PQApprovalFacet', C.pqApprovalFacet, 'WOTS verification, one-time keys'],
    ['AccountFacet', C.accountFacet, 'ERC-4337 v0.7 validateUserOp'],
    ['tUSD8', C.token, '6 decimals, EIP-2612'],
    ['EntryPoint v0.7', C.entryPoint, 'Canonical'],
  ];
  return (
    <div className="site-inner" style={{ paddingTop: 36 }}>
      <div className="docs-grid">
        <nav aria-label="Docs sections">
          {[
            ['overview', 'Overview'],
            ['architecture', 'Architecture'],
            ['contracts', 'Contracts'],
            ['erc8004', 'ERC-8004 integration'],
            ['flow', 'Core workflow'],
            ['pq', 'Post-quantum approvals'],
            ['reproduce', 'Reproduce'],
            ['constraints', 'Known constraints'],
            ['roadmap', 'Roadmap'],
          ].map(([id, l]) => (
            <a key={id} href={`#/docs#${id}`} onClick={(e) => { e.preventDefault(); document.getElementById(id)?.scrollIntoView({ behavior: 'smooth' }); }}>
              {l}
            </a>
          ))}
        </nav>
        <article>
          <section id="overview">
            <span className="eyebrow">Documentation</span>
            <h1 style={{ marginTop: 8 }}>How Quire works</h1>
            <p className="lede" style={{ marginTop: 12 }}>
              A native AI assistant for accounts payable on QDay Aevum. It reads invoices on-device, stages tUSD8 batches under an ERC-8004-bound session key, pays only registered vendor wallets after human approval (and a
              post-quantum co-signature for large batches), and reconciles settlements against your ledger. The full README, with tests and transaction hashes, is in the repository.
            </p>
          </section>
          <section id="architecture">
            <h2>Architecture</h2>
            <ArchitectureDiagram />
          </section>
          <section id="contracts">
            <h2>Contracts on {app.network === 'aevum' ? 'Aevum testnet' : 'the local sandbox'}</h2>
            {!d ? (
              <p>No deployment published for this network yet.</p>
            ) : (
              <div className="table-wrap">
                <table className="ledger">
                  <thead>
                    <tr>
                      <th>Contract</th>
                      <th>Address</th>
                      <th>Role</th>
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map(([n, a, r]) => (
                      <tr key={n}>
                        <td>{n}</td>
                        <td className="mono small" style={{ wordBreak: 'break-all' }}>
                          {a ? addrLink(app.chainId, a) ? <a href={addrLink(app.chainId, a)} target="_blank" rel="noreferrer">{a}</a> : a : '—'}
                        </td>
                        <td className="small">{r}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            <p className="small muted">Aevum runs cdk-erigon without Cancun opcodes (TSTORE and MCOPY are rejected), so everything is compiled for Shanghai and the reentrancy guard uses storage.</p>
          </section>
          <section id="erc8004">
            <h2>ERC-8004 integration</h2>
            <p>No canonical ERC-8004 deployment exists on Aevum (the 0x8004… addresses have no code), so Quire deploys the reference contracts from erc-8004/erc-8004-contracts unchanged behind ERC-1967 proxies, and uses all three:</p>
            <ul>
              <li>
                <b>Identity.</b> Vendors register themselves with an on-chain registration file (data URI). The contract resolves every payee with <code>getAgentWallet(agentId)</code> at staging and again at execution. The
                treasury mints its own AI agent identity and binds the session key as that identity's <code>agentWallet</code> (EIP-712 proof by the key); unbinding disarms the key.
              </li>
              <li>
                <b>Reputation.</b> After each settlement the treasury calls <code>giveFeedback(vendorId, amount, 6, "quire.settled", "tUSD8", …, invoiceHash)</code>. <code>getSummary</code> then gives the vendor's payment history,
                which drives the amount-anomaly check.
              </li>
              <li>
                <b>Validation.</b> Each staged batch opens <code>validationRequest(treasury, agentId, uri, hash)</code>; the treasury answers 100 on approval, 0 on rejection, 50 if the agent withdraws, building an on-chain track
                record of the agent's proposals.
              </li>
            </ul>
            <pre>{`// the model proposes...
const line = { payeeAgentId: vendor.agentId, amount, invoiceHash, ref };   // no address!
await treasury.write.stageBatch([[line], uri], { account: agentSessionKey });
// ...the registry disposes (BatchFacet._stage)
address payee = identity.getAgentWallet(l.payeeAgentId);
if (!payeeAllowed[mandateId][l.payeeAgentId]) revert PayeeNotAllowed(i, l.payeeAgentId);`}</pre>
          </section>
          <section id="flow">
            <h2>Core workflow</h2>
            <ol>
              <li>Inbox: files are parsed locally; the invoice inside an e-mail is taken from its attachment; hidden text is separated from visible text.</li>
              <li>Extraction: rules engine, on-device WebLLM, or your endpoint. Model output is grounded: values not present in the visible text are discarded.</li>
              <li>Checks: vendor resolution (tax ID, domain, name) against ERC-8004, look-alike detection, confirmation of payee, duplicates (file hash, content fingerprint, on-chain invoice key), credit notes, history, caps.</li>
              <li>Stage: the agent key calls <code>stageBatch</code> (or <code>stageBatchFor</code> through the ERC-4337 EntryPoint). Mandate, allowlist, caps and idempotency are enforced.</li>
              <li>Approve: the owner signs <code>ApproveBatch(batchId, linesHash, total, deadline)</code>; at or above the threshold a WOTS co-signature is attached; anyone may submit.</li>
              <li>Execute: mandate re-checked (revocation kills pending batches), payees re-resolved (wallet changes revert), tUSD8 transferred, PaymentSettled emitted, ERC-8004 write-backs.</li>
              <li>Reconcile: settlement events vs the ERP export; exports for Xero, QuickBooks and auditors.</li>
            </ol>
          </section>
          <section id="pq">
            <h2>Post-quantum approvals</h2>
            <p>
              Winternitz one-time signatures (w = 16, 67 keccak256 hash chains, tweaked per key, chain and step) under a Merkle root of 64 one-time keys. Verification in Solidity costs about 200k gas; each leaf is marked used on-chain. The
              browser implementation is cross-checked byte for byte against the Solidity verifier with a shared test vector.
            </p>
            <p>PQ gates: batches at or above the threshold, diamond upgrades, ownership transfer, new mandates, adding payees, weakening the threshold, large withdrawals, and rotating the key tree itself.</p>
          </section>
          <section id="reproduce">
            <h2>Reproduce</h2>
            <pre>{`git clone https://github.com/Akinbola247/quire-aevum && cd quire-aevum
git submodule update --init --recursive
# contracts
cd contracts && forge test            # unit, fuzz, invariant, TS<->Solidity WOTS vector
# local sandbox (anvil + real EntryPoint bytecode + deploy + seed), no secrets
cd .. && scripts/local-up.sh
cd app && npm ci && VITE_NETWORK=local npm run dev
# or everything in Docker
docker compose up --build             # http://localhost:8080`}</pre>
          </section>
          <section id="constraints">
            <h2>Known constraints</h2>
            <ul>
              <li>Testnet scale: the tUSD8 faucet drips 1 tUSD8 per day, so 1 invoice cent settles as 1 base unit (10⁻⁶ tUSD8). The scale is one setting and is 1:1 on mainnet.</li>
              <li>The Aevum RPC limits log queries to 1,000 blocks; history is read from the explorer API, with an RPC fallback for recent blocks.</li>
              <li>The on-device model needs WebGPU and a one-time download of about 1 GB; without it the rules engine is used.</li>
              <li>The demo vendors, invoices and company are fictional; the ERC-8004 registries are Quire-operated reference deployments until a canonical deployment exists on Aevum.</li>
            </ul>
          </section>
          <section id="roadmap">
            <h2>Roadmap to mainnet</h2>
            <ul>
              <li>December: external review of the facets; vendor self-onboarding page that registers the ERC-8004 identity and proves wallet control.</li>
              <li>January: switch to canonical ERC-8004 registries if deployed on QDay; paymaster-sponsored agent operations; Xero and QuickBooks API connectors (read-only ledger sync).</li>
              <li>February: mainnet launch with 1:1 settlement, multi-approver policies (2-of-3 with one PQ signer), per-vendor caps and scheduled payment runs.</li>
              <li>Business model: SaaS per organisation for SMB AP teams plus a small per-settled-payment fee; free reconciliation exports.</li>
            </ul>
          </section>
        </article>
      </div>
    </div>
  );
}
