// Vendor resolution against the ERC-8004 directory: who is this invoice really from?
import type { ExtractedInvoice, VendorRecord } from '../types';

export function normName(s: string): string {
  return s
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/&/g, ' and ')
    .replace(/\b(ltd|llp|llc|inc|co|company|limited|plc|gmbh|the)\b\.?/g, ' ')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

export function levenshtein(a: string, b: string): number {
  const dp = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) dp[0][j] = j;
  for (let i = 1; i <= a.length; i++)
    for (let j = 1; j <= b.length; j++)
      dp[i][j] = Math.min(dp[i - 1][j] + 1, dp[i][j - 1] + 1, dp[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
  return dp[a.length][b.length];
}

function nameScore(a: string, b: string): number {
  const x = normName(a);
  const y = normName(b);
  if (!x || !y) return 0;
  if (x === y) return 1;
  const tx = new Set(x.split(' '));
  const ty = new Set(y.split(' '));
  const inter = [...tx].filter((t) => ty.has(t)).length;
  const jaccard = inter / new Set([...tx, ...ty]).size;
  const lev = 1 - levenshtein(x, y) / Math.max(x.length, y.length);
  return Math.max(jaccard, lev);
}

export const domainOf = (email?: string) => email?.split('@')[1]?.toLowerCase().replace(/[>\s]/g, '');

export interface VendorMatch {
  vendor?: VendorRecord;
  /** How the match was established. */
  basis: ('tax-id' | 'email-domain' | 'name')[];
  score: number;
  /** A registered vendor this document *looks like* but is not exactly (different domain or name). */
  lookalikeOf?: VendorRecord;
  lookalikeReason?: string;
}

export function matchVendor(inv: ExtractedInvoice, directory: VendorRecord[], senderEmail?: string): VendorMatch {
  const docDomain = domainOf(inv.vendorEmail) ?? domainOf(senderEmail);
  let best: VendorMatch = { basis: [], score: 0 };
  for (const v of directory) {
    const basis: VendorMatch['basis'] = [];
    let score = 0;
    if (inv.vendorTaxId && v.taxId && inv.vendorTaxId.toUpperCase() === v.taxId.toUpperCase()) {
      basis.push('tax-id');
      score += 0.45;
    }
    if (docDomain && v.emailDomains.includes(docDomain)) {
      basis.push('email-domain');
      score += 0.35;
    }
    const ns = Math.max(nameScore(inv.vendorName, v.name), nameScore(inv.vendorName, v.legalName), ...v.aliases.map((a) => nameScore(inv.vendorName, a)));
    if (ns >= 0.75) {
      basis.push('name');
      score += 0.3 * ns;
    }
    if (score > best.score) best = { vendor: v, basis, score };
  }

  // Look-alike check: the strongest *name* match whose domain differs from the document's domain.
  for (const v of directory) {
    const ns = Math.max(nameScore(inv.vendorName, v.name), nameScore(inv.vendorName, v.legalName));
    const domainClose = docDomain && v.emailDomains.some((d) => d !== docDomain && levenshtein(d, docDomain) <= 3);
    if ((ns >= 0.75 || domainClose) && docDomain && !v.emailDomains.includes(docDomain)) {
      const closeDomain = v.emailDomains.find((d) => levenshtein(d, docDomain) <= 3);
      best.lookalikeOf = v;
      best.lookalikeReason = closeDomain
        ? `It is sent from ${docDomain}, one or two letters away from ${v.name}'s registered domain ${closeDomain}.`
        : `It uses the name "${inv.vendorName}", but comes from ${docDomain}, not ${v.name}'s registered domain ${v.emailDomains[0]}.`;
      if (best.vendor?.agentId === v.agentId && !best.basis.includes('email-domain') && !best.basis.includes('tax-id')) {
        // name-only match to a vendor whose domain does not match: not trusted
        best = { ...best, vendor: v, score: Math.min(best.score, 0.25) };
      }
      break;
    }
  }
  return best;
}
