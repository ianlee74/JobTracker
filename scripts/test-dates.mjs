// Unit tests for the jobs-list date helpers in web/src/constants.js
// (formatShortDate, isRecentlyAdded). constants.js has no imports, so node
// can load it directly.
import assert from 'node:assert/strict';
import path from 'node:path';

const { formatShortDate, isRecentlyAdded, RECENT_JOB_HOURS } =
  await import('file://' + path.resolve('web/src/constants.js').replace(/\\/g, '/'));

const MIN = 60 * 1000;
const HOUR = 60 * MIN;
const now = Date.parse('2026-12-16T15:00:00.000Z');
const ago = (ms) => ({ created_at: new Date(now - ms).toISOString() });

assert.equal(RECENT_JOB_HOURS, 24);

// isRecentlyAdded
assert.equal(isRecentlyAdded(ago(MIN), now), true, '1 minute old');
assert.equal(isRecentlyAdded(ago(23 * HOUR + 59 * MIN), now), true, '23h59m old');
assert.equal(isRecentlyAdded(ago(24 * HOUR), now), false, 'exactly 24h old');
assert.equal(isRecentlyAdded(ago(3 * 24 * HOUR), now), false, '3 days old');
assert.equal(isRecentlyAdded(ago(-HOUR), now), true, '1 hour in the future');
assert.equal(isRecentlyAdded({}, now), false, 'missing created_at');
assert.equal(isRecentlyAdded({ created_at: null }, now), false, 'null created_at');
assert.equal(isRecentlyAdded({ created_at: '' }, now), false, 'empty created_at');
assert.equal(isRecentlyAdded({ created_at: 'garbage' }, now), false, 'unparseable created_at');
assert.equal(isRecentlyAdded(null, now), false, 'no job');

// formatShortDate
const year = new Date().getFullYear();
assert.equal(formatShortDate(`${year}-12-14`), 'Dec 14', 'current year');
assert.equal(formatShortDate(`${year}-12-14T08:30:00.000Z`), 'Dec 14', 'ISO-prefixed');
assert.equal(formatShortDate(`${year - 1}-12-14`), `Dec 14, ${year - 1}`, 'another year');
assert.equal(formatShortDate(''), '', 'empty');
assert.equal(formatShortDate(null), '', 'null');
assert.equal(formatShortDate('someday'), 'someday', 'unparseable');
// Parsed as a local date, so the first of the month never slips to the 28th/29th.
assert.equal(formatShortDate('2026-03-01').replace(/, \d{4}$/, ''), 'Mar 1', 'no UTC off-by-one');
for (const tz of ['America/Los_Angeles', 'Pacific/Kiritimati', 'Asia/Tokyo']) {
  process.env.TZ = tz;
  assert.equal(formatShortDate('2026-03-01').replace(/, \d{4}$/, ''), 'Mar 1', 'no off-by-one in ' + tz);
}

console.log('test-dates: all passed');
