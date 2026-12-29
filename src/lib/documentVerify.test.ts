import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildCanonicalVerifyPath,
  buildPublicVerificationResponse,
  buildVerificationUrl,
  determineEligibleInactiveMilestone,
  extractVerificationIdFromInput,
  formatOfficialCertificateNumber,
  formatOfficialLetterNumber,
  formatOfficialProposalNumber,
  formatSubmissionNumber,
  generateVerificationId,
  getJakartaDateParts,
  isValidVerifySlug,
  MANDATORY_SECURITY_EMAIL_CODES,
  OFFICIAL_VERIFICATION_FOOTER_TEXT,
  shouldSendNotificationEmailForCategory,
  toSafeDocumentSlug,
  validateBulkCertificateRows,
  validateVerifyQrContent,
  type RawVerificationRecordInput,
} from './documentVerify';

test('Roman month uses Asia/Jakarta timezone accurately', () => {
  // 2026-07-31T18:00:00Z is 2026-08-01 01:00 WIB -> Month VIII in Asia/Jakarta!
  const parts = getJakartaDateParts('2026-07-31T18:00:00Z');
  assert.equal(parts.year, 2026);
  assert.equal(parts.month, 8);
  assert.equal(parts.romanMonth, 'VIII');
});

test('Official document number formatting for letters, proposals, and certificates', () => {
  assert.equal(
    formatOfficialLetterNumber({ seq: 1, typeCode: 'PM', activityCode: 'PM-SOS', issuedAt: '2026-08-15' }),
    '001/DPBI/PM-SOS/VIII/2026'
  );
  assert.equal(
    formatOfficialLetterNumber({ seq: 2, typeCode: 'SK', issuedAt: '2026-08-15' }),
    '002/DPBI/SK/VIII/2026'
  );
  assert.equal(
    formatOfficialLetterNumber({ seq: 3, typeCode: 'UND', issuedAt: '2026-08-15' }),
    '003/DPBI/UND/VIII/2026'
  );
  assert.equal(
    formatOfficialLetterNumber({ seq: 4, typeCode: 'KS', issuedAt: '2026-08-15' }),
    '004/DPBI/KS/VIII/2026'
  );
  assert.equal(
    formatOfficialProposalNumber({ seq: 2, activityCode: 'PRO-PPKD', issuedAt: '2026-08-15' }),
    '002/DPBI/PRO-PPKD/VIII/2026'
  );
  assert.equal(
    formatOfficialProposalNumber({ seq: 3, activityCode: 'FPBI', issuedAt: '2027-05-02' }),
    '003/DPBI/PRO-FPBI/V/2027'
  );
  assert.equal(
    formatOfficialCertificateNumber({ seq: 1, certTypeCode: 'PK', batchCode: 'A1', year: 2026 }),
    'DPBI/SERT/PK/A1/2026/001'
  );
});

test('Verification URL builder, CSPRNG dpbi-doc IDs, footer text & /verify/valid|/invalid/:id parsing', () => {
  const url = buildVerificationUrl('DPBI-VRF-2026-AB12CD');
  assert.equal(url, 'https://satu.dutapelajarberbudaya.web.id/verify/DPBI-VRF-2026-AB12CD');
  assert.equal(extractVerificationIdFromInput(url), 'DPBI-VRF-2026-AB12CD');
  assert.equal(
    extractVerificationIdFromInput('https://satu.dutapelajarberbudaya.web.id/verify/valid/001-DPBI-PM-SOS-VIII-2026'),
    '001-DPBI-PM-SOS-VIII-2026'
  );
  assert.equal(
    extractVerificationIdFromInput('/verify/invalid/001-DPBI-PM-SOS-VIII-2026'),
    '001-DPBI-PM-SOS-VIII-2026'
  );
  assert.equal(
    extractVerificationIdFromInput('https://satu.dutapelajarberbudaya.web.id/verify/terverifikasi/dpbi-doc-0123456789abcdef01234567'),
    'dpbi-doc-0123456789abcdef01234567'
  );
  assert.equal(
    extractVerificationIdFromInput('/verify/terverifikasi/DPBI-VRF-2026-SK0001'),
    'DPBI-VRF-2026-SK0001'
  );
  assert.equal(
    extractVerificationIdFromInput('https://verify.dutapelajarberbudaya.web.id/v/DPBI-VRF-LEGACY-99'),
    'DPBI-VRF-LEGACY-99'
  );
  assert.equal(extractVerificationIdFromInput('001/DPBI/SK/VIII/2026'), '001/DPBI/SK/VIII/2026');

  const id1 = generateVerificationId('surat_keputusan');
  const id2 = generateVerificationId('surat_keputusan');
  assert.match(id1, /^dpbi-doc-[0-9a-f]{24}$/);
  assert.match(id2, /^dpbi-doc-[0-9a-f]{24}$/);
  assert.notEqual(id1, id2);
  assert.ok(OFFICIAL_VERIFICATION_FOOTER_TEXT.includes('Duta Pelajar Berbudaya Indonesia'));
});

test('Safe slug normalization, traversal blocking, and canonical /verify/valid vs /verify/invalid routing', () => {
  assert.equal(toSafeDocumentSlug('001/DPBI/PM-SOS/VIII/2026'), '001-DPBI-PM-SOS-VIII-2026');
  assert.equal(toSafeDocumentSlug('../etc/passwd'), 'input-tidak-valid');
  assert.equal(toSafeDocumentSlug('javascript:alert(1)'), 'input-tidak-valid');
  assert.equal(isValidVerifySlug('001-DPBI-PM-SOS-VIII-2026'), true);
  assert.equal(isValidVerifySlug('../etc/passwd'), false);
  assert.equal(isValidVerifySlug('foo/bar'), false);
  assert.equal(buildCanonicalVerifyPath('valid', '001/DPBI/PM-SOS/VIII/2026'), '/verify/valid/001-DPBI-PM-SOS-VIII-2026');
  assert.equal(buildCanonicalVerifyPath('dicabut', '001/DPBI/PM-SOS/VIII/2026'), '/verify/invalid/001-DPBI-PM-SOS-VIII-2026');
  assert.equal(buildCanonicalVerifyPath('tidak_ditemukan', '001/DPBI/PM-SOS/VIII/2026'), '/verify/invalid/001-DPBI-PM-SOS-VIII-2026');
});

test('Public verification response covers all granular lifecycle statuses, redacts PII, and flags SHA-256 hash mismatch', () => {
  const baseRecord: RawVerificationRecordInput = {
    id: 'doc-1',
    verificationId: 'DPBI-VRF-2026-X1Y2Z3',
    documentNumber: '002/DPBI/SK/VIII/2026',
    documentKind: 'surat_keputusan',
    title: 'SK Penetapan Koordinator Wilayah Jawa Barat',
    status: 'diterbitkan',
    issuedAt: '2026-08-17T08:00:00.000Z',
    approvedAt: '2026-08-17T07:55:00.000Z',
    signedAt: '2026-08-17T07:59:00.000Z',
    revokedAt: null,
    signerName: 'Alya Putri',
    signerTitle: 'Super Admin Nasional',
    unitOrRegion: 'Jawa Barat',
    finalPdfSha256: 'abc123def456',
    signatureTrustLevel: 'satu_dpbi_internal_tte',
    publicPreviewAllowed: true,
    nik: '3273010101010001',
    nisn: '0012345678',
    phone: '081234567890',
    email: 'private@example.com',
    internalAuditNote: 'Catatan rahasia internal',
  };

  const validRes = buildPublicVerificationResponse(baseRecord, { uploadedFileSha256: 'ABC123DEF456' });
  assert.equal(validRes.verificationStatus, 'valid');
  assert.equal(validRes.canonicalSlug, '002-DPBI-SK-VIII-2026');
  assert.equal(validRes.suggestedRoute, '/verify/valid/002-DPBI-SK-VIII-2026');
  assert.equal(validRes.hashMatchesUploadedFile, true);
  const serialized = JSON.stringify(validRes);
  assert.ok(!serialized.includes('3273010101010001'));
  assert.ok(!serialized.includes('081234567890'));
  assert.ok(!serialized.includes('Catatan rahasia internal'));

  const notFoundRes = buildPublicVerificationResponse(null, { queriedInput: '999/DPBI/FAKE/2026' });
  assert.equal(notFoundRes.verificationStatus, 'tidak_ditemukan');
  assert.equal(notFoundRes.suggestedRoute, '/verify/invalid/999-DPBI-FAKE-2026');

  assert.equal(buildPublicVerificationResponse({ ...baseRecord, status: 'draft' }).verificationStatus, 'belum_diterbitkan');
  assert.equal(
    buildPublicVerificationResponse({ ...baseRecord, status: 'menunggu_persetujuan_super_admin' }).verificationStatus,
    'menunggu_persetujuan'
  );
  assert.equal(buildPublicVerificationResponse({ ...baseRecord, status: 'perlu_perbaikan' }).verificationStatus, 'perlu_revisi');
  assert.equal(buildPublicVerificationResponse({ ...baseRecord, status: 'ditolak' }).verificationStatus, 'ditolak');
  assert.equal(
    buildPublicVerificationResponse({
      ...baseRecord,
      status: 'pemeriksaan_otomatis',
      inspectionStatus: 'Memerlukan pemeriksaan manual',
    }).verificationStatus,
    'perlu_pemeriksaan_manual'
  );
  assert.equal(
    buildPublicVerificationResponse({ ...baseRecord, status: 'diterbitkan', expiresAt: '2020-01-01T00:00:00.000Z' }, { nowIso: '2026-08-18T00:00:00.000Z' }).verificationStatus,
    'kedaluwarsa'
  );

  const tamperRes = buildPublicVerificationResponse(baseRecord, { uploadedFileSha256: 'deadbeef0000' });
  assert.equal(tamperRes.verificationStatus, 'hash_tidak_cocok');
  assert.equal(tamperRes.hashMatchesUploadedFile, false);
  assert.equal(tamperRes.suggestedRoute, '/verify/invalid/002-DPBI-SK-VIII-2026');

  const revokedRes = buildPublicVerificationResponse({
    ...baseRecord,
    status: 'dicabut',
    revokedAt: '2026-09-01T10:00:00.000Z',
    revocationReasonPublic: 'Digantikan oleh SK baru nomor 010/DPBI/SK/IX/2026.',
  });
  assert.equal(revokedRes.verificationStatus, 'dicabut');
  assert.equal(revokedRes.suggestedRoute, '/verify/invalid/002-DPBI-SK-VIII-2026');
  assert.match(revokedRes.revocationReasonPublic || '', /Digantikan oleh SK baru/);
});

test('Bulk certificate validation catches empty, duplicate, and formula injection cells', () => {
  const res = validateBulkCertificateRows([
    { rowIndex: 1, recipientName: 'Nadia Larasati', certTypeCode: 'PK', batchCode: 'A1', year: 2026, activityName: 'Pengukuhan', issuedDate: '2026-08-17', signerTitle: 'Ketua' },
    { rowIndex: 2, recipientName: 'nadia larasati', certTypeCode: 'PK', batchCode: 'A1', year: 2026, activityName: 'Pengukuhan', issuedDate: '2026-08-17', signerTitle: 'Ketua' },
    { rowIndex: 3, recipientName: '', certTypeCode: 'PK', batchCode: 'A1', year: 2026, activityName: 'Pengukuhan' },
    { rowIndex: 4, recipientName: '=CMD()', certTypeCode: 'PK', batchCode: 'A1', year: 2026, activityName: '+SUM(1,2)' },
  ]);

  assert.equal(res.validRows.length, 2);
  assert.equal(res.duplicateRows.length, 1);
  assert.equal(res.invalidRows.length, 1);
  assert.equal(res.validRows[1].recipientName, "'=CMD()");
  assert.equal(res.validRows[1].activityName, "'+SUM(1,2)");
});

test('Notification preferences never mute mandatory security emails and allow opting out of operational alerts', () => {
  const mutedAll = {
    emailDokumen: false,
    emailTugas: false,
    emailKegiatan: false,
    emailPengingatAktif: false,
  };
  for (const secCode of MANDATORY_SECURITY_EMAIL_CODES) {
    assert.equal(shouldSendNotificationEmailForCategory(secCode, mutedAll), true);
  }
  assert.equal(shouldSendNotificationEmailForCategory('pengingat_tenggat', mutedAll), false);
  assert.equal(shouldSendNotificationEmailForCategory('pengingat_tidak_aktif_7', mutedAll), false);
});

test('Inactive login reminder respects 7/14/30 milestones, deduplication, and resets on login', () => {
  const now = Date.parse('2026-10-31T10:00:00.000Z');
  const dayMs = 24 * 60 * 60 * 1000;

  assert.equal(
    determineEligibleInactiveMilestone({
      accountStatus: 'aktif',
      lastLoginAt: new Date(now - 6 * dayMs).toISOString(),
      sentStagesAfterLastLogin: [],
      nowMs: now,
    }),
    null
  );
  assert.equal(
    determineEligibleInactiveMilestone({
      accountStatus: 'aktif',
      lastLoginAt: new Date(now - 8 * dayMs).toISOString(),
      sentStagesAfterLastLogin: [],
      nowMs: now,
    }),
    7
  );
  assert.equal(
    determineEligibleInactiveMilestone({
      accountStatus: 'aktif',
      lastLoginAt: new Date(now - 8 * dayMs).toISOString(),
      sentStagesAfterLastLogin: [7],
      nowMs: now,
    }),
    null
  );
  assert.equal(
    determineEligibleInactiveMilestone({
      accountStatus: 'aktif',
      lastLoginAt: new Date(now - 15 * dayMs).toISOString(),
      sentStagesAfterLastLogin: [7],
      nowMs: now,
    }),
    14
  );
  assert.equal(
    determineEligibleInactiveMilestone({
      accountStatus: 'aktif',
      lastLoginAt: new Date(now - 31 * dayMs).toISOString(),
      sentStagesAfterLastLogin: [7, 14],
      nowMs: now,
    }),
    30
  );
  assert.equal(
    determineEligibleInactiveMilestone({
      accountStatus: 'nonaktif',
      lastLoginAt: new Date(now - 31 * dayMs).toISOString(),
      sentStagesAfterLastLogin: [],
      nowMs: now,
    }),
    null
  );
});

test('validateVerifyQrContent allows DPBI domains/tokens and blocks untrusted URLs & script schemes', () => {
  const officialUrl = validateVerifyQrContent('https://satu.dutapelajarberbudaya.web.id/verify/DPBI-VRF-2026-SK0001');
  assert.equal(officialUrl.allowed, true);
  assert.equal(officialUrl.verificationId, 'DPBI-VRF-2026-SK0001');

  const validCanonical = validateVerifyQrContent('https://satu.dutapelajarberbudaya.web.id/verify/valid/001-DPBI-PM-SOS-VIII-2026');
  assert.equal(validCanonical.allowed, true);
  assert.equal(validCanonical.verificationId, '001-DPBI-PM-SOS-VIII-2026');

  const legacyUrl = validateVerifyQrContent('https://verify.dutapelajarberbudaya.web.id/v/DPBI-VRF-OLD99');
  assert.equal(legacyUrl.allowed, true);
  assert.equal(legacyUrl.verificationId, 'DPBI-VRF-OLD99');

  const relativePath = validateVerifyQrContent('/verify/terverifikasi/dpbi-doc-abcdef123456');
  assert.equal(relativePath.allowed, true);
  assert.equal(relativePath.verificationId, 'dpbi-doc-abcdef123456');

  const plainDocNumber = validateVerifyQrContent('002/DPBI/SK/VIII/2026');
  assert.equal(plainDocNumber.allowed, true);
  assert.equal(plainDocNumber.verificationId, '002/DPBI/SK/VIII/2026');

  assert.equal(validateVerifyQrContent('javascript:alert(1)').allowed, false);
  assert.equal(validateVerifyQrContent('data:text/html,<script>alert(1)</script>').allowed, false);
  assert.equal(validateVerifyQrContent('https://evil.example.org/verify/DPBI-VRF-2026-SK0001').allowed, false);
  assert.equal(validateVerifyQrContent('').allowed, false);
});

import {
  buildDefaultFieldRulesForType,
  getSequenceCategoryAndPeriod,
  OFFICIAL_DOC_FIELD_DEFINITIONS,
} from './documentVerify';

test('formatSubmissionNumber creates distinct PGJ submission code separate from official document number', () => {
  const subNo = formatSubmissionNumber('dpbi-doc-98ab76cd54ef', '2026-11-20T09:00:00.000Z');
  assert.equal(subNo, 'PGJ-2026-76CD54EF');
  assert.equal(subNo.includes('/DPBI/'), false);
});

test('Shared yearly SERTIFIKAT & SURAT monotonic sequence keys reset cleanly by year and share across subtypes/batches', () => {
  const sk2026 = getSequenceCategoryAndPeriod({
    documentKind: 'surat_keputusan',
    typeCode: 'SK',
    issuedAt: '2026-08-17',
  });
  const und2026 = getSequenceCategoryAndPeriod({
    documentKind: 'surat_undangan',
    typeCode: 'UND',
    issuedAt: '2026-09-01',
  });
  assert.deepEqual(sk2026, { categoryKey: 'SURAT', periodKey: '2026', numberingKind: 'surat' });
  assert.deepEqual(und2026, { categoryKey: 'SURAT', periodKey: '2026', numberingKind: 'surat' });

  const certPkA1 = getSequenceCategoryAndPeriod({
    documentKind: 'sertifikat',
    typeCode: 'PK',
    batchCode: 'A1',
    issuedAt: '2026-08-17',
  });
  const certPtA2 = getSequenceCategoryAndPeriod({
    documentKind: 'sertifikat',
    typeCode: 'PT',
    batchCode: 'A2',
    issuedAt: '2026-11-10',
  });
  const cert2027 = getSequenceCategoryAndPeriod({
    documentKind: 'sertifikat',
    typeCode: 'PK',
    batchCode: 'A3',
    issuedAt: '2027-01-02',
  });
  assert.deepEqual(certPkA1, { categoryKey: 'SERTIFIKAT', periodKey: '2026', numberingKind: 'sertifikat' });
  assert.deepEqual(certPtA2, { categoryKey: 'SERTIFIKAT', periodKey: '2026', numberingKind: 'sertifikat' });
  assert.deepEqual(cert2027, { categoryKey: 'SERTIFIKAT', periodKey: '2027', numberingKind: 'sertifikat' });

  assert.equal(OFFICIAL_DOC_FIELD_DEFINITIONS.length, 15);
  const rules = buildDefaultFieldRulesForType({
    kind: 'sertifikat',
    label: 'Sertifikat',
    defaultLetterCode: 'SERT',
    numberingKind: 'sertifikat',
    requiresActivityCode: false,
    showsRecipient: true,
    showsUnitRegion: false,
    showsBatch: true,
    showsExpiry: true,
    showsSubject: false,
    defaultOrientation: 'landscape',
  });
  assert.equal(rules.recipientName, 'required');
  assert.equal(rules.unitOrRegion, 'hidden');
});

import {
  buildDeletedVerificationResponse,
  evaluateStoredFileDeletionSafety,
} from './documentVerify';

test('buildDeletedVerificationResponse enforces dihapuskannya status, canonical invalid route, and zero PII', () => {
  const softRes = buildDeletedVerificationResponse({
    verificationId: 'dpbi-doc-abc123',
    documentNumber: '005/DPBI/SK/XII/2026',
    isPermanent: false,
    nowIso: '2026-12-28T06:00:00.000Z',
  });
  assert.equal(softRes.found, false);
  assert.equal(softRes.verificationStatus, 'dihapus');
  assert.equal(softRes.publicPdfAvailable, false);
  assert.equal(softRes.isDeletedTombstone, true);
  assert.equal(softRes.documentNumber, null);
  assert.equal(softRes.title, null);
  assert.equal(softRes.signerName, null);
  assert.equal(softRes.suggestedRoute, '/verify/invalid/005-DPBI-SK-XII-2026');
  assert.match(softRes.statusDescription, /Tempat Sampah/);

  const permRes = buildDeletedVerificationResponse({
    verificationId: 'dpbi-doc-perm999',
    documentNumber: '006/DPBI/UND/XII/2026',
    isPermanent: true,
    nowIso: '2026-12-28T06:00:00.000Z',
  });
  assert.equal(permRes.verificationStatus, 'dihapus');
  assert.equal(permRes.publicPdfAvailable, false);
  assert.equal(permRes.isDeletedTombstone, true);
  assert.match(permRes.statusDescription, /permanen/);
});

test('evaluateStoredFileDeletionSafety preserves shared fileIds and shared physical storedName blobs', () => {
  const plan = evaluateStoredFileDeletionSafety({
    targetFileIds: ['file-orphan', 'file-shared-ref', 'file-dup-row-1'],
    activeReferencesByFileId: {
      'file-orphan': 0,
      'file-shared-ref': 2,
      'file-dup-row-1': 0,
    },
    storedNameByFileId: {
      'file-orphan': 'orphan-blob.pdf',
      'file-shared-ref': 'shared-ref.pdf',
      'file-dup-row-1': 'dup-blob.pdf',
    },
    remainingStoredNameCounts: {
      'orphan-blob.pdf': 1, // only file-orphan points to it
      'shared-ref.pdf': 1,
      'dup-blob.pdf': 2, // another stored_files row (file-dup-row-2) also points to dup-blob.pdf
    },
  });

  assert.deepEqual(plan.deletableFileIds, ['file-orphan', 'file-dup-row-1']);
  assert.deepEqual(plan.keptSharedFileIds, ['file-shared-ref']);
  assert.deepEqual(plan.unlinkableStoredNames, ['orphan-blob.pdf']);
});

