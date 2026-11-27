import { encodeAbiParameters, keccak256, stringToHex, toHex } from 'viem';

/** Normalises an invoice number so "inv 1001", "INV-1001", "INV–1001" and "INV/1001" collide. */
export function normaliseInvoiceNumber(n: string): string {
  return n
    .normalize('NFKC')
    .replace(/[\u200B-\u200D\u2060\uFEFF]/g, '')
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '');
}

/** Human-readable reference: keeps separators, drops control/zero-width characters. */
export function displayInvoiceNumber(n: string): string {
  return n.normalize('NFKC').replace(/[\u200B-\u200D\u2060\uFEFF]/g, '').replace(/[\u2010-\u2015\u2212]/g, '-').trim().toUpperCase();
}

/**
 * On-chain idempotency key, identical to the contract tests:
 * keccak256(abi.encode(uint256 vendorAgentId, string normalisedInvoiceNumber)).
 * Same vendor + same invoice number can never be staged or settled twice, whatever the amount.
 */
export function invoiceHash(vendorAgentId: bigint, invoiceNumber: string): `0x${string}` {
  return keccak256(
    encodeAbiParameters([{ type: 'uint256' }, { type: 'string' }], [vendorAgentId, normaliseInvoiceNumber(invoiceNumber)]),
  );
}

/** Payment reference carried in the PaymentSettled event: the invoice number as right-padded ASCII bytes32. */
export function paymentRef(invoiceNumber: string): `0x${string}` {
  const ascii = displayInvoiceNumber(invoiceNumber).replace(/[^\x20-\x7e]/g, '').slice(0, 32);
  return stringToHex(ascii, { size: 32 });
}

export function refToString(ref: `0x${string}`): string {
  let out = '';
  for (let i = 2; i < ref.length; i += 2) {
    const c = parseInt(ref.slice(i, i + 2), 16);
    if (c === 0) break;
    out += String.fromCharCode(c);
  }
  return out;
}

/** Off-chain content fingerprint for duplicate detection across re-sent documents. */
export function contentFingerprint(vendor: string, invoiceNumber: string, totalCents: number): string {
  return keccak256(toHex(`${vendor.toLowerCase().replace(/[^a-z0-9]/g, '')}|${normaliseInvoiceNumber(invoiceNumber)}|${totalCents}`));
}
