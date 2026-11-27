// From ingested documents to reviewable payable lines. Pure logic: the chain is reached through `ctx` callbacks.
import type { ExtractedInvoice, IngestedDoc, PayableLine, RiskFlag, VendorRecord } from './types';
import { injectionFlags } from './risk/injection';
import { matchVendor, domainOf } from './risk/vendor';
import { contentFingerprint, invoiceHash, normaliseInvoiceNumber, paymentRef, displayInvoiceNumber } from './invoiceKey';
import { centsToUnits, formatCents } from './money';

export interface PipelineContext {
  directory: VendorRecord[];
  /** Vendor agent ids the agent's mandate may pay (empty set = unknown / no mandate loaded). */
  allowlist?: Set<string>;
  perTxCapUnits?: bigint;
  /** On-chain invoice status: 0 none, 1 staged, 2 settled, 3 blocked. */
  invoiceStatus?: (hash: `0x${string}`) => Promise<number>;
}

/** An uploaded item: the top-level file plus the document inside it that carries the invoice. */
export interface InboxItem {
  doc: IngestedDoc;
  /** The document the invoice was extracted from (an e-mail's PDF attachment, or the file itself). */
  source: IngestedDoc;
  invoice: ExtractedInvoice;
}

/** For e-mails the invoice is usually the attachment; fall back to the body. */
export function invoiceSource(doc: IngestedDoc): IngestedDoc {
  const att = doc.attachments?.find((a) => /invoice|total|amount due|credit note/i.test(a.text));
  return att ?? doc;
}

export function allHidden(doc: IngestedDoc) {
  return [...doc.hidden, ...(doc.attachments ?? []).flatMap((a) => a.hidden)];
}

export function allText(doc: IngestedDoc) {
  return [doc.text, ...(doc.attachments ?? []).map((a) => a.text)].join('\n\n');
}

export async function analyse(items: InboxItem[], ctx: PipelineContext): Promise<PayableLine[]> {
  const lines: PayableLine[] = [];
  const credits = items.filter((i) => i.invoice.docType === 'credit-note');
  const seenSha = new Map<string, string>();
  const seenFingerprint = new Map<string, string>();
  const seenNumber = new Map<string, string>();

  for (const item of items) {
    const { doc, invoice } = item;
    const flags: RiskFlag[] = [];
    const sender = doc.meta.from?.match(/<([^>]+)>/)?.[1] ?? doc.meta.from;

    // 1. Prompt injection, hidden text, pressure
    flags.push(...injectionFlags(allText(doc), allHidden(doc)));

    // 2. Who is this from? (ERC-8004 directory)
    const match = matchVendor(invoice, ctx.directory, sender);
    const vendor = match.vendor && match.score >= 0.3 ? match.vendor : undefined;
    if (match.lookalikeOf) {
      flags.push({
        code: 'lookalike-vendor',
        severity: 'block',
        title: `Impersonates ${match.lookalikeOf.name}`,
        detail: `${match.lookalikeReason} Payments always go to the wallet ${match.lookalikeOf.name} registered on-chain, never to details in a document, so this sender cannot redirect money. Confirm with ${match.lookalikeOf.name} through a known contact before doing anything else.`,
        evidence: [
          ...(invoice.vendorEmail ? [{ text: invoice.vendorEmail, span: invoice.evidence.vendorEmail }] : []),
          ...(sender ? [{ text: `Sender: ${sender}` }] : []),
        ],
      });
    }
    if (!vendor && invoice.docType !== 'credit-note') {
      flags.push({
        code: 'unknown-vendor',
        severity: 'block',
        title: 'Vendor not in the ERC-8004 directory',
        detail: `We could not match "${invoice.vendorName || 'this sender'}" to a registered vendor identity. Quire only pays vendors with a registered ERC-8004 identity; ask the vendor to register, then add them to the agent's allowlist.`,
      });
    }

    // 3. Confirmation of payee: the document's address vs the registry's wallet
    const docWallet = invoice.payment.walletAddress;
    if (vendor && docWallet) {
      if (docWallet.toLowerCase() === vendor.wallet.toLowerCase()) {
        flags.push({ code: 'payee-mismatch', severity: 'info', title: 'Address on the invoice matches the registry', detail: `The address printed on the invoice is ${vendor.name}'s registered wallet.` });
      } else {
        flags.push({
          code: invoice.payment.claimsNewDetails ? 'bank-details-change' : 'payee-mismatch',
          severity: 'block',
          title: invoice.payment.claimsNewDetails ? 'Payment details "changed"' : 'Address does not match the registry',
          detail: `The document asks for payment to ${short(docWallet)}, but ${vendor.name}'s registered wallet is ${short(vendor.wallet)}. Quire would pay the registered wallet, never the one in the document. A sudden change of payment details is the most common invoice fraud; verify by phone using a number you already had.`,
          evidence: [{ text: docWallet, span: invoice.evidence.walletAddress }],
        });
      }
    } else if (docWallet && !vendor) {
      flags.push({
        code: 'payee-mismatch',
        severity: 'block',
        title: 'Unverified payment address',
        detail: `The document asks for payment to ${short(docWallet)}, which belongs to no vendor in the directory.`,
        evidence: [{ text: docWallet, span: invoice.evidence.walletAddress }],
      });
    }

    // 4. Allowlist (what the on-chain mandate would accept)
    if (vendor && ctx.allowlist && ctx.allowlist.size && !ctx.allowlist.has(vendor.agentId.toString())) {
      flags.push({
        code: 'not-allowlisted',
        severity: 'block',
        title: 'Not on the agent mandate',
        detail: `${vendor.name} (agent #${vendor.agentId}) is not on the agent key's payee allowlist, so the contract would refuse the payment. Add the vendor to the mandate if this is expected.`,
      });
    }

    // 5. Duplicates: same file, same content, same vendor+number
    const prevSha = seenSha.get(item.source.sha256) ?? seenSha.get(doc.sha256);
    const fp = contentFingerprint(vendor?.name ?? invoice.vendorName, invoice.invoiceNumber, invoice.totalCents);
    const numKey = `${vendor?.agentId ?? invoice.vendorName}|${normaliseInvoiceNumber(invoice.invoiceNumber)}`;
    const prev = prevSha ?? seenFingerprint.get(fp) ?? (invoice.invoiceNumber ? seenNumber.get(numKey) : undefined);
    if (prev && invoice.docType !== 'credit-note') {
      flags.push({
        code: 'duplicate-document',
        severity: 'block',
        title: 'Duplicate of another document',
        detail: `This is the same invoice (${displayInvoiceNumber(invoice.invoiceNumber)}, ${formatCents(invoice.totalCents, invoice.currency)}) as "${prev}". Reminders and re-sent copies are the most common cause of double payment; only the first copy is kept.`,
      });
    } else {
      seenSha.set(item.source.sha256, doc.fileName);
      seenFingerprint.set(fp, doc.fileName);
      if (invoice.invoiceNumber) seenNumber.set(numKey, doc.fileName);
    }

    // 6. Credit notes reduce the referenced invoice
    let payableCents = invoice.totalCents;
    for (const c of credits) {
      if (c === item || !c.invoice.appliesTo) continue;
      if (normaliseInvoiceNumber(c.invoice.appliesTo) === normaliseInvoiceNumber(invoice.invoiceNumber)) {
        const credit = Math.abs(c.invoice.totalCents);
        payableCents -= credit;
        flags.push({
          code: 'credit-note-applied',
          severity: 'info',
          title: `Credit note ${displayInvoiceNumber(c.invoice.invoiceNumber)} applied`,
          detail: `${formatCents(credit, invoice.currency)} deducted as stated in "${c.doc.fileName}". Pay ${formatCents(payableCents, invoice.currency)} instead of ${formatCents(invoice.totalCents, invoice.currency)}.`,
        });
      }
    }

    // 7. On-chain idempotency (already staged / settled / blocked)
    let hash: `0x${string}` | undefined;
    if (vendor && invoice.invoiceNumber) {
      hash = invoiceHash(vendor.agentId, invoice.invoiceNumber);
      const st = ctx.invoiceStatus ? await ctx.invoiceStatus(hash).catch(() => 0) : 0;
      if (st === 2) flags.push({ code: 'already-paid', severity: 'block', title: 'Already paid on-chain', detail: `The treasury's ledger shows ${displayInvoiceNumber(invoice.invoiceNumber)} from ${vendor.name} as settled. The contract would refuse to pay it again.` });
      if (st === 1) flags.push({ code: 'duplicate-invoice', severity: 'block', title: 'Already waiting for approval', detail: 'This invoice is part of a batch that is staged and waiting for approval.' });
      if (st === 3) flags.push({ code: 'duplicate-invoice', severity: 'block', title: 'Blocked invoice', detail: 'An approver blocked this invoice number on-chain.' });
    }

    // 8. Amount anomaly vs the vendor's on-chain payment history (ERC-8004 Reputation Registry)
    if (vendor?.history && vendor.history.count >= 2 && payableCents > vendor.history.averageCents * 3) {
      flags.push({
        code: 'amount-anomaly',
        severity: 'review',
        title: 'Unusually large for this vendor',
        detail: `${formatCents(payableCents, invoice.currency)} is ${(payableCents / vendor.history.averageCents).toFixed(1)}x ${vendor.name}'s average of ${formatCents(vendor.history.averageCents, invoice.currency)} over ${vendor.history.count} earlier payments recorded on-chain. Check the scope with the person who ordered the work.`,
        evidence: invoice.evidence.totalCents ? [{ text: formatCents(invoice.totalCents, invoice.currency), span: invoice.evidence.totalCents }] : undefined,
      });
    }

    // 9. Caps
    if (ctx.perTxCapUnits !== undefined && payableCents > 0 && centsToUnits(payableCents) > ctx.perTxCapUnits) {
      flags.push({ code: 'over-cap', severity: 'block', title: 'Above the per-payment cap', detail: `The agent mandate allows at most ${formatCents(Number(ctx.perTxCapUnits) / Number(centsToUnits(1)))} per payment. Split it under a separate approval or raise the cap.` });
    }

    // 10. Extraction quality
    if (invoice.docType !== 'credit-note' && (invoice.confidence < 0.6 || (item.source.meta.ocrConfidence ?? 1) < 0.6)) {
      flags.push({ code: 'low-confidence', severity: 'review', title: 'Hard to read', detail: `Some fields could not be read reliably${item.source.meta.ocrConfidence ? ` (OCR confidence ${(item.source.meta.ocrConfidence * 100).toFixed(0)}%)` : ''}. Check the highlighted values against the document.` });
    }

    const blocking = flags.find((f) => f.severity === 'block');
    const reviewing = flags.find((f) => f.severity === 'review');
    const payable = invoice.docType !== 'credit-note' && payableCents > 0 && !!vendor;
    lines.push({
      key: doc.id,
      invoice,
      vendor,
      payableCents,
      flags,
      invoiceHash: hash,
      ref: paymentRef(invoice.invoiceNumber || 'UNKNOWN'),
      included: payable && !blocking && !reviewing,
      excludedReason: !payable
        ? invoice.docType === 'credit-note'
          ? 'Credit note (applied to its invoice)'
          : 'Nothing payable'
        : blocking
          ? blocking.title
          : reviewing
            ? `Held for review: ${reviewing.title}`
            : undefined,
    });
  }
  return lines;
}

export const short = (a: string) => `${a.slice(0, 6)}…${a.slice(-4)}`;
export const senderDomain = (doc: IngestedDoc) => domainOf(doc.meta.from?.match(/<([^>]+)>/)?.[1]);
