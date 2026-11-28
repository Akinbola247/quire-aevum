// Visits every route, records console errors, and saves screenshots. Usage: npx tsx scripts/smoke.ts <baseUrl> <outDir>
import { chromium } from '@playwright/test';
const base = process.argv[2] ?? 'http://localhost:5173/';
const out = process.argv[3] ?? '/tmp';
const routes = ['/', '/desk', '/inbox', '/review', '/approve', '/settlement', '/reconcile', '/mandates', '/vendors', '/vendors/1', '/audit', '/docs', '/settings', '/nope'];
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1360, height: 900 } });
const errors: string[] = [];
page.on('console', (m) => m.type() === 'error' && errors.push(`${page.url()} :: ${m.text().slice(0, 300)}`));
page.on('pageerror', (e) => errors.push(`${page.url()} :: PAGEERROR ${e.message}`));
for (const r of routes) {
  await page.goto(`${base}#${r}`);
  await page.waitForTimeout(r === '/' ? 1500 : 2500);
  await page.screenshot({ path: `${out}/${r.replace(/\//g, '_') || 'root'}.png`, fullPage: r === '/' });
}
if (process.argv.includes('--flow')) {
  await page.goto(`${base}#/inbox`);
  await page.getByRole('button', { name: /Load the sample folder/ }).click();
  await page.waitForFunction(() => document.body.innerText.includes('Review the batch'), null, { timeout: 180000 });
  await page.screenshot({ path: `${out}/flow_inbox.png`, fullPage: true });
  await page.goto(`${base}#/review`);
  await page.waitForTimeout(1500);
  await page.screenshot({ path: `${out}/flow_review.png`, fullPage: true });
}
console.log(errors.length ? errors.join('\n') : 'no console errors');
await browser.close();
