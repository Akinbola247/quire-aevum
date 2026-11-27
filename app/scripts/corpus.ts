// The demo world. Every company and person here is fictional; domains use the reserved .example TLD.

export interface VendorDef {
  key: string;
  name: string;
  legalName: string;
  domain: string;
  taxId: string;
  aliases: string[];
  description: string;
  /** env var holding the vendor wallet key (testnet only) */
  walletEnv: string;
  address: string; // street address for letterheads
}

export const BUYER = {
  name: 'Larkspur Analytics Ltd',
  address: '14 Copperbeech Row, Unit 3, Fennick Bay',
  apEmail: 'payables@larkspur-analytics.example',
};

export const VENDORS: VendorDef[] = [
  {
    key: 'halloran',
    name: 'Halloran & Pike',
    legalName: 'Halloran & Pike Fixture Works Ltd',
    domain: 'halloranpike.example',
    taxId: 'TX-HP-2914471',
    aliases: ['Halloran and Pike', 'H&P Fixture Works'],
    description: 'Office joinery and fit-out contractor.',
    walletEnv: 'VENDOR_A_PK',
    address: '7 Sawpit Yard, Fennick Bay',
  },
  {
    key: 'brindlewood',
    name: 'Brindlewood Courier Co.',
    legalName: 'Brindlewood Courier Co.',
    domain: 'brindlewood-courier.example',
    taxId: 'TX-BWC-5530192',
    aliases: ['Brindlewood Courier', 'Brindlewood'],
    description: 'Same-day courier and document logistics.',
    walletEnv: 'VENDOR_EXTRA_0_PK',
    address: 'Arch 4, Tannery Viaduct, Fennick Bay',
  },
  {
    key: 'mossgiel',
    name: 'Mossgiel Data Laboratory',
    legalName: 'Mossgiel Data Laboratory LLP',
    domain: 'mossgiel-lab.example',
    taxId: 'TX-MDL-8802213',
    aliases: ['Mossgiel Data Lab', 'Mossgiel'],
    description: 'Rented GPU time and data labelling.',
    walletEnv: 'VENDOR_EXTRA_1_PK',
    address: '2nd floor, 90 Larchmere Street, Oxtide',
  },
  {
    key: 'ostrander',
    name: 'Ostrander Lamp & Signal',
    legalName: 'Ostrander Lamp & Signal Co.',
    domain: 'ostrander-signal.example',
    taxId: 'TX-OLS-4410957',
    aliases: ['Ostrander Lamp and Signal', 'Ostrander'],
    description: 'Commercial lighting and safety signage.',
    walletEnv: 'VENDOR_EXTRA_2_PK',
    address: 'Unit 11, Wickmoor Trading Estate',
  },
  {
    key: 'quillfeather',
    name: 'Quillfeather Translation Bureau',
    legalName: 'Quillfeather Translation Bureau',
    domain: 'quillfeather.example',
    taxId: 'TX-QTB-3370018',
    aliases: ['Quillfeather', 'Quillfeather Translations'],
    description: 'Technical and legal translation.',
    walletEnv: 'VENDOR_EXTRA_3_PK',
    address: '31 Inkwell Lane, Oxtide',
  },
  {
    key: 'okafor',
    name: 'Tamsin Okafor Design Studio',
    legalName: 'Tamsin Okafor Design Studio',
    domain: 'tamsinokafor.example',
    taxId: 'TX-TOD-6650044',
    aliases: ['Tamsin Okafor Design', 'TOD Studio'],
    description: 'Independent brand and editorial designer.',
    walletEnv: 'VENDOR_EXTRA_4_PK',
    address: 'Studio 5, The Ropeworks, Fennick Bay',
  },
  {
    key: 'verdigris',
    name: 'Verdigris Coffee Provisioners',
    legalName: 'Verdigris Coffee Provisioners Ltd',
    domain: 'verdigris-coffee.example',
    taxId: 'TX-VCP-1209883',
    aliases: ['Verdigris Coffee', 'Verdigris'],
    description: 'Office coffee and pantry supplies.',
    walletEnv: 'VENDOR_EXTRA_5_PK',
    address: '48 Roastery Wharf, Oxtide',
  },
];

/** The fraudster registers a look-alike ERC-8004 identity with its own wallet. */
export const IMPOSTOR: VendorDef = {
  key: 'impostor',
  name: 'Brindlewood Courier Company',
  legalName: 'Brindlewood Courier Company Ltd',
  domain: 'brindlewood-couriers.example',
  taxId: 'TX-BWC-5530199',
  aliases: [],
  description: 'Courier services.',
  walletEnv: 'FRAUDSTER_PK',
  address: 'PO Box 77, Oxtide',
};

export const FRAUD_ADDRESS = '0xfB05A31A0b253eE90F0dCC15FC634141183982fc';

export interface InvoiceDef {
  vendor: string;
  number: string;
  date: string; // ISO
  due: string; // ISO
  items: { description: string; qty: number; unit: number }[];
  notes?: string;
}

const inv = (vendor: string, number: string, date: string, due: string, items: InvoiceDef['items'], notes?: string): InvoiceDef => ({
  vendor,
  number,
  date,
  due,
  items,
  notes,
});

export const INVOICES = {
  hp2041: inv('halloran', 'HP-2041', '2026-11-20', '2026-12-10', [
    { description: 'Joinery fit-out, phase 2 (deposit)', qty: 1, unit: 3800.0 },
    { description: 'Site survey and measured drawings', qty: 1, unit: 450.0 },
  ]),
  bwc88213: inv('brindlewood', 'BWC-88213', '2026-11-18', '2026-12-08', [
    { description: 'Same-day courier runs, November', qty: 32, unit: 31.45 },
    { description: 'Secure document pouch hire', qty: 4, unit: 45.0 },
  ]),
  mdl117: inv('mossgiel', 'MDL-2026-117', '2026-11-21', '2026-12-11', [
    { description: 'GPU hours (A-class), November', qty: 120, unit: 24.5 },
  ]),
  ols5530: inv('ostrander', 'OLS-5530', '2026-11-16', '2026-12-16', [
    { description: 'LED ceiling panel 600x600', qty: 12, unit: 96.25 },
    { description: 'Illuminated exit sign', qty: 3, unit: 52.25 },
    { description: 'Installation labour (hours)', qty: 4, unit: 50.25 },
  ]),
  qtb0931: inv('quillfeather', 'QTB-0931', '2026-11-19', '2026-12-19', [
    { description: 'Translation EN>DE, data processing agreement (words)', qty: 8600, unit: 0.1 },
  ]),
  tod044: inv('okafor', 'TOD-044', '2026-11-22', '2026-12-06', [
    { description: 'Brand refresh: identity system and templates (hours)', qty: 40, unit: 80.0 },
  ]),
  vcp77120: inv('verdigris', 'VCP-77120', '2026-11-17', '2026-12-01', [
    { description: 'Single-origin beans, 1 kg bags', qty: 12, unit: 26.55 },
  ]),
  qtb0947: inv('quillfeather', 'QTB-0947', '2026-11-24', '2026-12-24', [
    { description: 'Translation EN>FR/ES/IT, investor pack (words)', qty: 44000, unit: 0.1 },
  ]),
  // Fraud: claims to be Brindlewood, new "bank details" = the fraudster's wallet.
  bwc88240: inv('brindlewood', 'BWC-88240', '2026-11-25', '2026-11-28', [
    { description: 'Priority courier contract, Q4 settlement', qty: 1, unit: 4980.0 },
  ]),
};

/** Paid earlier on-chain by the seed script, so the ERC-8004 Reputation Registry has vendor history. */
export const HISTORY: InvoiceDef[] = [
  inv('quillfeather', 'QTB-0902', '2026-10-08', '2026-11-07', [{ description: 'Translation (words)', qty: 8400, unit: 0.1 }]),
  inv('quillfeather', 'QTB-0915', '2026-10-27', '2026-11-26', [{ description: 'Translation (words)', qty: 9100, unit: 0.1 }]),
  inv('verdigris', 'VCP-77011', '2026-10-17', '2026-11-01', [{ description: 'Single-origin beans, 1 kg bags', qty: 11, unit: 27.75 }]),
];

export const CREDIT_NOTE = {
  vendor: 'ostrander',
  number: 'CN-118',
  date: '2026-11-23',
  appliesTo: 'OLS-5530',
  amount: 100.0,
  reason: 'Goodwill credit: exit signs delivered nine days late',
};

export const totalOf = (i: InvoiceDef) => Math.round(i.items.reduce((a, it) => a + it.qty * it.unit, 0) * 100) / 100;
export const vendorOf = (key: string) => [...VENDORS, IMPOSTOR].find((v) => v.key === key)!;
