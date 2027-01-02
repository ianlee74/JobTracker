// Checks the count of active applications on Companies: it sorts, and includes ones noted by hand.
// Usage: node e2e/smoke.mjs <home with a person and jobs> <out.png> e2e/active-applications.mjs
import assert from 'node:assert/strict';
import { stubAi } from './setup-wizard.mjs';

export default async (page, app) => {
  await app.evaluate(({ BrowserWindow }) => { const w = BrowserWindow.getAllWindows()[0]; w.unmaximize(); w.setSize(1280, 800); });
  await page.addInitScript(stubAi);
  await page.addInitScript(() => { window.stub.ready = true; });
  await page.reload();
  await page.getByRole('button', { name: 'Companies', exact: true }).click();
  await page.locator('.companies-table .company-link').first().waitFor();

  const column = (await page.locator('.companies-table th').allTextContents()).findIndex(t => t.startsWith('Active'));
  const cells = page.locator(`.companies-table tbody td:nth-child(${column + 1})`);
  const counts = async () => (await cells.allTextContents()).map(Number);
  await page.locator('.companies-table th', { hasText: 'Active' }).click();
  const sorted = await counts();
  assert.deepEqual(sorted, [...sorted].sort((a, b) => b - a), 'most active first');

  // Applications the person noted on the company's page count too.
  const row = page.locator('.companies-table tbody tr').first();
  const company = (await row.locator('.company-link').textContent()).trim();
  await row.locator('.company-link').click();
  await page.getByLabel('Most open applications allowed').fill('50');
  await page.getByLabel('Most open applications allowed').blur();
  await page.getByLabel('Open here but not in JobTracker').fill('3');
  await page.getByLabel('Open here but not in JobTracker').blur();
  await page.getByText('Saved').first().waitFor();
  await page.getByRole('button', { name: '← Back to companies' }).click();
  await page.locator('tr', { hasText: company }).locator(`td:nth-child(${column + 1})`, { hasText: String(sorted[0] + 3) }).waitFor();
};
