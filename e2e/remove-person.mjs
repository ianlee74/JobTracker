// Removes a person from Settings → Profile. Use a throwaway home: its first person is really removed.
// Usage: node e2e/smoke.mjs <home with a person who has jobs> <out.png> e2e/remove-person.mjs
import assert from 'node:assert/strict';
import path from 'node:path';

export default async (page, app) => {
  const home = path.dirname(await app.evaluate(({ app: a }) => a.getPath('userData')));
  const api = (url, options) => page.evaluate(async ([u, o]) => (await fetch(u, o)).json(), [url, options]);
  await app.evaluate(({ BrowserWindow }) => { const w = BrowserWindow.getAllWindows()[0]; w.unmaximize(); w.setSize(1280, 860); });
  const select = page.getByLabel('Show jobs for this person');
  const name = await select.locator('option:checked').textContent();
  const remove = page.getByRole('button', { name: `Remove ${name}…` });
  const people = await api('/api/people');

  for (const p of people.filter(x => x.name !== name)) await api(`/api/people/${p.id}`, { method: 'DELETE' });
  await page.reload();
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await remove.waitFor();
  assert.ok(await remove.isDisabled(), 'the only person stays');

  await api('/api/people', { method: 'POST', body: JSON.stringify({ name: 'Someone Else' }) });
  await page.locator('button.settings-remove-btn:enabled').waitFor();
  await remove.click();
  await page.getByText(`Remove ${name} and their`).waitFor();
  await page.locator('.settings-remove').scrollIntoViewIfNeeded();
  await page.screenshot({ path: path.join(home, 'remove-person-ask.png') });
  await page.getByRole('button', { name: 'Keep', exact: true }).click();
  assert.equal((await api('/api/people')).length, 2, 'Keep removes nobody');

  // An unsaved edit goes with the person, without a question.
  await page.getByLabel('Preferred name').fill('Unsaved');
  await remove.click();
  await page.getByRole('button', { name: 'Remove', exact: true }).click();
  await page.waitForFunction(() => document.querySelector('.person-select')?.selectedOptions[0]?.textContent === 'Someone Else');
  await page.locator('.settings-shell').waitFor({ state: 'detached' });
  assert.deepEqual((await api('/api/people')).map(p => [p.name, p.job_count]), [['Someone Else', 0]]);
  assert.ok((await api('/api/data')).backupCount > 0, 'the data was backed up first');
};
