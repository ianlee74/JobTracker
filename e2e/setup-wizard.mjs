// Goes through the first-run setup wizard at the smallest window, with the AI stubbed.
// Usage: JOBTRACKER_NO_FIRST_RUN= node e2e/smoke.mjs <empty home> <out.png> e2e/setup-wizard.mjs
// Screenshots of each step go next to the home folder's files, as wizard-*.png.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

/** Answers the AI routes in the page, so no provider is used. window.stub changes the answers. */
export function stubAi() {
  window.stub = { ready: false, draft: 'ok', runs: 0 };
  const real = window.fetch.bind(window);
  const row = (id, title, status) => ({ id, title, enabled: true, model: '', defaultModel: '', status, lastError: null });
  const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
  window.fetch = async (url, options) => {
    const p = String(url);
    if (p.includes('/api/ai-status')) return json({ api_credentials_found: window.stub.ready });
    if (p.includes('/api/ai/')) {
      return json({
        active: window.stub.ready ? 'claude-code' : null,
        ready: window.stub.ready,
        providers: [
          row('anthropic', 'Anthropic API key', { ready: false, detail: 'No API key saved.' }),
          row('claude-code', 'Claude subscription', window.stub.ready ? { ready: true, detail: 'Signed in.' } : { ready: false, detail: "Claude Code isn't installed.", installSteps: ['Run the installer.', 'Then run `claude` once to sign in.'], installUrl: 'https://code.claude.com/docs/en/setup' }),
          row('codex', 'ChatGPT subscription', { ready: false, detail: "Codex isn't signed in. Run `codex login` in a terminal." }),
          row('openai', 'OpenAI API key', { ready: false, detail: 'No API key saved.' }),
        ],
      });
    }
    if (p.includes('/api/searches/draft-from-resume')) {
      await new Promise(r => setTimeout(r, 400));
      return window.stub.draft === 'ok' ? json({ fields: { search_profile: window.stub.profile ?? 'Drafted profile', search_roles: window.stub.roles ?? '- Drafted role', search_industries: '- Drafted industry', search_categories: '', area: 'Nashville, TN', country: 'US' }, provider: 'claude-code' }) : json({ error: 'usage limit reached.' }, 400);
    }
    if (p.includes('/api/searches/analyze')) {
      await new Promise(r => setTimeout(r, 400));
      return window.stub.analysis ? json({ recommendations: window.stub.analysis, resume_checked: true, provider: 'claude-code' }) : json({ error: 'usage limit reached.' }, 400);
    }
    if (p.includes('/api/searches/run')) { window.stub.runs++; return json({ id: 1 }, 201); }
    return real(url, options);
  };
}

export default async (page, app) => {
  const home = path.dirname(await app.evaluate(({ app: a }) => a.getPath('userData')));
  const resume = path.join(home, 'Sam Rivera Resume.md');
  fs.writeFileSync(resume, '# Sam Rivera\n\nProject coordinator.');
  fs.writeFileSync(path.join(home, 'photo.png'), 'x');
  const pick = (file) => app.evaluate(({ dialog }, f) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [f] }); }, file);
  await app.evaluate(({ BrowserWindow }) => { const w = BrowserWindow.getAllWindows()[0]; w.unmaximize(); w.setSize(900, 600); });
  await page.addInitScript(stubAi);
  await page.reload();

  const next = page.locator('.setup-pane footer button[type=submit]');
  const heading = (text) => page.locator('.setup h1', { hasText: text }).waitFor({ timeout: 10_000 });
  const setup = () => page.evaluate(() => fetch('/api/setup').then(r => r.json()));
  const person = () => page.evaluate(() => fetch('/api/people').then(r => r.json()).then(p => p[0]));
  const shot = async (name) => {
    for (const t of ['light', 'dark']) {
      // Playwright pins the colour scheme, so the app's own theme setting has no effect here.
      await page.emulateMedia({ colorScheme: t });
      await page.screenshot({ path: path.join(home, `wizard-${name}-${t}.png`) });
    }
    const fits = await page.evaluate(() => {
      const s = document.querySelector('.setup-scroll');
      return s.scrollWidth <= s.clientWidth && document.querySelector('.setup footer').getBoundingClientRect().bottom <= innerHeight + 1;
    });
    assert.ok(fits, `${name} fits the smallest window`);
  };

  // Welcome
  await heading('Welcome');
  assert.equal(await page.locator('.tb-person').count(), 0, 'no app controls in the title bar');
  assert.ok(await next.isDisabled(), 'a name is needed');
  await page.getByLabel('Your name').fill('Sam Rivera');
  await page.getByLabel('Email').fill('nope');
  await next.click();
  await page.getByText('Enter a valid email address').waitFor();
  await page.getByLabel('Email').fill('sam@example.com');
  await shot('1-welcome');
  await next.click();

  // AI: none ready, then signed in elsewhere
  await heading('Choose your AI');
  assert.equal((await person()).name, 'Sam Rivera');
  await page.getByText('Run the installer.').waitFor();
  assert.equal(await next.innerText(), 'Continue without AI');
  await shot('2-ai-none');
  await page.evaluate(() => { window.stub.ready = true; window.dispatchEvent(new Event('focus')); });
  await page.getByText('✓ Signed in.').waitFor();
  await shot('2-ai');

  // Closed midway: the next start resumes here.
  assert.deepEqual(await setup(), { status: 'pending', step: 1 });
  await page.reload();
  await heading('Choose your AI');
  await page.evaluate(() => { window.stub.ready = true; });
  await page.getByRole('button', { name: 'Check again' }).click();
  await page.getByText('✓ Signed in.').waitFor();
  await next.click();

  // Resume
  await heading('Add your resume');
  await pick(path.join(home, 'photo.png'));
  await page.getByRole('button', { name: 'Choose file…' }).click();
  await page.getByText('.png file').waitFor();
  assert.ok(await next.isDisabled(), 'an unusable file is not accepted');
  await pick(resume);
  await page.getByRole('button', { name: 'Choose file…' }).click();
  await page.getByText('✓ Sam Rivera Resume.md').waitFor();
  await shot('3-resume');

  // Job search: a failed draft, then one that keeps what was typed
  await page.evaluate(() => { window.stub.draft = 'fail'; });
  await next.click();
  await heading('About you');
  await page.getByText("Couldn't read your resume: usage limit reached.").waitFor();
  await next.click();
  await heading('What roles');
  await page.evaluate(() => { window.stub.draft = 'ok'; });
  await page.getByRole('button', { name: 'Try again' }).click();
  await page.getByLabel('Roles', { exact: true }).fill('Typed by me');
  await page.getByText('From your resume', { exact: true }).waitFor();
  assert.equal(await page.getByLabel('Roles', { exact: true }).inputValue(), 'Typed by me');
  assert.equal(await page.getByLabel('Industries').inputValue(), '- Drafted industry');
  await shot('4-roles');
  await next.click();
  await heading('Where do you want to work?');
  assert.equal(await page.getByLabel('Where do you live?').inputValue(), 'Nashville, TN');
  await page.getByLabel('Remote').check();
  await shot('4-location');
  await next.click();
  await heading('Pay and job type');
  await page.getByLabel("What's the least you'd accept?").fill('60000');
  await page.getByLabel('Full-time').check();
  await shot('4-pay');
  await next.click();
  await heading('Which benefits matter?');
  await page.getByRole('radiogroup', { name: 'Health insurance' }).getByLabel('Must have').check();
  // Left in the box without Add: moving on keeps it.
  await page.getByLabel('Add your own').fill('Tuition help');
  await next.click();
  await heading('Anything to avoid');
  // Each answer is saved as its question is left.
  assert.equal(JSON.parse((await person()).search_criteria).extras[0].text, 'Tuition help');
  await page.getByRole('button', { name: 'Back', exact: true }).click();
  await shot('4-benefits');
  await next.click();
  await next.click();
  await heading('How should your cover letters');
  await next.click();
  await heading('Optional extras');
  await shot('4-extras');
  await next.click();
  await heading('Check your answers');
  await page.getByText('Pay of at least $60,000 a year').waitFor();
  await shot('4-review');
  await next.click();

  // Finish
  await heading("You're ready, Sam Rivera");
  let p = await person();
  assert.equal(p.search_profile, 'Drafted profile');
  const c = JSON.parse(p.search_criteria);
  assert.deepEqual([c.workplace, c.salary_min, c.employment, c.benefits.health], [['remote'], 60000, ['full-time'], 'must']);
  assert.equal(p.search_roles, 'Typed by me');
  assert.equal(p.search_enabled, 0);
  await shot('5-finish');
  await page.getByText('Search automatically').click();
  // The tick survives going back to change a step.
  await page.getByRole('button', { name: 'Change Job search' }).click();
  await heading('Check your answers');
  await page.getByRole('button', { name: 'Change Roles' }).click();
  await page.getByLabel('Roles', { exact: true }).fill('Changed by me');
  await next.click();
  await heading('Check your answers');
  await next.click();
  await heading("You're ready, Sam Rivera");
  assert.equal((await person()).search_roles, 'Changed by me');
  await page.getByRole('button', { name: 'Find my first jobs' }).click();
  await page.getByText('Run Sam Rivera\'s search now').waitFor();
  p = await person();
  assert.equal(p.search_enabled, 1);
  assert.equal(p.search_use_windows_task, 0);
  assert.equal(await page.evaluate(() => window.stub.runs), 1);
  assert.equal((await setup()).status, 'done');

  // It doesn't come back, but Settings can run it again with what is there.
  await page.reload();
  await page.getByText('Add a job to get started.').waitFor();
  await page.getByRole('button', { name: 'Settings' }).click();
  await page.locator('.settings-nav-sections button', { hasText: /^App$/ }).click();
  await page.getByRole('button', { name: 'Run setup again' }).click();
  await heading('Welcome');
  assert.equal(await page.getByLabel('Your name').inputValue(), 'Sam Rivera');
  assert.equal(await page.getByText('I already have JobTracker data').count(), 0);
  await page.getByRole('button', { name: 'Resume, done' }).click();
  await heading('Add your resume');
  await page.getByRole('button', { name: 'Skip this step' }).click();
  await heading('About you');
  await page.getByRole('button', { name: 'Close setup' }).click();

  // Something missing: the empty Jobs page offers to finish, at the right step.
  await page.evaluate(id => fetch('/api/settings?person=' + id, { method: 'PATCH', body: JSON.stringify({ resume_path: '' }) }), p.id);
  await page.evaluate(() => { window.stub.ready = true; });
  await page.evaluate(() => fetch('/api/settings?person=1', { method: 'PATCH', body: JSON.stringify({ email: '' }) }));
  await page.waitForTimeout(1500);
  await page.getByRole('button', { name: 'Finish setting up' }).click();
  await page.locator('.setup h1').waitFor();
  console.log('setup wizard: all passed, finish resumes at', await page.locator('.setup h1').innerText());
};
