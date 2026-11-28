// Drives the MetaMask journey with an injected EIP-1193 wallet (account 0 = treasury owner, account 1 = agent key):
// connect -> add/switch chain -> owner recognised -> inbox -> flags -> switch to agent -> stage -> switch to owner ->
// EIP-712 approval + PQ co-sign -> settlement -> reconcile -> export.
//   full run on the local sandbox:   npx tsx scripts/e2e-wallet.ts http://localhost:5173/ out --network=local
//   read-only smoke on Aevum:        npx tsx scripts/e2e-wallet.ts https://akinbola247.github.io/quire-aevum/ out --network=aevum --smoke
import { chromium, type Page } from '@playwright/test';
import { mkdirSync, readFileSync } from 'node:fs';
import { network, keyOf } from './lib/env';
import { installTestWallet } from './lib/test-wallet';

const base = process.argv[2];
const out = process.argv[3];
const smoke = process.argv.includes('--smoke');
const pqFile = process.argv.find((a) => a.startsWith('--pq-file='))?.split('=')[1];
mkdirSync(out, { recursive: true });
const net = network();
const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, acceptDownloads: true });
const page = await ctx.newPage();
const errors: string[] = [];
page.on('pageerror', (e) => errors.push(e.message));
const wallet = await installTestWallet(page, { keys: [keyOf(net, 'DEPLOYER_PK'), keyOf(net, 'AGENT_PK')], chain: net.chain, rpc: net.rpc });
const shot = (n: string) => page.screenshot({ path: `${out}/${n}.png` });
const until = async (p: Page, text: string, timeout = 180_000) => {
  try {
    await p.waitForFunction((t) => document.body.innerText.toLowerCase().includes(t.toLowerCase()), text, { timeout });
  } catch (e) {
    await p.screenshot({ path: `${out}/FAILED.png`, fullPage: true });
    throw e;
  }
};
const step = (s: string) => console.log('·', s);

await page.goto(`${base}#/`);
await page.getByRole('link', { name: 'Open the desk' }).first().click();
step('connect wallet (EIP-6963 provider, starts on chain 1)');
await page.getByRole('button', { name: /Connect wallet/ }).click();
await page.locator('.identity .seal', { hasText: 'OW' }).waitFor({ timeout: 60_000 });
step(`connected as ${wallet.accounts[0]}; wallet calls: ${[...new Set(wallet.log)].join(', ')}`);
await shot('w01-desk-owner');

if (pqFile) {
  step('import the PQ key file in Settings');
  await page.goto(`${base}#/settings`);
  await page.locator('input[type=file][accept="application/json"]').setInputFiles(pqFile);
  await until(page, 'imported');
  await page.reload();
  await until(page, 'present');
}

step('inbox: load the sample folder (OCR, e-mail, xlsx, docx, csv)');
await page.goto(`${base}#/inbox`);
await page.getByRole('button', { name: /Load the sample folder/ }).click();
await until(page, 'Review the batch');
await shot('w02-inbox');
await page.getByRole('link', { name: /10-brindlewood/ }).click();
await until(page, 'Hidden instructions aimed at the AI');
await shot('w03-fraud');

await page.goto(`${base}#/review`);
await until(page, 'payment(s) in the batch');
await shot('w04-review-owner');
if (smoke) {
  step('dry-run the proposal against the live contract (no signature, no gas)');
  await page.getByRole('button', { name: 'Dry-run against the contract' }).click();
  await until(page, 'Dry run passed');
  await page.getByRole('button', { name: 'Simulate the forced payment' }).click();
  await until(page, "not on the agent's payee allowlist");
  await shot('w05-dryrun');
  step('switch the wallet to the agent account and check the stage button appears');
  await wallet.switchTo(1);
  await until(page, 'Agent stages');
  await until(page, 'Signed by the agent account in your wallet');
  await shot('w06-agent-ready');
} else {
  step('switch wallet to the agent account (mandate key) and stage');
  await wallet.switchTo(1);
  await until(page, 'Signed by the agent account in your wallet');
  await page.getByRole('button', { name: /Agent stages/ }).click();
  await until(page, 'Approve, co-sign and pay', 180_000);
  step('switch wallet back to the owner, approve (EIP-712) + post-quantum co-sign + execute');
  await wallet.switchTo(0);
  await page.locator('.identity .seal', { hasText: 'OW' }).waitFor({ timeout: 60_000 });
  await shot('w05-approve');
  await page.getByRole('button', { name: /Approve, co-sign and pay/ }).click();
  await until(page, 'settled:', 240_000);
  await shot('w06-settled');
  await page.goto(`${base}#/settlement`);
  await page.locator('a[href^="#/settlement/"]').first().click();
  await until(page, 'Settled in tUSD8');
  await shot('w07-batch');
  step('reconcile + Xero export');
  await page.goto(`${base}#/reconcile`);
  await page.getByRole('button', { name: 'Load the sample ERP export' }).click();
  await until(page, 'Next step:');
  const dl = page.waitForEvent('download');
  await page.getByRole('button', { name: /Xero statement/ }).click();
  const file = await dl;
  await file.saveAs(`${out}/${file.suggestedFilename()}`);
  step(`downloaded ${file.suggestedFilename()} (${readFileSync(`${out}/${file.suggestedFilename()}`, 'utf8').split('\n').length - 1} lines)`);
  await shot('w08-reconcile');
}
console.log(errors.length ? `page errors:\n${errors.join('\n')}` : 'wallet journey complete, no page errors');
await browser.close();
