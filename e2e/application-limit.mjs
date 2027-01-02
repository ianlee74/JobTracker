// Sets a company's limit on open applications and checks that the pages show when it is reached.
// Usage: node e2e/smoke.mjs <home with a person> <out.png> e2e/application-limit.mjs
// Screenshots go next to the home folder's files, as application-limit-*.png.
import assert from 'node:assert/strict';
import path from 'node:path';
import { stubAi } from './setup-wizard.mjs';

export default async (page, app) => {
  const home = path.dirname(await app.evaluate(({ app: a }) => a.getPath('userData')));
  await app.evaluate(({ BrowserWindow }) => { const w = BrowserWindow.getAllWindows()[0]; w.unmaximize(); w.setSize(1280, 800); });
  await page.addInitScript(stubAi);
  await page.addInitScript(() => { window.stub.ready = true; });
  await page.reload();
  const shot = async (name) => {
    for (const t of ['light', 'dark']) {
      await page.emulateMedia({ colorScheme: t });
      await page.waitForTimeout(500); // the colours fade over
      await page.screenshot({ path: path.join(home, `application-limit-${name}-${t}.png`) });
    }
  };

  await page.getByRole('button', { name: 'Companies', exact: true }).click();
  const company = (await page.locator('.companies-table .company-link').first().textContent()).trim();
  await page.locator('.companies-table .company-link').first().click();
  const notice = page.getByText('Job searches skip it until one closes.');
  const limit = page.getByLabel('Most open applications allowed');
  const other = page.getByLabel('Open here but not in JobTracker');
  assert.equal(await other.count(), 0);
  await limit.fill('50');
  await limit.blur();
  await other.fill('50');
  await other.blur();
  await notice.waitFor();
  assert.ok(await page.locator('.company-header-actions .company-search-btn').isDisabled());
  await shot('company');
  await page.getByRole('button', { name: '← Back to companies' }).click();
  await page.locator('tr', { hasText: company }).getByText('At limit').waitFor();
  await shot('list');

  // Raising the limit opens the company up again; clearing it takes the second field away.
  await page.getByRole('button', { name: company, exact: true }).first().click();
  await limit.fill('900');
  await limit.blur();
  await notice.waitFor({ state: 'detached' });
  await limit.fill('');
  await limit.blur();
  await other.waitFor({ state: 'detached' });
};
