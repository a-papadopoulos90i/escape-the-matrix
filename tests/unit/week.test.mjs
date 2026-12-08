import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as dates from '../../js/dates.js';
import { weekDays, weekLabel } from '../../js/week.js';

test('a week runs Sunday to Saturday, whichever of its days is asked about', () => {
  const week = ['2026-12-06', '2026-12-07', '2026-12-08', '2026-12-09', '2026-12-10', '2026-12-11', '2026-12-12'];
  for (const key of week) assert.deepEqual(weekDays(dates, key), week);
  assert.equal(weekDays(dates, '2026-12-13')[0], '2026-12-13'); // Sunday starts the next one
});

test('a week is named by its first and last day, with both months (or years) when it crosses one', () => {
  assert.equal(weekLabel(dates, '2026-12-08'), '6 - 12 Dec');
  assert.equal(weekLabel(dates, '2026-12-01'), '29 Nov - 5 Dec');
  assert.equal(weekLabel(dates, '2026-12-31'), '27 Dec - 2 Jan');
  assert.deepEqual(weekDays(dates, '2026-10-26'), ['2026-10-25', '2026-10-26', '2026-10-27', '2026-10-28', '2026-10-29', '2026-10-30', '2026-10-31']); // the clocks change on the 25th
});
