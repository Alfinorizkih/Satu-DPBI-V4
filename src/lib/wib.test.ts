import test from 'node:test';
import assert from 'node:assert/strict';
import {
  formatWibDateOnly,
  formatWibDateTime,
  formatWibRelative,
  formatWibTimeOnly,
  getWibDateKey,
  getWibYear,
  WIB_TIMEZONE,
} from './wib';

test('WIB utilities format timestamps accurately in Asia/Jakarta (UTC+7)', () => {
  assert.equal(WIB_TIMEZONE, 'Asia/Jakarta');

  // 2026-12-31 18:30:00 UTC === 2027-01-01 01:30:00 WIB
  const nyUtc = '2026-12-31T18:30:00.000Z';
  assert.equal(getWibDateKey(nyUtc), '2027-01-01');
  assert.equal(getWibYear(nyUtc), 2027);
  assert.equal(formatWibTimeOnly(nyUtc), '01.30 WIB');
  assert.ok(formatWibDateOnly(nyUtc, true).includes('2027'));
  assert.ok(formatWibDateTime(nyUtc, true).includes('01.30 WIB'));
});

test('WIB utilities handle date-only YYYY-MM-DD strings without off-by-one shift and friendly relative labels', () => {
  const dateOnly = formatWibDateOnly('2026-08-17', false);
  assert.ok(dateOnly.includes('17') && dateOnly.includes('2026'), `Unexpected date-only format: ${dateOnly}`);

  const nowRef = new Date('2026-12-22T10:00:00+07:00');
  const todaySameWib = '2026-12-22T01:15:00.000Z'; // 08.15 WIB same day
  const yesterdayWib = '2026-12-21T16:00:00+07:00';
  const olderWib = '2026-12-10T09:00:00+07:00';

  assert.equal(formatWibRelative(todaySameWib, nowRef), 'Hari ini, 08.15 WIB');
  assert.equal(formatWibRelative(yesterdayWib, nowRef), 'Kemarin, 16.00 WIB');
  assert.ok(formatWibRelative(olderWib, nowRef).includes('09.00 WIB'));
  assert.equal(formatWibRelative(null), '—');
});
