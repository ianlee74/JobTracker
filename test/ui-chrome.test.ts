import assert from 'node:assert/strict';
import { test } from 'vitest';
import {
  parseRailMode, parseRailHidden, SETTINGS_SECTIONS, settingsSectionsFor,
  defaultSettingsSection, resolveSettingsSection, isValidEmail,
} from '../src/renderer/chrome.js';
import { jobHref } from '../src/renderer/constants.js';
import { apiUrl } from '../src/renderer/desktop.js';
import { isAppWindowUrl, isAllowedMainNavigation } from '../src/main/window-rules.js';

// The real app origin (src/main/protocol.ts), plus a dev renderer origin.
const ORIGINS = ['jobtracker://app', 'http://localhost:5173'];

test('parseRailMode', () => {
  assert.equal(parseRailMode('full'), 'full');
  assert.equal(parseRailMode('icons'), 'icons');
  assert.equal(parseRailMode(null), 'full');
  assert.equal(parseRailMode(undefined), 'full');
  assert.equal(parseRailMode(''), 'full');
  assert.equal(parseRailMode('x'), 'full');
});

test('parseRailHidden', () => {
  assert.equal(parseRailHidden('1'), true);
  assert.equal(parseRailHidden('true'), true);
  for (const v of ['0', 'false', '', 'yes', null, undefined]) assert.equal(parseRailHidden(v), false, String(v));
});

test('SETTINGS_SECTIONS', () => {
  assert.deepEqual(SETTINGS_SECTIONS.map(s => s.id), ['profile', 'job-search', 'resume', 'ai', 'mcp', 'skills', 'data', 'app']);
  assert.deepEqual(SETTINGS_SECTIONS.map(s => s.label), ['Profile', 'Job search', 'Resume & documents', 'AI', 'MCP connections', 'Skills', 'Data', 'App']);
  assert.deepEqual(SETTINGS_SECTIONS.map(s => s.group), ['person', 'person', 'person', 'app', 'app', 'app', 'app', 'app']);
});

test('settings section helpers', () => {
  assert.equal(defaultSettingsSection(true), 'profile');
  assert.equal(defaultSettingsSection(false), 'ai');
  assert.equal(settingsSectionsFor(true).length, 8);
  assert.ok(settingsSectionsFor(false).every(s => s.group === 'app'));
  assert.deepEqual(settingsSectionsFor(false).map(s => s.id), ['ai', 'mcp', 'skills', 'data', 'app']);
  assert.equal(resolveSettingsSection('job-search', true), 'job-search');
  assert.equal(resolveSettingsSection('data', false), 'data');
  assert.equal(resolveSettingsSection('nope', true), 'profile');
  assert.equal(resolveSettingsSection(undefined, false), 'ai');
  assert.equal(resolveSettingsSection('profile', false), 'ai');
  assert.equal(resolveSettingsSection('resume', false), 'ai');
});

test('isValidEmail', () => {
  assert.equal(isValidEmail(''), true);
  assert.equal(isValidEmail('a@b.co'), true);
  assert.equal(isValidEmail('a@b'), false);
  assert.equal(isValidEmail('a b@c.d'), false);
  assert.equal(isValidEmail('@c.d'), false);
});

test('jobHref', () => {
  assert.equal(jobHref('www.acme.com/jobs/1'), 'https://www.acme.com/jobs/1');
  assert.equal(jobHref('acme.com/x'), 'https://acme.com/x');
  assert.equal(jobHref('localhost:3000/x'), 'https://localhost:3000/x');
  assert.equal(jobHref('C:\\jobs\\x.html'), 'C:\\jobs\\x.html');
  assert.equal(jobHref('jobs'), 'jobs');
  assert.equal(jobHref('https://a.b/c'), 'https://a.b/c');
  assert.equal(jobHref('http://a.b'), 'http://a.b');
  assert.equal(jobHref('mailto:x@y.z'), 'mailto:x@y.z');
  assert.equal(jobHref('file:///C:/x.html'), apiUrl('/api/local-file?url=' + encodeURIComponent('file:///C:/x.html')));
  assert.equal(jobHref(''), '');
  assert.equal(jobHref(null), '');
  assert.equal(jobHref(undefined), '');
  assert.equal(jobHref('/relative'), '/relative');
});

test('custom-scheme URLs have no usable origin in node', () => {
  // Why window-rules.ts compares protocol + host instead of URL.origin.
  assert.equal(new URL('jobtracker://app/').origin, 'null');
  assert.equal(new URL('jobtracker://app').pathname, '');
});

test('isAppWindowUrl', () => {
  assert.equal(isAppWindowUrl('jobtracker://app/?editJob=5', ORIGINS), true);
  assert.equal(isAppWindowUrl('jobtracker://app/index.html?editJob=5', ORIGINS), true);
  assert.equal(isAppWindowUrl('jobtracker://app/api/interested-email/preview?person=1', ORIGINS), true);
  assert.equal(isAppWindowUrl('http://localhost:5173/?editJob=5', ORIGINS), true);
  assert.equal(isAppWindowUrl('jobtracker://app/www.acme.com/job', ORIGINS), false);
  assert.equal(isAppWindowUrl('jobtracker://app/api/document?job=1&kind=resume', ORIGINS), false);
  assert.equal(isAppWindowUrl('jobtracker://app/', ORIGINS), false);
  assert.equal(isAppWindowUrl('jobtracker://other/?editJob=5', ORIGINS), false);
  assert.equal(isAppWindowUrl('https://evil.example/?editJob=5', ORIGINS), false);
  assert.equal(isAppWindowUrl('not a url', ORIGINS), false);
});

test('isAllowedMainNavigation', () => {
  assert.equal(isAllowedMainNavigation('jobtracker://app/', ORIGINS), true);
  assert.equal(isAllowedMainNavigation('jobtracker://app', ORIGINS), true);
  assert.equal(isAllowedMainNavigation('jobtracker://app/index.html?x=1', ORIGINS), true);
  assert.equal(isAllowedMainNavigation('http://localhost:5173/', ORIGINS), true);
  assert.equal(isAllowedMainNavigation('jobtracker://app/foo', ORIGINS), false);
  assert.equal(isAllowedMainNavigation('jobtracker://app/api/x', ORIGINS), false);
  assert.equal(isAllowedMainNavigation('jobtracker://app/www.acme.com/job', ORIGINS), false);
  assert.equal(isAllowedMainNavigation('https://example.com/', ORIGINS), false);
});
