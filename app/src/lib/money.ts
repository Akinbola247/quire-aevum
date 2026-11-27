// Money helpers. Invoices are handled in integer cents; the chain in token base units (tUSD8 has 6 decimals).

export const TOKEN_DECIMALS = 6;

/**
 * Settlement scale: token base units per invoice cent.
 * Mainnet: 1 cent = 0.01 tUSD8 = 10_000 base units.
 * Aevum testnet (faucet drips 1 tUSD8/day): "centi-scale", 1 cent = 1 base unit, so $1,240.50 settles 0.124050 tUSD8.
 */
export function unitsPerCent(): bigint {
  const raw = (typeof import.meta !== 'undefined' && (import.meta as any).env?.VITE_UNITS_PER_CENT) ||
    (typeof process !== 'undefined' ? process.env?.UNITS_PER_CENT : undefined);
  const n = raw ? BigInt(raw) : 1n;
  return n > 0n ? n : 1n;
}

export function centsToUnits(cents: number): bigint {
  return BigInt(Math.round(cents)) * unitsPerCent();
}

export function unitsToCents(units: bigint): number {
  return Number(units / unitsPerCent());
}

/** Parses "1,240.50", "1.240,50", "$ 1 240.50", "(100.00)", "-100.00" into cents. */
export function parseMoney(raw: string): number | undefined {
  let s = raw.trim();
  let negative = false;
  if (/^\(.*\)$/.test(s)) {
    negative = true;
    s = s.slice(1, -1);
  }
  s = s.replace(/[A-Za-z$€£¥\s ]/g, '');
  if (s.startsWith('-')) {
    negative = true;
    s = s.slice(1);
  }
  if (!/\d/.test(s)) return undefined;
  const lastDot = s.lastIndexOf('.');
  const lastComma = s.lastIndexOf(',');
  let normalised: string;
  if (lastDot >= 0 && lastComma >= 0) {
    normalised = lastDot > lastComma ? s.replace(/,/g, '') : s.replace(/\./g, '').replace(',', '.');
  } else if (lastComma >= 0) {
    // "1,240" (thousands) vs "12,50" (decimal)
    normalised = /,\d{2}$/.test(s) ? s.replace(',', '.') : s.replace(/,/g, '');
  } else {
    normalised = s;
  }
  if (!/^\d+(\.\d+)?$/.test(normalised)) return undefined;
  const cents = Math.round(parseFloat(normalised) * 100);
  return negative ? -cents : cents;
}

export function formatCents(cents: number, currency = 'USD'): string {
  const sign = cents < 0 ? '-' : '';
  const abs = Math.abs(cents);
  const whole = Math.floor(abs / 100).toLocaleString('en-US');
  const frac = String(abs % 100).padStart(2, '0');
  const sym = currency === 'USD' ? '$' : currency === 'EUR' ? '€' : currency === 'GBP' ? '£' : '';
  return `${sign}${sym}${whole}.${frac}${sym ? '' : ' ' + currency}`;
}

export function formatUnits(units: bigint, decimals = TOKEN_DECIMALS): string {
  const neg = units < 0n;
  const abs = neg ? -units : units;
  const base = 10n ** BigInt(decimals);
  const whole = abs / base;
  const frac = (abs % base).toString().padStart(decimals, '0');
  return `${neg ? '-' : ''}${whole.toLocaleString('en-US')}.${frac}`;
}
