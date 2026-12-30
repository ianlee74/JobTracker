// Runs a job search on one company from Companies and from its page, with the AI and the run stubbed.
// Usage: node e2e/smoke.mjs <home with companies> <out.png> e2e/company-search.mjs
// Screenshots go next to the home folder's files, as company-search-*.png.
import assert from 'node:assert/strict';
import path from 'node:path';
import { stubAi } from './setup-wizard.mjs';

export default async (page, app) => {
  const home = path.dirname(await app.evaluate(({ app: a }) => a.getPath('userData')));
  await app.evaluate(({ BrowserWindow }) => { const w = BrowserWindow.getAllWindows()[0]; w.unmaximize(); w.setSize(1280, 800); });
  await page.addInitScript(stubAi);
  await page.addInitScript(() => {
    window.stub.ready = true;
    window.searches = [];
    const stubbed = window.fetch;
    const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
    window.fetch = async (url, options) => {
      if (String(url).includes('/api/searches/run')) {
        const { person_id, company } = JSON.parse(options.body);
        const run = { id: window.searches.length + 1, person_id, person_name: 'Ann Example', company, triggered_by: 'manual', provider: 'claude-code', model: '', status: 'running', started_at: new Date().toISOString(), jobs_added: 0, jobs_skipped: 0, report: '', error: '' };
        window.searches.unshift(run);
        return json(run, 201);
      }
      if (/\/api\/searches(\?|$)/.test(String(url))) return json({ runs: window.searches, active: [] });
      return stubbed(url, options);
    };
  });
  await page.reload();
  const shot = async (name) => {
    for (const t of ['light', 'dark']) {
      await page.emulateMedia({ colorScheme: t });
      await page.waitForTimeout(500); // the colours fade over
      await page.screenshot({ path: path.join(home, `company-search-${name}-${t}.png`) });
    }
  };
  const finish = () => page.evaluate(() => Object.assign(window.searches[0], { status: 'succeeded', jobs_added: 2, finished_at: new Date().toISOString(), report: 'Added 2 jobs.' }));
  const notice = page.locator('.company-search-notice');

  await page.getByRole('button', { name: 'Companies', exact: true }).click();
  const buttons = page.locator('.companies-table .company-search-btn');
  await page.locator('.companies-table .company-search-btn:enabled').first().waitFor();
  await shot('list');
  const label = await page.locator('.companies-table .company-search-btn:enabled').first().getAttribute('aria-label');
  const company = label.replace('Search jobs at ', '');
  await page.getByRole('button', { name: label, exact: true }).click();
  await notice.getByText(`Searching ${company} for jobs`).waitFor();
  assert.equal(await page.evaluate(() => window.searches[0].company), company);
  assert.equal(await buttons.evaluateAll(all => all.filter(b => !b.disabled).length), 0, 'one search at a time');
  await shot('running');

  // The page finds out by itself that the run ended.
  await finish();
  await notice.getByText(`Finished searching ${company}. 2 jobs added.`).waitFor({ timeout: 20_000 });

  // The company's own page has the same button.
  await page.getByRole('button', { name: company, exact: true }).first().click();
  await page.locator('.company-header-actions .company-search-btn:enabled').waitFor();
  await shot('company');
  await notice.getByRole('button', { name: 'View report' }).click();
  await page.getByText(`${company} only`).waitFor();
  await shot('report');
};
