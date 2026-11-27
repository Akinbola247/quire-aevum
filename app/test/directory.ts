// Test/demo directory mirroring what the seed script registers in ERC-8004.
import { VENDORS, IMPOSTOR } from '../scripts/corpus';
import type { VendorRecord } from '../src/lib/types';

export function fakeDirectory(): VendorRecord[] {
  return [...VENDORS, IMPOSTOR].map((v, i) => ({
    agentId: BigInt(i + 1),
    name: v.name,
    legalName: v.legalName,
    wallet: (v.key === 'impostor' ? '0xfB05A31A0b253eE90F0dCC15FC634141183982fc' : `0x${(i + 1).toString(16).padStart(40, '0')}`) as `0x${string}`,
    emailDomains: [v.domain],
    taxId: v.taxId,
    aliases: v.aliases,
    history: v.key === 'quillfeather' ? { count: 2, averageCents: 87500 } : undefined,
  }));
}
