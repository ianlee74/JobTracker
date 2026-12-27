import assert from 'node:assert/strict';
import fs from 'node:fs';
import { beforeEach, test, vi } from 'vitest';
import { readConfig, writeConfig } from '../src/core/config.js';
import { files } from '../src/core/paths.js';
import { compareVersions, markSeen, parseChanges, releasesSince, whatsNew } from '../src/main/whats-new.js';

const pr = (title: string, n = 1) => `* ${title} by @ianlee74 in https://github.com/ianlee74/JobTracker/pull/${n}`;
const release = (version: string, ...titles: string[]) => ({
  tag_name: `v${version}`, draft: false, published_at: '2026-12-26T20:57:24Z',
  body: `## What's Changed\n${titles.map(t => pr(t)).join('\n')}\n\n\n**Full Changelog**: https://github.com/ianlee74/JobTracker/compare/a...b`,
});
const answers = (...pages: any[][]) => {
  const fn = vi.fn(async (_url: string, _init: RequestInit) => new Response(JSON.stringify(pages[fn.mock.calls.length - 1] ?? [])));
  return fn;
};

beforeEach(() => {
  delete process.env.JOBTRACKER_NO_FIRST_RUN;
  fs.rmSync(files.config(), { force: true });
});

test('versions compare as numbers', () => {
  assert.ok(compareVersions('2.6.10', '2.6.9') > 0);
  assert.ok(compareVersions('2.10.0', '3.0.0') < 0);
  assert.equal(compareVersions('v2.6.5', '2.6.5'), 0);
});

test('parseChanges keeps the PR titles that change the app', () => {
  assert.deepEqual(parseChanges(release('1.0.0',
    'feat: Customize a suggested draft', 'Docs: landing page', 'Tests: pass on macOS', 'Release: 2.1.0',
    '#98: View documents', 'Assistant: stay by the form', 'feat: tailored documents').body), [
    'Customize a suggested draft', 'View documents', 'Assistant: stay by the form', 'Tailored documents',
  ]);
  assert.deepEqual(parseChanges(release('1.0.0', 'A').body + '\n## New Contributors\n* @x made their first contribution in https://github.com/ianlee74/JobTracker/pull/1'), ['A']);
  assert.deepEqual(parseChanges(''), []);
  assert.deepEqual(parseChanges(null), []);
});

test('releasesSince takes every release after the last version up to this one, newest first', () => {
  const list = [release('2.6.9', 'C'), release('2.6.11', 'E'), release('2.6.10', 'D'), release('2.6.8', 'B'),
    { ...release('2.6.10', 'Draft'), draft: true }, release('2.6.7', 'Docs: x'), release('2.6.6', 'A')];
  assert.deepEqual(releasesSince(list, '2.6.6', '2.6.10').map(r => r.version), ['2.6.10', '2.6.9', '2.6.8']);
  assert.deepEqual(releasesSince(list, null, '2.6.10').map(r => r.version), ['2.6.10']);
});

test('the changes show until they are seen', async () => {
  writeConfig({ whatsNewSeen: '2.6.3' });
  const list = [release('2.6.5', 'B'), release('2.6.4', 'A'), release('2.6.3', 'Old')];
  for (let i = 0; i < 2; i++) {
    const n = await whatsNew('2.6.5', answers(list));
    assert.equal(n?.since, '2.6.3');
    assert.deepEqual(n?.releases.map(r => r.changes), [['B'], ['A']]);
  }
  markSeen('2.6.5');
  const fetchFn = answers(list);
  assert.equal(await whatsNew('2.6.5', fetchFn), null);
  // An older build doesn't move the mark back.
  assert.equal(await whatsNew('2.6.4', fetchFn), null);
  assert.equal(readConfig().whatsNewSeen, '2.6.5');
  assert.equal(fetchFn.mock.calls.length, 0);
});

test('it reads more pages until the last version', async () => {
  writeConfig({ whatsNewSeen: '1.0.0' });
  const page = Array.from({ length: 100 }, (_, i) => release(`1.0.${150 - i}`, `Change ${150 - i}`));
  const rest = Array.from({ length: 51 }, (_, i) => release(`1.0.${50 - i}`, `Change ${50 - i}`));
  const fetchFn = answers(page, rest);
  assert.equal((await whatsNew('1.0.150', fetchFn))?.releases.length, 150);
  assert.equal(fetchFn.mock.calls.length, 2);
});

test('a failed fetch keeps the changes for later; nothing to show marks them seen', async () => {
  writeConfig({ whatsNewSeen: '2.6.4' });
  await assert.rejects(whatsNew('2.6.5', async () => new Response('', { status: 403 })));
  assert.equal(readConfig().whatsNewSeen, '2.6.4');
  assert.equal(await whatsNew('2.6.5', answers([release('2.6.5', 'Docs: x')])), null);
  assert.equal(readConfig().whatsNewSeen, '2.6.5');
});

test('no recorded version: a new install shows nothing, an existing one shows this release', async () => {
  writeConfig({ setup: { status: 'pending', step: 0 } });
  const list = [release('2.6.5', 'B'), release('2.6.4', 'A')];
  assert.equal(await whatsNew('2.6.5', answers(list)), null);
  assert.equal(readConfig().whatsNewSeen, '2.6.5');

  fs.rmSync(files.config());
  writeConfig({ setup: { status: 'done', step: 0 } });
  const n = await whatsNew('2.6.5', answers(list));
  assert.equal(n?.since, null);
  assert.deepEqual(n?.releases.map(r => r.version), ['2.6.5']);
});
