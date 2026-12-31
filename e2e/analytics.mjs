// Opens Analytics, checks the periods and the chart's keyboard use, and takes screenshots.
// Usage: node e2e/smoke.mjs <home with applied-to jobs> <out.png> e2e/analytics.mjs
// Screenshots go next to the home folder's files, as analytics-*.png.
import assert from 'node:assert/strict';
import path from 'node:path';

export default async (page, app) => {
  page.setDefaultTimeout(8000);
  const home = path.dirname(await app.evaluate(({ app: a }) => a.getPath('userData')));
  const size = (w, h) => app.evaluate(({ BrowserWindow }, [x, y]) => { const b = BrowserWindow.getAllWindows()[0]; b.unmaximize(); b.setSize(x, y); }, [w, h]);
  await size(1400, 1060);
  await page.getByRole('button', { name: 'Analytics', exact: true }).click();
  await page.getByRole('button', { name: '30 days' }).click(); // the last period used is remembered
  await page.getByRole('heading', { name: 'Applications per day' }).waitFor();
  assert.equal(await page.locator('.column').count(), 30);
  for (const t of ['light', 'dark']) {
    await page.emulateMedia({ colorScheme: t });
    await page.waitForTimeout(500); // the colours fade over
    await page.screenshot({ path: path.join(home, `analytics-${t}.png`) });
  }
  await page.locator('.columns').focus();
  await page.keyboard.press('End');
  await page.locator('.chart-tip').waitFor();
  await page.keyboard.press('Tab');
  assert.equal(await page.locator('.chart-tip').count(), 0);
  await page.getByRole('button', { name: 'All time' }).click();
  await page.locator('.column').last().hover();
  await page.screenshot({ path: path.join(home, 'analytics-all.png') });
  await size(760, 900);
  await page.waitForTimeout(500);
  await page.screenshot({ path: path.join(home, 'analytics-narrow.png') });
  assert.ok(await page.locator('.secondary').evaluate(el => el.scrollWidth <= el.clientWidth), 'nothing sticks out sideways');
};
