// Goes through Settings → Job search for a person who never filled it in, with the AI stubbed.
// Usage: node e2e/smoke.mjs <empty home> <out.png> e2e/search-wizard.mjs
// Screenshots go next to the home folder's files, as search-*.png.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { stubAi } from './setup-wizard.mjs';

export default async (page, app) => {
  const home = path.dirname(await app.evaluate(({ app: a }) => a.getPath('userData')));
  const resume = path.join(home, 'Resume.md');
  fs.writeFileSync(resume, '# Sam Rivera\n\nProject coordinator.');
  await app.evaluate(({ dialog, BrowserWindow }, f) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [f] });
    const w = BrowserWindow.getAllWindows()[0]; w.unmaximize(); w.setSize(1200, 800);
  }, resume);
  await page.addInitScript(stubAi);
  await page.addInitScript(() => { window.stub.ready = true; });
  await page.reload();

  const next = page.locator('.setup-pane footer button[type=submit]');
  const heading = (text) => page.locator('.setup h1', { hasText: text }).waitFor({ timeout: 10_000 });
  const settings = () => page.evaluate(() => fetch('/api/settings').then(r => r.json()));
  const shot = async (name) => {
    for (const t of ['light', 'dark']) {
      await page.emulateMedia({ colorScheme: t });
      await page.screenshot({ path: path.join(home, `search-${name}-${t}.png`) });
    }
  };
  const open = async () => {
    await page.getByRole('button', { name: 'Settings', exact: true }).click();
    await page.locator('.settings-nav-sections button', { hasText: 'Job search' }).click();
  };

  // Blank: the wizard opens by itself, and offers to read the resume.
  await open();
  await heading('Set up your job search');
  assert.ok(await next.isDisabled(), 'reading a resume needs one');
  await page.getByRole('button', { name: 'Choose file…' }).click();
  await page.getByText('✓ Resume.md').waitFor();
  await shot('0-start');
  await next.click();
  await heading('About you');
  await page.getByText('Your resume filled in some answers.').waitFor();
  assert.equal(await page.getByLabel('Your background').inputValue(), 'Drafted profile');
  await shot('1-about');
  // Only the resume's path is saved so far.
  let s = await settings();
  assert.equal(s.resume_path, resume);
  assert.equal(s.search_profile, '');

  for (const h of ['What roles', 'Where do you want', 'Pay and job type', 'Which benefits', 'Anything to avoid', 'Optional extras', 'Check your answers']) {
    await next.click();
    await heading(h);
    if (h.startsWith('Where')) {
      await page.getByRole('button', { name: 'Remove United States' }).waitFor();
      await page.getByLabel('Which countries').selectOption('CA');
      await shot('3-location');
      await page.getByLabel('Hybrid').check(); await page.getByLabel('Commute up to').fill('25'); }
    if (h.startsWith('Pay')) await page.getByLabel("What's the least").fill('150000');
  }
  await shot('8-review');
  await next.click();

  // Saved: the page takes the wizard's place, with the same answers.
  await page.getByRole('button', { name: 'Walk me through it' }).waitFor();
  s = await settings();
  assert.equal(s.search_profile, 'Drafted profile');
  assert.equal(await page.getByLabel('Cover letter instructions').count(), 0, 'on the Applying page');
  assert.deepEqual([s.search_criteria.workplace, s.search_criteria.distance, s.search_criteria.area, s.search_criteria.salary_min], [['hybrid'], 25, 'Nashville, TN', 150000]);
  assert.deepEqual(s.search_criteria.countries, ['US', 'CA']);
  assert.ok(await page.getByLabel('Hybrid').isChecked());
  assert.ok(await page.getByRole('button', { name: 'Save settings' }).isDisabled(), 'nothing left to save');

  // The save bar reaches the bottom of the page wherever it is scrolled, so nothing shows below it.
  for (const at of [0, 0.5, 1]) {
    const gap = await page.evaluate(f => {
      const m = document.querySelector('.settings-main');
      m.scrollTop = (m.scrollHeight - m.clientHeight) * f;
      return m.getBoundingClientRect().bottom - document.querySelector('.settings-actions').getBoundingClientRect().bottom;
    }, at);
    assert.ok(Math.abs(gap) < 1, `save bar gap at ${at}: ${gap}`);
    await shot(`page-${at}`);
  }

  // Cover letter instructions are on the Applying page, saved with the same form.
  const section = (name) => page.locator('.settings-nav-sections button', { hasText: name }).click();
  await section('Applying');
  await page.getByLabel('Cover letter instructions').fill('- Keep it short');
  await page.getByRole('button', { name: 'Applying, unsaved changes' }).waitFor();
  await shot('applying');
  await page.getByRole('button', { name: 'Save settings' }).click();
  await page.getByText('Unsaved changes', { exact: true }).waitFor({ state: 'detached' });
  assert.equal((await settings()).cover_letter_instructions, '- Keep it short');
  assert.equal((await settings()).search_profile, 'Drafted profile');
  await section('Job search');

  // Update from resume: proposals beside the current text, applied only when ticked.
  await page.getByLabel('Candidate profile').fill('Mine');
  await page.getByRole('button', { name: 'Update from resume…' }).click();
  await page.getByRole('button', { name: 'Fill ticked fields' }).waitFor();
  await shot('update');
  await page.getByRole('button', { name: 'Fill ticked fields' }).click();
  assert.equal(await page.getByLabel('Candidate profile').inputValue(), 'Drafted profile');

  // Analyze: each recommendation changes the form only when its button is clicked.
  const review = page.getByRole('region', { name: 'Analysis' });
  await page.getByRole('button', { name: 'Analyze', exact: true }).click();
  await review.getByText('usage limit reached.').waitFor();
  await page.evaluate(() => {
    window.stub.analysis = [
      { title: 'Your minimum pay is high for the roles you list', why: 'You ask for $150,000, but most coordinator jobs pay less, so searches would skip nearly all of them.', source: 'answers', options: [
        { label: 'Lower minimum pay', changes: [{ field: 'salary_min', value: 90000 }] },
        { label: 'Aim for senior roles', changes: [{ field: 'search_roles', find: 'Drafted role', replace: 'Senior program manager' }] }] },
      { title: 'Your profile leaves out your current title', why: 'Your resume says project coordinator.', source: 'resume', options: [
        { label: 'Add the title', changes: [{ field: 'search_profile', find: '', replace: 'Project coordinator.' }] }] },
      { title: 'Your resume lists an old city', why: 'Update the resume file.', source: 'resume', options: [] },
    ];
  });
  await review.getByRole('button', { name: 'Try again' }).click();
  await review.getByText('3 recommendations').waitFor();
  await shot('analyze');
  await review.getByRole('button', { name: 'Lower minimum pay' }).click();
  assert.equal(await page.getByLabel("What's the least").inputValue(), '90000');
  await review.getByRole('button', { name: 'Add the title' }).click();
  assert.equal(await page.getByLabel('Candidate profile').inputValue(), 'Drafted profile\nProject coordinator.');
  await review.getByRole('button', { name: 'Dismiss' }).click();
  await shot('analyze-done');
  assert.equal((await settings()).search_criteria.salary_min, 150000, 'nothing is saved yet');
  await page.getByRole('button', { name: 'Discard' }).click();
  assert.equal(await page.getByLabel("What's the least").inputValue(), '150000');
  await review.getByRole('button', { name: 'Lower minimum pay' }).waitFor();
  assert.equal(await review.getByText('Kept as is').count(), 1);
  await review.getByRole('button', { name: 'Close' }).click();
  assert.equal(await review.count(), 0);

  // Filled in, so it opens on the page; the wizard is still there to run again.
  await page.reload();
  await open();
  await page.getByRole('button', { name: 'Walk me through it' }).click();
  await heading('Set up your job search');
  // Answers already there stay, with the resume's version below to use or turn down.
  await page.evaluate(() => { window.stub.ready = true; window.stub.profile = 'Better profile'; window.stub.roles = '- Better role'; });
  await next.click();
  await heading('About you');
  const profile = page.getByRole('group', { name: 'Suggested Your background' });
  await profile.getByText('Better profile').waitFor();
  await shot('suggest');
  assert.equal(await page.getByLabel('Your background', { exact: true }).inputValue(), s.search_profile);
  await profile.getByRole('button', { name: 'Use this' }).click();
  assert.equal(await page.getByLabel('Your background', { exact: true }).inputValue(), 'Better profile');
  await next.click();
  await page.getByRole('button', { name: 'Keep mine' }).click();
  assert.equal(await page.getByLabel('Roles', { exact: true }).inputValue(), '- Drafted role');
  assert.equal(await profile.count(), 0);
  await page.getByRole('button', { name: 'See all settings' }).click();
  await page.getByRole('button', { name: 'Walk me through it' }).waitFor();
  // Unsaved edits would hold the window open.
  await page.getByRole('button', { name: 'Discard' }).click();
  console.log('search wizard: all passed');
};
