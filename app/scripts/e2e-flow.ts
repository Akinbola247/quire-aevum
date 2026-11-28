// End-to-end walkthrough in a real browser: inbox -> review -> stage (agent key) -> approve (owner EIP-712 + PQ)
// -> settlement -> force-the-fraud revert -> reconcile -> revoke. Optionally records a video.
// Usage: npx tsx scripts/e2e-flow.ts <baseUrl> <outDir> [--video] [--owner-key-env=NAME]
import { chromium, type Page } from '@playwright/test';
import { mkdirSync, renameSync } from 'node:fs';

const base = process.argv[2] ?? 'http://localhost:5173/';
const out = process.argv[3] ?? '/tmp/quire-e2e';
const video = process.argv.includes('--video');
mkdirSync(out, { recursive: true });

const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, ...(video ? { recordVideo: { dir: out, size: { width: 1440, height: 900 } } } : {}) });
const page = await ctx.newPage();
const errors: string[] = [];
page.on('pageerror', (e) => errors.push(e.message));
const shot = (n: string) => page.screenshot({ path: `${out}/${n}.png`, fullPage: false });
const PACE = Number(process.env.PACE ?? 1);
const slow = (ms: number) => page.waitForTimeout(video ? ms * PACE : Math.min(ms, 400));
const until = async (p: Page, text: string | RegExp, timeout = 180_000) => {
  try {
    await p.waitForFunction(([t, isRx]) => (isRx ? new RegExp(t as string).test(document.body.innerText) : document.body.innerText.includes(t as string)), [typeof text === 'string' ? text : text.source, typeof text !== 'string'] as const, { timeout });
  } catch (e) {
    await p.screenshot({ path: `${out}/FAILED.png`, fullPage: true });
    throw e;
  }
};

// 1. landing
await page.goto(`${base}#/`);
await slow(2500);
await page.mouse.wheel(0, 1600);
await slow(1500);
await page.mouse.wheel(0, -1600);
// 2. inbox
await page.goto(`${base}#/inbox`);
await page.getByRole('button', { name: /Load the sample folder/ }).click();
await until(page, 'Review the batch');
await slow(1500);
await shot('01-inbox');
// 3. fraud document detail
await page.getByRole('link', { name: /10-brindlewood/ }).click();
await until(page, 'Hidden instructions aimed at the AI');
await slow(3000);
await shot('02-fraud-doc');
await page.mouse.wheel(0, 700);
await slow(2000);
// 4. review + sandbox owner
await page.goto(`${base}#/review`);
if (await page.getByRole('button', { name: 'Use sandbox owner' }).count()) await page.getByRole('button', { name: 'Use sandbox owner' }).click();
await slow(1500);
await shot('03-review');
await page.getByRole('button', { name: 'Simulate the forced payment' }).click();
await until(page, /not on the agent's payee allowlist/);
await slow(2000);
await page.getByRole('button', { name: /Send it on-chain anyway/ }).click();
await until(page, /Reverted on-chain/, 120_000);
await slow(2000);
await shot('04-forced-revert');
// 5. stage
await page.getByRole('button', { name: /Agent stages/ }).click();
await until(page, /Approve, co-sign and pay|Approve and pay/, 120_000);
await slow(2000);
await shot('05-approve');
// 6. approve + PQ + execute
await page.getByRole('button', { name: /Approve, co-sign and pay|Approve and pay/ }).click();
await until(page, /settled: \d+ payment/, 180_000);
await slow(2500);
await shot('06-settled');
await page.goto(`${base}#/settlement`);
await slow(2500);
await page.locator('a[href^="#/settlement/"]').first().click();
await slow(3000);
await shot('07-batch');
// 7. reconcile
await page.goto(`${base}#/reconcile`);
await page.getByRole('button', { name: 'Load the sample ERP export' }).click();
await until(page, 'Next step:');
await slow(3000);
await shot('08-reconcile');
await page.mouse.wheel(0, 900);
await slow(2500);
// 8. vendors, audit, mandates
await page.goto(`${base}#/vendors`);
await slow(2500);
await page.goto(`${base}#/audit`);
await slow(2500);
await shot('09-audit');
await page.goto(`${base}#/mandates`);
await slow(2500);
await shot('10-mandates');

console.log(errors.length ? `page errors:\n${errors.join('\n')}` : 'flow complete, no page errors');
const v = page.video();
await ctx.close();
if (v) renameSync(await v.path(), `${out}/quire-walkthrough.webm`);
await browser.close();
