// Unit tests for the document helpers in web/src/constants.js (DOC_KINDS,
// docKindsOf, docsReady, READY_BADGE_STATUSES). constants.js has no imports,
// so node can load it directly.
import assert from 'node:assert/strict';
import path from 'node:path';

const { DOC_KINDS, docKindsOf, docsReady, READY_BADGE_STATUSES } =
  await import('file://' + path.resolve('web/src/constants.js').replace(/\\/g, '/'));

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
