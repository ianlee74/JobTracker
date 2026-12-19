import assert from 'node:assert/strict';

import { test } from "vitest";
import { DOC_KINDS, docKindsOf, docsReady, READY_BADGE_STATUSES } from "../src/renderer/constants.js";
import { documentUrl } from "../src/renderer/api.js";
import { apiUrl } from "../src/renderer/desktop.js";

test("document helpers", () => {

  assert.deepEqual(DOC_KINDS, ['resume', 'cover_letter']);
  assert.deepEqual(READY_BADGE_STATUSES, ['new', 'Interested']);

  // docKindsOf
  assert.deepEqual(docKindsOf(undefined), [], 'undefined job');
  assert.deepEqual(docKindsOf(null), [], 'null job');
  assert.deepEqual(docKindsOf({}), [], 'no doc_kinds');
  assert.deepEqual(docKindsOf({ doc_kinds: '' }), [], 'empty string');
  assert.deepEqual(docKindsOf({ doc_kinds: 'resume' }), ['resume'], 'resume only');
  assert.deepEqual(docKindsOf({ doc_kinds: 'resume,cover_letter' }), ['resume', 'cover_letter'], 'both');
  assert.deepEqual(docKindsOf({ doc_kinds: ' resume , cover_letter ,' }), ['resume', 'cover_letter'], 'spaces and trailing comma');

  // docsReady
  assert.equal(docsReady(null), false, 'no job');
  assert.equal(docsReady({ doc_kinds: '' }), false, 'none');
  assert.equal(docsReady({ doc_kinds: 'resume' }), false, 'resume only');
  assert.equal(docsReady({ doc_kinds: 'cover_letter' }), false, 'cover letter only');
  assert.equal(docsReady({ doc_kinds: 'resume,cover_letter' }), true, 'both');
  assert.equal(docsReady({ doc_kinds: 'cover_letter,resume' }), true, 'both, reversed');
  assert.equal(docsReady({ doc_kinds: ' resume , cover_letter ,' }), true, 'both, with spaces');
  assert.equal(docsReady({ doc_kinds: 'resume,cover_letter,portfolio' }), true, 'extra unknown kind');

  console.log('test-docs: all passed');
});

// The document menu's Open and Download links (#98). Open must not carry
// download=1, so openLink opens the file instead of showing a Save dialog.
test("documentUrl", () => {
  const open = documentUrl(7, 'resume');
  assert.equal(open, apiUrl('/api/document?job=7&kind=resume'), 'Open URL');
  assert.ok(!open.includes('download=1'), 'Open URL has no download flag');

  const download = documentUrl(7, 'cover_letter', true);
  assert.equal(download, apiUrl('/api/document?job=7&kind=cover_letter&download=1'), 'Download URL');
  assert.ok(download.endsWith('&download=1'), 'Download URL ends with the download flag');
});
