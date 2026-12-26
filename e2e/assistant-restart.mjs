// Restarts the built app while the assistant fills in a form, and checks that it carries on in the
// same browser tab. Uses your real Claude subscription and browser (Claude in Chrome), a form
// served from this computer and a scratch database.
// Usage: npm run build, then node e2e/assistant-restart.mjs <empty scratch folder>
import { _electron as electron } from 'playwright-core';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';

const home = path.resolve(process.argv[2]);
const data = path.join(home, 'data');
fs.mkdirSync(data, { recursive: true });
fs.copyFileSync('test/fixtures/legacy/jobtracker.db', path.join(data, 'jobtracker.db'));
fs.writeFileSync(path.join(home, 'config.json'), JSON.stringify({ allowPageCode: false, providers: [{ id: 'claude-code', enabled: true, model: 'sonnet' }] }));
const answers = path.join(home, 'answers.md');
// No contact details: password managers put their own frames on those, which can block Claude's clicks.
const known = { 'Notice period': 'Two weeks', 'Years of experience': '12', 'Preferred work setting': 'Remote', 'Languages spoken': 'English' };
const asked = 'Favorite project so far'; // not in the answers, so Claude has to ask
fs.writeFileSync(answers, `# Answers\n\n## Personal / Contact\n\n| Question | Answer |\n| -------- | ------ |\n${Object.entries(known).map(([q, a]) => `| ${q} | ${a} |`).join('\n')}\n`);

// The form tells the server each field that is filled in, so the restart can come midway.
const seen = { loads: 0, filled: [], submitted: [] };
const server = http.createServer((q, r) => {
  const u = new URL(q.url, 'http://x');
  r.setHeader('content-type', 'text/html');
  if (u.pathname === '/filled') { seen.filled.push(u.searchParams.get('f')); return r.end(); }
  if (u.pathname === '/sent') { seen.submitted.push(Object.fromEntries(u.searchParams)); return r.end('<title>Received</title><h1>Thank you. Your application was received.</h1>'); }
  if (u.pathname !== '/job') { r.statusCode = 404; return r.end(); }
  seen.loads++;
  r.end(`<title>Project Coordinator at Acme Test</title><h1>Project Coordinator</h1><p>Apply below.</p><form action="/sent">${[...Object.keys(known), asked].map(f => `<p><label>${f} <input name="${f}" required onchange="fetch('/filled?f=' + encodeURIComponent(this.name))"></label></p>`).join('')}<button>Submit application</button></form>`);
}).listen(0, '127.0.0.1');
await new Promise(r => server.once('listening', r));
const t0 = Date.now();
const log = (...a) => console.log(`${((Date.now() - t0) / 1000).toFixed(0)}s`, ...a);

const temp = path.join(home, 'temp'); // not the one a running JobTracker uses
fs.mkdirSync(temp, { recursive: true });
async function launch() {
  const app = await electron.launch({ args: [path.resolve('.')], env: { ...process.env, TEMP: temp, TMP: temp, TMPDIR: temp, JOBTRACKER_HOME: home, ANTHROPIC_API_KEY: '', JOBTRACKER_NO_FIRST_RUN: '1' } });
  const page = await app.firstWindow();
  await page.waitForLoadState('domcontentloaded');
  return { app, page };
}
const api = (page, url, method = 'GET', body) => page.evaluate(([u, m, b]) => fetch(u, { method: m, body: b && JSON.stringify(b), headers: { 'Content-Type': 'application/json' } }).then(r => r.json()), [url, method, body]);
async function until(what, check, ms = 75_000) {
  for (const end = Date.now() + ms; Date.now() < end; await new Promise(r => setTimeout(r, 250))) if (await check()) return log(what);
    else await refuse();
  throw new Error(`Timed out waiting for: ${what}. ${JSON.stringify(seen)}`);
}
// Anything else Claude asks permission for isn't needed here.
async function refuse() {
  const no = page.locator('.assistant-ask button', { hasText: /^Don't (allow|save)$/ }).first();
  if (await no.isVisible().catch(() => false)) {
    log('refused:', await page.locator('.assistant-ask strong, .assistant-ask legend').first().innerText());
    await no.click().catch(() => {});
  }
}
async function crash() {
  // The app itself: app.process() can be a launcher. Claude finds its pipes closed and exits.
  process.kill(await app.evaluate(() => process.pid), 'SIGKILL');
  await new Promise(r => setTimeout(r, 2000));
}
const panel = page => page.locator('.assistant-log').innerText();
let id, person;
const status = async page => (await api(page, `/api/application-queue?person=${person}`)).queue.find(q => q.job_id === id)?.status;
const savedFile = () => JSON.parse(fs.readFileSync(path.join(data, 'assistant', `${person}.json`), 'utf8'));

let { app, page } = await launch();
try {
  person = (await api(page, '/api/people')).find(p => p.name === 'Ann Example').id;
  await api(page, `/api/people/${person}`, 'PATCH', { answers_path: answers });
  const added = await api(page, '/api/jobs', 'POST', { person_id: person, title: 'Project Coordinator', company: 'Acme Test', url: `http://127.0.0.1:${server.address().port}/job`, status: 'Interested' });
  id = added.id ?? added.jobs?.[0]?.id ?? added.job?.id;
  assert(id, JSON.stringify(added));
  await api(page, `/api/application-queue?person=${person}`, 'POST', { job_ids: [id] });
  await page.evaluate(p => localStorage.setItem('jobtracker-person', String(p)), person);
  await page.reload();
  await page.locator('button', { hasText: 'Resume 1 unfinished' }).first().click();
  await until('first fields filled in', () => seen.filled.length >= 1);
  await app.close(); // quits as an update does
  const before = savedFile();
  log('quit midway', JSON.stringify(seen), 'session', before.sessionId);
  assert.equal(before.paused, true);
  assert.equal(seen.loads, 1);

  ({ app, page } = await launch());
  await page.locator('button[aria-label^="Assistant"]').click();
  await until('conversation restored', async () => (await panel(page)).includes(`Resume #${id}`), 10_000);
  assert.equal(await page.locator('.assistant-status').innerText(), 'Paused');
  await page.screenshot({ path: path.join(home, 'paused.png') });
  await page.locator('.assistant button', { hasText: 'Resume 1 unfinished' }).click();
  const question = () => page.locator('.assistant-ask textarea');
  await until('question asked', async () => (await question().count()) > 0 && (await status(page)) === 'needs_you');
  assert.equal(seen.loads, 1, 'the form was opened again instead of carried on with');
  await new Promise(r => setTimeout(r, 1500));
  assert.equal(savedFile().sessionId, before.sessionId);

  // A crash: nothing gets to clean up. The question is still there, and answering it carries on.
  await crash();
  ({ app, page } = await launch());
  await page.locator('button[aria-label^="Assistant"]').click();
  await question().first().fill('The library move');
  await page.locator('.assistant-ask button', { hasText: 'Answer' }).first().click();
  await until('form finished', async () => (await status(page)) === 'ready');
  await until('Claude is idle', async () => (await page.locator('.assistant-status').innerText()) === 'Ready');
  assert.equal(seen.loads, 1);
  await new Promise(r => setTimeout(r, 1500));

  // Again, and the filled-in form can still be approved.
  await crash();
  ({ app, page } = await launch());
  await page.locator('button[aria-label^="Assistant"]').click();
  await page.locator('.assistant button', { hasText: 'Approve and submit' }).click({ timeout: 10_000 });
  await until('submitted', () => seen.submitted.length > 0);
  await until('recorded as applied', async () => (await api(page, `/api/jobs/${id}`)).status === 'Applied');
  assert.equal(seen.loads, 1);
  assert.deepEqual(seen.submitted, [{ ...known, [asked]: 'The library move' }]);
  await page.screenshot({ path: path.join(home, 'done.png') });
  log('PASS');
} catch (err) {
  await page.screenshot({ path: path.join(home, 'failed.png') }).catch(() => {});
  console.log(await page.locator('.assistant').innerText().catch(() => ''));
  throw err;
} finally {
  await app.close().catch(() => {});
  server.close();
}
