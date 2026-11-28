# DoraHacks submission: Quire (ready to paste)

**Project name:** Quire

**Tagline (one line):** The model proposes. The registry disposes. AI accounts payable on Aevum that pays only verified on-chain identities.

**Track:** Native AI Assistants

**Links**
- Live app: https://akinbola247.github.io/quire-aevum/ (multipage; start at `/#/` or jump to `/#/inbox`)
- Repository: https://github.com/Akinbola247/quire-aevum
- Demo video: `demo/local/quire-walkthrough.webm` in the repository (Playwright recording of the full flow) — upload the same file to YouTube/Loom before submitting and paste that link here
- Docker: `docker compose up --build` → http://localhost:8080 (local Aevum stand-in, no secrets)

**Short description (≈ 100 words)**
Quire is an AP desk with an AI clerk that reads messy invoices (PDF, scans and phone photos via OCR, e-mails with attachments, Excel, Word, CSV) entirely in the browser with an on-device model, then stages tUSD8 payment batches under a narrow on-chain mandate. The payee always comes from the vendor's ERC-8004 identity, never from the document, so hidden prompt injections and "we changed banks" e-mails fail by construction. A human approves with one EIP-712 signature; large batches add a hash-based post-quantum co-signature. Settlements are reconciled against the ERP ledger with plain-language discrepancies and Xero/QuickBooks exports.

**Problem**
Invoice-redirection fraud, duplicate bills and mistyped amounts are the everyday leaks of payables. AI assistants speed up AP clerks but add a new attack surface: the document can talk to the model. An assistant must be able to read anything yet be unable to move money on its own say-so.

**Solution and how it works**
1. Ingest and extract on-device (pdf.js, tesseract.js, postal-mime, SheetJS, mammoth; WebLLM Qwen2.5-1.5B with JSON-schema output, or a rules engine; every value grounded in the visible text).
2. Checks: hidden text and injected instructions (with evidence), look-alike senders, confirmation of payee vs the ERC-8004 wallet, duplicates (file, content and on-chain invoice key), credit notes, amount anomalies vs the vendor's on-chain history, caps.
3. The agent's session key stages the batch on a TreasuryDiamond (EIP-2535): caps, rolling 24h cap, expiry, allowlist of vendor agent ids, idempotency; ERC-4337 path through the QDay bundler.
4. The owner signs one EIP-712 approval; at or above the threshold the browser adds a Winternitz one-time signature verified in Solidity; execution re-resolves every payee and pays tUSD8 with the invoice reference in `PaymentSettled`.
5. Reconciliation against the ledger export; Xero statement and bills, QuickBooks bank CSV, audit CSV and PDF; per-payment remittance PDFs.

**QDay infrastructure used**
- Aevum testnet (chain 44005), tUSD8 (EIP-2612 permit deposits), the Aevum explorer (Blockscout) API for event history, source verification on the explorer.
- ERC-8004: reference Identity, Reputation and Validation registries deployed on Aevum (no canonical deployment existed) and used in depth: payee resolution, agent identity bound to the session key, reputation write-back per settlement (vendor history), validation request per batch answered on approval/rejection (agent track record).
- Smart account: the treasury is an EIP-2535 diamond with an ERC-4337 v0.7 account facet using the canonical EntryPoint and the QDay bundler.
- Post-quantum: hash-based WOTS co-signatures gate large batches, upgrades, ownership, new mandates and large withdrawals.

**Safety**
Least privilege (stage-only session key, allowlist, per-payment and 24h caps, max lines, expiry), instant revocation by owner or guardian that also kills staged batches, agent self-revocation, pause, EIP-712 approvals bound to the exact lines hash, one-time PQ keys burned on-chain, idempotent invoice keys, all invoice data stays on the device, every step is an on-chain event shown in the audit trail.

**Technical quality**
Foundry suite of 90 tests (unit, fuzz at 512 runs, 5 invariants at 128x48, TS↔Solidity WOTS cross-check vector), gas report, vitest suite running extraction and risk checks on the real sample files (including OCR) and the reconciliation engine, Playwright end-to-end flow. Shanghai target after probing Aevum (no TSTORE/MCOPY), storage reentrancy guard, CEI, SafeERC20, custom errors mapped to plain language, retries and confirmation tracking in the client.

**Business model and roadmap**
Per-organisation subscription for SMB AP teams plus a per-settled-payment fee; vendors onboard free and become payable by every Quire treasury. Roadmap: Dec review and vendor self-onboarding, Jan canonical ERC-8004 + paymaster + accounting API sync + multi-approver policies, Feb mainnet at 1:1 settlement.

**Team:** Akinbola247

**Contract addresses and transaction hashes:** see README sections 7 (addresses with explorer links) and "Live demo transactions".
