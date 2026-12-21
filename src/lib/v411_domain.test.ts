import test from 'node:test';
import assert from 'node:assert/strict';
import {
  describeMemberCodeKind,
  generateCsprngMemberCode,
  isLegacyMemberCode,
  isValidMemberCodeFormat,
} from './memberCode';
import {
  deriveCanonicalAccountStatus,
  evaluatePersonnelVerificationStatus,
} from './personnelSync';
import {
  autoMapImportHeaders,
  buildImportErrorCsv,
  isUnsafeArchiveEntryPath,
  matchBulkDocumentFilename,
  validateAndNormalizeImportRows,
} from './bulkImport';
import {
  buildDistributionDedupeKey,
  generatePromoCopy,
  isEligibleForAutoPromo,
} from './publicationPromo';

test('memberCode: CSPRNG generation distinguishes Duta vs Staff and preserves legacy codes', () => {
  const seen = new Set<string>();
  const dutaCode = generateCsprngMemberCode('duta', 2026, (c) => seen.has(c));
  const staffCode = generateCsprngMemberCode('sekretariat_nasional', 2026, (c) => seen.has(c));

  assert.match(dutaCode, /^DPBI-2026-[A-F0-9]{8}$/);
  assert.match(staffCode, /^STAF-2026-[A-F0-9]{8}$/);
  assert.equal(isValidMemberCodeFormat(dutaCode), true);
  assert.equal(isValidMemberCodeFormat(staffCode), true);
  assert.equal(isLegacyMemberCode('DPBI-2026-0001'), true);
  assert.equal(isValidMemberCodeFormat('DPBI-2026-0001'), true);
  assert.equal(describeMemberCodeKind('DPBI-2026-0001').isLegacy, true);
  assert.equal(describeMemberCodeKind(staffCode).kind, 'staf');

  // Collision retry verification
  let forcedHits = 0;
  const deduped = generateCsprngMemberCode('duta', 2026, () => {
    forcedHits += 1;
    return forcedHits <= 2;
  });
  assert.match(deduped, /^DPBI-2026-[A-F0-9]{8}$/);
  assert.equal(forcedHits, 3);
});

test('personnelSync: separates account status cleanly from document verification status', () => {
  const activeAccount = deriveCanonicalAccountStatus({
    user: { id: 'u1', account_status: 'aktif', is_active: 1, role: 'duta' },
    latestInvitation: { status: 'diterima' },
  });
  assert.equal(activeAccount.accountStatus, 'aktif');
  assert.equal(activeAccount.hasAccount, true);

  const expiredInvite = deriveCanonicalAccountStatus({
    user: null,
    latestInvitation: { status: 'terkirim', expires_at: '2020-01-01T00:00:00Z' },
  });
  assert.equal(expiredInvite.accountStatus, 'kedaluwarsa');
  assert.equal(expiredInvite.hasAccount, false);

  const evalMissing = evaluatePersonnelVerificationStatus(
    [
      { docKey: 'pasFoto', label: 'Pas Foto', isRequired: true },
      { docKey: 'paktaIntegritas', label: 'Pakta Integritas', isRequired: true },
    ],
    [{ docKey: 'pasFoto', status: 'terverifikasi' }]
  );
  assert.equal(evalMissing.canVerify, false);
  assert.equal(evalMissing.recommendedStatus, 'belum_lengkap');
  assert.deepEqual(evalMissing.missingRequiredKeys, ['paktaIntegritas']);

  const evalReady = evaluatePersonnelVerificationStatus(
    [
      { docKey: 'pasFoto', label: 'Pas Foto', isRequired: true },
      { docKey: 'paktaIntegritas', label: 'Pakta Integritas', isRequired: true },
    ],
    [
      { docKey: 'pasFoto', status: 'terverifikasi' },
      { docKey: 'paktaIntegritas', status: 'terverifikasi' },
    ]
  );
  assert.equal(evalReady.canVerify, true);
  assert.equal(evalReady.recommendedStatus, 'terverifikasi');
});

test('bulkImport: maps Indonesian headers, catches duplicates & invalid rows, and safely matches ZIP doc paths', () => {
  const mapping = autoMapImportHeaders(['Nama Lengkap', 'Email', 'Provinsi', 'Asal Sekolah']);
  assert.equal(mapping['Nama Lengkap'], 'fullName');
  assert.equal(mapping['Email'], 'email');
  assert.equal(mapping['Provinsi'], 'provinceCode');

  const { validRows, errorRows } = validateAndNormalizeImportRows({
    rawRows: [
      { 'Nama Lengkap': 'Nadia Putri', Email: 'nadia@example.org', Provinsi: 'Jawa Barat', 'Asal Sekolah': 'SMAN 3 Bandung' },
      { 'Nama Lengkap': 'Nadia Duplikat', Email: 'nadia@example.org', Provinsi: '32' },
      { 'Nama Lengkap': '', Email: 'invalid-email', Provinsi: '99' },
      { 'Nama Lengkap': 'Sudah Ada', Email: 'existing@example.org', Provinsi: '31' },
    ],
    headerMapping: mapping,
    existingEmails: new Set(['existing@example.org']),
    provinces: [
      { code: '31', name: 'DKI Jakarta' },
      { code: '32', name: 'Jawa Barat' },
    ],
    defaultBatchId: 'batch-2026-a1',
  });

  assert.equal(validRows.length, 1);
  assert.equal(validRows[0].provinceCode, '32');
  assert.equal(errorRows.length, 3);
  assert.equal(errorRows[0].code, 'duplicate_in_file');
  assert.equal(errorRows[1].code, 'missing_required');
  assert.equal(errorRows[2].code, 'duplicate_in_db');
  assert.ok(buildImportErrorCsv(errorRows).includes('duplicate_in_db'));

  assert.equal(isUnsafeArchiveEntryPath('../../etc/passwd'), true);
  assert.equal(isUnsafeArchiveEntryPath('duta/DPBI-2026-A1B2C3D4_pas_foto.jpg'), false);

  const match = matchBulkDocumentFilename(
    'folder/DPBI-2026-A1B2C3D4_pas_foto.jpg',
    [
      {
        id: 'pers-1',
        memberNumber: 'DPBI-2026-A1B2C3D4',
        referenceNumber: 'DPBI/PERS/2026/001',
        email: 'nadia@example.org',
        fullName: 'Nadia Putri',
        roleCode: 'duta',
      },
    ],
    ['pasFoto', 'kartuPelajar']
  );
  assert.equal(match.matchedPersonnel?.id, 'pers-1');
  assert.equal(match.docKeyHint, 'pasFoto');
  assert.equal(match.matchBy, 'member_number');
});

test('publicationPromo: enforces approved & published gate and builds structured promo output + dedupe key', () => {
  assert.equal(isEligibleForAutoPromo({ contentType: 'berita', status: 'draft' }).eligible, false);
  assert.equal(
    isEligibleForAutoPromo({ contentType: 'berita', status: 'diterbitkan', approvalStage: 'menunggu_nasional' }).eligible,
    false
  );
  assert.equal(
    isEligibleForAutoPromo({ contentType: 'berita', status: 'diterbitkan', approvalStage: 'selesai' }).eligible,
    true
  );

  const promo = generatePromoCopy({
    id: 'post-1',
    slug: 'pelantikan-duta-2026',
    contentType: 'artikel',
    title: 'Menjaga Aksara Daerah',
    excerpt: 'Strategi pelajar menjaga literasi budaya.',
    category: 'Edukasi',
    authorName: 'Raka Pratama',
  });
  assert.equal(promo.promoTitle, '[Artikel Kajian DPBI] Menjaga Aksara Daerah');
  assert.ok(promo.publicPath.includes('/artikel/pelantikan-duta-2026'));
  assert.ok(promo.channelMessageBody.includes('Raka Pratama'));

  const k1 = buildDistributionDedupeKey('artikel', 'post-1', ['ch-2', 'ch-1'], true, '2026-12-19');
  const k2 = buildDistributionDedupeKey('artikel', 'post-1', ['ch-1', 'ch-2'], true, '2026-12-19');
  assert.equal(k1, k2);
});
