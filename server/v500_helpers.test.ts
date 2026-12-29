import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import test from 'node:test';
import {
  computeLklDueAtIso,
  computeLklRemainingSummary,
  computeThreeMonthCohortDates,
  DEFAULT_MAP_CATEGORY_COLORS,
  evaluateFormFieldVisibility,
  extractTemplateVariables,
  LKL_OBLIGATION_WINDOW_HOURS,
  resolveMapCategoryColors,
  signTenantWebhookPayload,
  validateEmailComposerDraft,
  validateWebhookTargetUrl,
} from './v500Helpers';

test('v5.0.0 helpers: computeThreeMonthCohortDates handles 3-month default and end-of-month clamping', () => {
  assert.deepEqual(computeThreeMonthCohortDates('2026-06-15'), {
    startDate: '2026-06-15',
    endDate: '2026-09-15',
    durationMonths: 3,
  });
  assert.deepEqual(computeThreeMonthCohortDates('2026-11-30', 3), {
    startDate: '2026-11-30',
    endDate: '2027-02-28',
    durationMonths: 3,
  });
  assert.deepEqual(computeThreeMonthCohortDates('2027-11-30', 3), {
    startDate: '2027-11-30',
    endDate: '2028-02-29',
    durationMonths: 3,
  });
});

test('v5.0.0 helpers: LKL 7-day obligation deadline & remaining/overdue calculations', () => {
  const start = '2026-08-01T10:00:00.000Z';
  const due = computeLklDueAtIso(start);
  assert.equal(Date.parse(due) - Date.parse(start), LKL_OBLIGATION_WINDOW_HOURS * 3600_000);

  const onTime = computeLklRemainingSummary(due, Date.parse(start) + 24 * 3600_000);
  assert.equal(onTime.isOverdue, false);
  assert.equal(onTime.daysRemaining, 6);
  assert.match(onTime.label, /Sisa 6 hari/);

  const late = computeLklRemainingSummary(due, Date.parse(due) + 26 * 3600_000);
  assert.equal(late.isOverdue, true);
  assert.match(late.label, /Terlambat 1 hari/);
});

test('v5.0.0 helpers: email variable extraction & pre-send draft validation', () => {
  const vars = extractTemplateVariables('Halo {{ nama }}, undangan {{nama_program}} di {{provinsi}}');
  assert.deepEqual(vars, ['nama', 'nama_program', 'provinsi']);

  const invalidUnknown = validateEmailComposerDraft({
    subject: 'Halo {{variabel_asing}}',
    body: 'Pesan untuk {{nama}}.',
    recipients: [{ email: 'duta@simulasi.dpbi.or.id', fullName: 'Duta Uji' }],
  });
  assert.equal(invalidUnknown.valid, false);
  assert.deepEqual(invalidUnknown.unknownVariables, ['variabel_asing']);

  const invalidEmptyRecipients = validateEmailComposerDraft({
    subject: 'Halo {{nama}}',
    body: 'Isi pengumuman resmi.',
    recipients: [],
  });
  assert.equal(invalidEmptyRecipients.valid, false);
  assert.ok(invalidEmptyRecipients.blockers.some((b) => b.includes('Minimal satu penerima')));

  const validDraft = validateEmailComposerDraft({
    subject: 'Undangan Resmi {{nama_program}}',
    body: 'Yth. {{nama}} ({{role}} — {{provinsi}}), silakan buka {{tautan}}.',
    recipients: [
      {
        email: 'korwil@simulasi.dpbi.or.id',
        fullName: 'Raka Pratama',
        role: 'Koordinator Wilayah',
        provinceName: 'Jawa Tengah',
      },
    ],
  });
  assert.equal(validDraft.valid, true);
  assert.deepEqual(validDraft.unknownVariables, []);
  assert.deepEqual(validDraft.emptyVariableWarnings, []);
});

test('v5.0.0 helpers: form branching visibility evaluation', () => {
  assert.equal(
    evaluateFormFieldVisibility(
      { key: 'alasan_khusus', condition: { dependsOnKey: 'jalur', operator: 'equals', value: 'beasiswa' } },
      { jalur: 'Beasiswa' }
    ),
    true
  );
  assert.equal(
    evaluateFormFieldVisibility(
      { key: 'alasan_khusus', condition: { dependsOnKey: 'jalur', operator: 'equals', value: 'beasiswa' } },
      { jalur: 'reguler' }
    ),
    false
  );
  assert.equal(
    evaluateFormFieldVisibility(
      { key: 'catatan', condition: { dependsOnKey: 'topik', operator: 'contains', value: 'budaya' } },
      { topik: 'Pelestarian Budaya Daerah' }
    ),
    true
  );
  assert.equal(
    evaluateFormFieldVisibility(
      { key: 'detail', condition: { dependsOnKey: 'lampiran', operator: 'not_empty' } },
      { lampiran: ['doc-1'] }
    ),
    true
  );
});

test('v5.0.0 helpers: webhook URL SSRF guard & HMAC-SHA256 signing', () => {
  assert.equal(validateWebhookTargetUrl('https://hooks.mitra-budaya.or.id/dpbi').valid, true);
  assert.equal(validateWebhookTargetUrl('http://127.0.0.1:3000/hook').valid, false);
  assert.equal(validateWebhookTargetUrl('http://localhost:8080/hook').valid, false);
  assert.equal(validateWebhookTargetUrl('http://169.254.169.254/latest/meta-data').valid, false);
  assert.equal(validateWebhookTargetUrl('http://10.0.0.5/internal').valid, false);
  assert.equal(validateWebhookTargetUrl('ftp://hooks.mitra.or.id/file').valid, false);

  const secret = 'whsec_test_secret_123456';
  const ts = 1798440000;
  const payload = JSON.stringify({ event: 'record.created', id: 'trec-1' });
  const expected = crypto.createHmac('sha256', secret).update(`${ts}.${payload}`, 'utf8').digest('hex');
  assert.equal(signTenantWebhookPayload(secret, ts, payload), expected);
});

test('v5.0.0 helpers: resolveMapCategoryColors enforces valid hex codes with clean fallback', () => {
  assert.deepEqual(resolveMapCategoryColors(null), DEFAULT_MAP_CATEGORY_COLORS);
  assert.deepEqual(resolveMapCategoryColors('{bad-json'), DEFAULT_MAP_CATEGORY_COLORS);
  assert.deepEqual(
    resolveMapCategoryColors({ aktif: '#0EA5E9', dalam_pembinaan: 'red', belum_terbentuk: '#94A3B8' }),
    {
      aktif: '#0EA5E9',
      dalam_pembinaan: DEFAULT_MAP_CATEGORY_COLORS.dalam_pembinaan,
      belum_terbentuk: '#94A3B8',
    }
  );
});
