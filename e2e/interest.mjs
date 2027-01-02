// Decides on New jobs with the thumbs, the reasons and the drop-down, and takes screenshots.
// Usage: node e2e/smoke.mjs <home> <out.png> e2e/interest.mjs
// The home needs a person with at least six New jobs, among them "Skills Role" (its posting_skills
// and summary filled) and "Unread Role" (both empty), and a job marked Not Interested with a reason.
// Screenshots go next to the home folder's files, as interest-*.png.
import assert from 'node:assert/strict';
import path from 'node:path';

export default async (page, app) => {
  page.setDefaultTimeout(8000);
  const home = path.dirname(await app.evaluate(({ app: a }) => a.getPath('userData')));
  const size = (w, h) => app.evaluate(({ BrowserWindow }, [x, y]) => { const b = BrowserWindow.getAllWindows()[0]; b.unmaximize(); b.setSize(x, y); }, [w, h]);
  const shot = name => page.screenshot({ path: path.join(home, `interest-${name}.png`) });
  const button = (name, exact = true) => page.getByRole('button', { name, exact });
  const stage = name => page.locator('.stages').getByRole('button', { name: new RegExp(`^${name}`) }).click();
  const detail = page.locator('.job-detail');
  const title = () => detail.locator('h2').innerText();
  const choose = name => detail.locator('.decide').getByRole('button', { name, exact: true });
  const open = name => page.locator('.job-item', { hasText: name }).click();
  const listed = name => page.locator('.job-item', { hasText: name }).count();
  const status = detail.getByLabel('Job status');
  const toast = page.locator('.decided');

  await size(1400, 1060);
  await page.emulateMedia({ colorScheme: 'light' });
  await stage('New');

  // Thumbs up: the next New job opens, and Undo brings it back.
  const first = await title();
  await choose('Interested').click();
  await toast.filter({ hasText: 'marked Interested' }).waitFor();
  assert.notEqual(await title(), first);
  assert.equal(await listed(first), 0);
  await toast.getByRole('button', { name: 'Undo' }).click();
  await page.waitForFunction(t => document.querySelector('.job-detail h2')?.innerText === t, first);
  assert.equal(await status.inputValue(), 'new');

  // Thumbs down: nothing is saved before Save, and Cancel leaves the job as it was.
  await open('Skills Role');
  await shot('buttons');
  await choose('Not interested').click();
  assert.equal(await button('Save').isDisabled(), true);
  assert.equal(await status.inputValue(), 'new');
  // What the job is stays in view while choosing.
  const about = page.getByRole('group', { name: 'About this job' });
  await about.getByText('Skills it asks for').waitFor();
  assert.match(await about.innerText(), /^Summary\n[^]*Kubernetes/);
  await button('Cancel').click();
  await choose('Not interested').click();
  await button('Not Qualified').click();
  await button('Kubernetes').click();
  const skill = page.getByLabel('Which skills are you missing?');
  await skill.fill('Zig');
  await skill.press('Enter');
  await button('Low Salary').click();
  await shot('reasons');
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.waitForTimeout(400);
  await shot('reasons-dark');
  await page.emulateMedia({ colorScheme: 'light' });
  await button('Save').click();
  await toast.filter({ hasText: 'marked Not Interested' }).waitFor();
  assert.notEqual(await title(), 'Skills Role');
  await toast.getByRole('button', { name: 'Undo' }).click();
  await page.waitForFunction(() => document.querySelector('.job-detail h2')?.innerText === 'Skills Role');
  assert.equal(await status.inputValue(), 'new');

  // A posting not read for skills offers the ones used before.
  await open('Unread Role');
  await choose('Not interested').click();
  await button('Not Qualified').click();
  await page.getByText("hasn't been read for skills yet").waitFor();
  // A duplicate goes with no other reason, and becomes a Duplicate.
  await button('Duplicate Job Post').click();
  assert.equal(await button('Not Qualified').getAttribute('aria-pressed'), 'false');
  await button('Save').click();
  await toast.filter({ hasText: 'marked Duplicate' }).waitFor();
  assert.equal(await listed('Unread Role'), 0);

  // The drop-down saves at once and then asks. Cancel goes back; Skip keeps the status.
  await open('Skills Role');
  await status.selectOption('Not Interested');
  await page.getByRole('heading', { name: "Why aren't you interested?" }).waitFor();
  await button('Cancel').click();
  await page.waitForFunction(() => document.querySelector('.job-detail .status-select')?.value === 'new');
  await status.selectOption('Not Interested');
  await page.getByRole('heading', { name: "Why aren't you interested?" }).waitFor();
  await button('Skip the reason').click();
  await toast.filter({ hasText: 'marked Not Interested' }).waitFor();
  assert.equal(await listed('Skills Role'), 0);

  // Not Interested in Company can hide its jobs; Undo shows them again.
  const company = await detail.locator('.company-heading button').first().innerText();
  const hidden = await title();
  await choose('Not interested').click();
  await button('Not Interested in Company').click();
  await page.getByLabel(`Hide all jobs from ${company} from now on`).check();
  await button('Save').click();
  await toast.waitFor();
  await page.waitForFunction(c => ![...document.querySelectorAll('.job-copy > span')].some(s => s.textContent.includes(c)), company);
  await toast.getByRole('button', { name: 'Undo' }).click();
  await page.waitForFunction(t => document.querySelector('.job-detail h2')?.innerText === t, hidden);

  // Any other list stays on the job, and shows why it was passed on.
  await page.locator('.stages summary').click();
  await stage('Not Interested');
  await open('Skills Role');
  await page.getByText('No reason given').waitFor();
  await button('Change the reasons').click();
  await button('Something else').click();
  await page.getByLabel('What was it?').fill('Too many meetings');
  await button('Too Much Travel').click();
  await button('Save').click();
  await page.getByText('Too Much Travel, Too many meetings').waitFor();
  assert.equal(await title(), 'Skills Role');
  await shot('passed');

  // The table asks under the row.
  await page.getByTitle('Table view').click();
  await page.locator('.applied-summary', { hasText: 'Too many meetings' }).click();
  assert.ok(!(await about.innerText()).includes('Summary')); // the row above has it
  await shot('table');
  await button('Cancel').click();
  await page.getByTitle('Split view').click();

  await button('Analytics').click();
  await button('All time').click();
  await page.waitForTimeout(400);
  await shot('analytics');
  await button('Jobs').click();

  await stage('New');
  await size(430, 900);
  await page.locator('.job-item').first().click();
  await choose('Not interested').click();
  await button('Not Qualified').click();
  await page.waitForTimeout(300);
  await shot('narrow');
};
