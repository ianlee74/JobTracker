// Adds a second person through the setup wizard at the smallest window, with the AI stubbed.
// Usage: node e2e/smoke.mjs <empty home> <out.png> e2e/person-wizard.mjs
// Screenshots go next to the home folder's files, as person-*.png.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { stubAi } from './setup-wizard.mjs';

export default async (page, app) => {
  const home = path.dirname(await app.evaluate(({ app: a }) => a.getPath('userData')));
  const file = (name, text) => { const p = path.join(home, name); fs.writeFileSync(p, text); return p; };
  const resume = file('Sam Rivera Resume.md', '# Sam Rivera\n\nProject coordinator.');
  const answers = file('Sam answers.md', '# Answers');
  const pick = (f) => app.evaluate(({ dialog }, p) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [p] }); }, f);
  await app.evaluate(({ BrowserWindow }) => { const w = BrowserWindow.getAllWindows()[0]; w.unmaximize(); w.setSize(900, 600); });
  await page.addInitScript(stubAi);
  await page.reload();
  await page.evaluate(() => { window.stub.ready = true; });

  const next = page.locator('.setup-pane footer button[type=submit]');
  const heading = (text) => page.locator('.setup h1', { hasText: text }).waitFor({ timeout: 10_000 });
  const people = () => page.evaluate(() => fetch('/api/people').then(r => r.json()));
  const add = () => page.locator('.person-select').selectOption('__add__');
  const shot = async (name) => {
    for (const t of ['light', 'dark']) {
      await page.emulateMedia({ colorScheme: t });
      await page.screenshot({ path: path.join(home, `person-${name}-${t}.png`) });
    }
    const fits = await page.evaluate(() => {
      const s = document.querySelector('.setup-scroll');
      return s.scrollWidth <= s.clientWidth && document.querySelector('.setup footer').getBoundingClientRect().bottom <= innerHeight + 1;
    });
    assert.ok(fits, `${name} fits the smallest window`);
  };

  // Cancelling adds nobody.
  await add();
  await heading('Who are you adding?');
  assert.deepEqual(await page.locator('.setup-nav li').allInnerTexts().then(t => t.map(x => x.replace(/^\d\s*/, ''))), ['Name', 'Resume', 'Job search', 'Applying', 'Finish']);
  assert.ok(await next.isDisabled(), 'a name is needed');
  await page.getByRole('button', { name: 'Cancel' }).click();
  await page.getByText('Add a job to get started.').waitFor();
  assert.equal((await people()).length, 1);

  // Name: one already taken is refused, and going back doesn't add them twice.
  await add();
  await page.getByLabel('Name').fill('Default');
  await next.click();
  await page.getByText('already exists').waitFor();
  await page.getByLabel('Name').fill('Sam');
  await page.getByLabel('Email').fill('sam@example.com');
  await shot('1-name');
  await next.click();
  await heading('Add their resume');
  await page.getByRole('button', { name: 'Back', exact: true }).click();
  await page.getByLabel('Name').fill('Sam Rivera');
  await next.click();
  await heading('Add their resume');
  assert.deepEqual((await people()).map(p => [p.name, p.email]).sort(), [['Default', ''], ['Sam Rivera', 'sam@example.com']]);

  // Left midway: the empty Jobs page carries on with this person, still without the AI step.
  await page.getByRole('button', { name: 'Close setup' }).click();
  assert.equal(await page.locator('.person-select option:checked').innerText(), 'Sam Rivera');
  await page.getByRole('button', { name: 'Finish setting up' }).click();
  await heading('Add their resume');
  await pick(resume);
  await page.getByRole('button', { name: 'Choose file…' }).click();
  await page.getByText('✓ Sam Rivera Resume.md').waitFor();
  await shot('2-resume');
  await next.click();

  // Job search: drafted from their resume
  await heading('About you');
  await page.getByText('From your resume', { exact: true }).waitFor();
  await next.click();
  await heading('What roles');
  await page.getByRole('button', { name: 'Skip the rest' }).click();

  // Applying
  await heading('Applying for jobs');
  await pick(answers);
  await page.getByRole('button', { name: 'Choose file…' }).click();
  await page.getByText('✓ Sam answers.md').waitFor();
  await page.getByLabel('Preferred name').fill('Sammy');
  await page.getByLabel('Cover letter instructions').fill('Keep it short');
  await shot('3-applying');
  await next.click();

  // Finish
  await heading('Sam Rivera is ready');
  await shot('4-finish');
  const sam = (await people()).find(p => p.name === 'Sam Rivera');
  assert.deepEqual([sam.resume_path, sam.answers_path, sam.preferred_name, sam.cover_letter_instructions, sam.search_profile], [resume, answers, 'Sammy', 'Keep it short', 'Drafted profile']);
  await page.getByRole('button', { name: 'Find their first jobs' }).click();
  await page.getByText("Run Sam Rivera's search now").waitFor();
  const first = (await people()).find(p => p.name === 'Default');
  assert.deepEqual([first.resume_path, first.search_profile], ['', ''], 'the first person is untouched');
  console.log('person wizard: all passed');
};
