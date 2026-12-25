import test from 'node:test';
import assert from 'node:assert/strict';
import {
  formatPersonalizedGreeting,
  formatWibDateOnly,
  formatWibDateTime,
  formatWibRelative,
  formatWibTimeOnly,
  getRoleCompanionMessage,
  getWibDateKey,
  getWibHour,
  getWibTimeGreeting,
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

test('WIB time-based greeting matches exact Pagi, Siang, Sore, and Malam brackets in Asia/Jakarta', () => {
  // 21:00 UTC === 04:00 WIB (Pagi start)
  assert.equal(getWibHour('2026-12-25T21:00:00.000Z'), 4);
  assert.deepEqual(getWibTimeGreeting('2026-12-25T21:00:00.000Z').fullText, 'Selamat pagi! Semoga harimu menyenangkan.');
  assert.equal(getWibTimeGreeting('2026-12-25T03:59:00+07:00').period, 'malam');
  assert.equal(getWibTimeGreeting('2026-12-25T10:59:00+07:00').fullText, 'Selamat pagi! Semoga harimu menyenangkan.');

  // Siang (11:00 - 14:59 WIB)
  assert.equal(getWibTimeGreeting('2026-12-25T11:00:00+07:00').fullText, 'Selamat siang! Tetap semangat menjalankan aktivitas.');
  assert.equal(getWibTimeGreeting('2026-12-25T14:59:00+07:00').fullText, 'Selamat siang! Tetap semangat menjalankan aktivitas.');

  // Sore (15:00 - 17:59 WIB)
  assert.equal(getWibTimeGreeting('2026-12-25T15:00:00+07:00').fullText, 'Selamat sore! Bagaimana aktivitasmu hari ini?');
  assert.equal(getWibTimeGreeting('2026-12-25T17:59:00+07:00').fullText, 'Selamat sore! Bagaimana aktivitasmu hari ini?');

  // Malam (18:00 - 03:59 WIB)
  assert.equal(getWibTimeGreeting('2026-12-25T18:00:00+07:00').fullText, 'Selamat malam! Terima kasih sudah menyempatkan waktu.');
  assert.equal(getWibTimeGreeting('2026-12-25T00:15:00+07:00').fullText, 'Selamat malam! Terima kasih sudah menyempatkan waktu.');
});

test('Personalized greeting includes fullName cleanly and falls back gracefully when unavailable', () => {
  const morning = new Date('2026-12-25T08:00:00+07:00');
  const named = formatPersonalizedGreeting('  Siti   Rahmawati  ', morning);
  assert.equal(named.hasName, true);
  assert.equal(named.headline, 'Halo, Siti Rahmawati');
  assert.equal(named.greetingText, 'Selamat pagi! Semoga harimu menyenangkan.');

  const emptyName = formatPersonalizedGreeting('   ', morning);
  assert.equal(emptyName.hasName, false);
  assert.equal(emptyName.headline, 'Selamat pagi! Semoga harimu menyenangkan.');
  assert.equal(emptyName.greetingText, '');
  assert.ok(!emptyName.headline.includes('Halo,'));
});

test('Role companion messages provide warm, role-tailored copy across DPBI roles', () => {
  const dutaMsg = getRoleCompanionMessage('duta', { provinceName: 'Jawa Tengah' });
  assert.ok(dutaMsg.includes('Jawa Tengah'));

  const korwilMsg = getRoleCompanionMessage('koordinator_wilayah', { provinceName: 'Bali' });
  assert.ok(korwilMsg.includes('Bali'));

  const pengurusMsg = getRoleCompanionMessage('pengurus_nasional', { bidang: 'Bidang Kebudayaan' });
  assert.ok(pengurusMsg.includes('Bidang Kebudayaan'));

  const mitraMsg = getRoleCompanionMessage('mitra', { organizationName: 'Yayasan Aksara' });
  assert.ok(mitraMsg.includes('Yayasan Aksara'));

  const roles = ['super_admin', 'wakil_super_admin', 'penanggung_jawab', 'sekretariat_nasional', 'alumni', 'unknown'];
  for (const r of roles) {
    const msg = getRoleCompanionMessage(r);
    assert.ok(msg.length > 25);
  }
});

