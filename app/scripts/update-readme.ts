// Fills the README address and transaction tables from deployments/44005.json.
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { REPO } from './lib/env';

const p = join(REPO, 'deployments', '44005.json');
if (!existsSync(p)) {
  console.log('no Aevum deployment yet');
  process.exit(0);
}
const s = JSON.parse(readFileSync(p, 'utf8'));
const ex = 'https://explorer-test.qday.info';
const a = (x?: string) => (x ? `[\`${x}\`](${ex}/address/${x})` : '—');
const t = (x?: string) => (x ? `[\`${x.slice(0, 12)}…${x.slice(-6)}\`](${ex}/tx/${x})` : '—');
const C = s.contracts;
const R = s.rehearsal ?? {};
const addr = [
  '| Contract | Address | Notes |',
  '|---|---|---|',
  `| **Live demo TreasuryDiamond** (${s.treasury?.organisation ?? ''}) | ${a(s.treasury?.address)} | owner ${a(s.treasury?.owner)}, guardian ${a(s.treasury?.guardian)}; kept fresh for the wallet walkthrough |`,
  ...(s.rehearsal?.treasury ? [`| Scripted-run TreasuryDiamond | ${a(s.rehearsal.treasury.address)} | the end-to-end run below settled the sample invoices here |`] : []),
  `| TreasuryFactory | ${a(C.treasuryFactory)} | one diamond per organisation |`,
  `| ERC-8004 IdentityRegistry (proxy) | ${a(C.identityRegistry)} | impl ${a(C.identityImpl)} |`,
  `| ERC-8004 ReputationRegistry (proxy) | ${a(C.reputationRegistry)} | impl ${a(C.reputationImpl)} |`,
  `| ERC-8004 ValidationRegistry (proxy) | ${a(C.validationRegistry)} | impl ${a(C.validationImpl)} |`,
  ...['diamondCutFacet', 'diamondLoupeFacet', 'ownershipFacet', 'pauseFacet', 'mandateFacet', 'batchFacet', 'ledgerFacet', 'pqApprovalFacet', 'accountFacet', 'diamondInit'].map((k) => `| ${k[0].toUpperCase()}${k.slice(1)} | ${a(C[k])} | facet |`),
  `| tUSD8 | ${a(C.token)} | 6 decimals, EIP-2612 |`,
  `| EntryPoint v0.7 | ${a(C.entryPoint)} | canonical |`,
  '',
  `AI agent: ERC-8004 agent #${s.agent?.agentId}, session key ${a(s.agent?.key)} (mandate #${s.mandate?.id}). Vendors (self-registered): ${Object.values<any>(s.vendors ?? {}).map((v) => `${v.name} #${v.agentId}`).join(', ')}.`,
].join('\n');

const rows: [string, string | undefined][] = [
  ['Scripted-run treasury created', R.treasury?.createdTx],
  ['Scripted-run history batch executed', R.history?.executeTx],
  ['Live demo treasury created by the factory', s.treasury?.createdTx],
  ['AI agent identity minted (ERC-8004)', s.agent?.registerTx],
  ['Session key bound as agentWallet', s.agent?.bindTx],
  ['Mandate granted', s.mandate?.grantTx],
  ['Post-quantum root registered', s.pq?.setTx],
  ...((s.txs?.fund ?? []) as string[]).map((h): [string, string] => ['Treasury funded (EIP-2612 permit)', h]),
  ['EntryPoint deposit (ERC-4337)', s.txs?.entryPointDeposit],
  ['History batch staged', s.history?.stageTx],
  ['History batch executed (reputation written)', s.history?.executeTx],
  ...Object.entries<string>(s.vendors ?? {}).map(([, v]: any): [string, string] => [`Vendor self-registration: ${v.name}`, v.registerTx]),
];
const d = (R.demo ?? s.demo)?.txs ?? {};
const dm = R.demo ?? s.demo ?? {};
const demoRows: [string, string | undefined][] = [
  ['Injected instruction forced through: **reverts** (PayeeNotAllowed)', d.forcedFraudStage_reverted],
  [`Agent stages ${dm.batchTotal ?? ''} batch #${dm.batchId ?? ''} (${dm.stagedVia === 'erc4337-bundler' ? 'ERC-4337 UserOperation via the QDay bundler, gas paid from the treasury deposit' : dm.stagedVia ?? ''})`, d.stageBatch],
  [`Executed: owner EIP-712 approval + WOTS one-time key #${dm.pqLeaf ?? ''}, 7 payments`, d.executeBatch],
  ['Temporary agent identity minted', d.registerTempAgent],
  ['WOTS pre-authorisation of the new mandate', d.pqAuthorize_grantMandate],
  ['Temporary mandate granted', d.grantTempMandate],
  ['Guardian revokes it instantly', d.guardianRevoke],
  ['Revoked key tries to stage: **reverts** (MandateRevoked)', d.revokedKeyStage_reverted],
];
const txs = ['| Step | Transaction |', '|---|---|', ...[...demoRows, ...rows].filter(([, h]) => h).map(([l, h]) => `| ${l} | ${t(h)} |`)].join('\n') + (dm.userOpHash ? `\n\nERC-4337 UserOperation hash: \`${dm.userOpHash}\`` : '');

let readme = readFileSync(join(REPO, 'README.md'), 'utf8');
readme = readme.replace(/<!-- ADDRESSES:START -->[\s\S]*<!-- ADDRESSES:END -->/, `<!-- ADDRESSES:START -->\n${addr}\n<!-- ADDRESSES:END -->`);
readme = readme.replace(/<!-- TXS:START -->[\s\S]*<!-- TXS:END -->/, `<!-- TXS:START -->\n${txs}\n<!-- TXS:END -->`);
writeFileSync(join(REPO, 'README.md'), readme);
console.log('README updated');
