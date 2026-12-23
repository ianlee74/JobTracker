// Launches the built app against a scratch home (JOBTRACKER_HOME) and screenshots it.
// Usage: node e2e/smoke.mjs <home> <out.png> [script.js]
// JOBTRACKER_NO_FIRST_RUN= (empty) shows the setup wizard on an empty home (setup-wizard.mjs).
// SMOKE_APP=<path to a packaged app's executable> tests that build instead of the source.
import { _electron as electron } from 'playwright-core';
import path from 'node:path';

const [home, out, extra] = process.argv.slice(2);
const app = await electron.launch({
  ...(process.env.SMOKE_APP ? { executablePath: process.env.SMOKE_APP, args: [] } : { args: [path.resolve('.')] }),
  env: { ...process.env, JOBTRACKER_HOME: path.resolve(home), ANTHROPIC_API_KEY: '', JOBTRACKER_NO_FIRST_RUN: process.env.JOBTRACKER_NO_FIRST_RUN ?? '1' },
});
const logs = [];
const page = await app.firstWindow();
page.on('console', m => logs.push(`[${m.type()}] ${m.text()}`));
page.on('pageerror', e => logs.push(`[pageerror] ${e.message}`));
await page.waitForLoadState('domcontentloaded');
await page.waitForTimeout(2500);
if (extra) {
  const { pathToFileURL } = await import('node:url');
  const mod = await import(pathToFileURL(path.resolve(extra)).href);
  await mod.default(page, app);
}
await page.screenshot({ path: out });
console.log(JSON.stringify({ title: await page.title(), url: page.url(), logs }, null, 2));
await app.close();
