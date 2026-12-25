import test from 'node:test';
import assert from 'node:assert/strict';
import {
  splitFormIntoSections,
  validateDynamicFormFull,
  type ExtendedFormField,
} from './editorial';
import { validateLklFull, validateProposalFull } from './workflowValidation';

const multiSectionFields: ExtendedFormField[] = [
  { key: 'sec_1', label: 'Bagian Pertama', type: 'section' },
  { key: 'asal_sekolah', label: 'Asal Sekolah', type: 'text', required: true, minLength: 3 },
  { key: 'no_hp', label: 'Nomor WhatsApp', type: 'tel', required: true },
  { key: 'perlu_izin', label: 'Apakah Membawa Pendamping?', type: 'radio', required: true, options: ['Ya', 'Tidak'] },
  {
    key: 'nama_pendamping',
    label: 'Nama Pendamping',
    type: 'text',
    required: true,
    showIf: { fieldKey: 'perlu_izin', operator: 'equals', value: 'Ya' },
  },
  { key: 'sec_2', label: 'Bagian Kedua', type: 'section' },
  { key: 'minat', label: 'Bidang Minat', type: 'checkbox', required: true, options: ['Literasi', 'Tari', 'Musik'], minSelections: 2 },
  { key: 'berkas_wajib', label: 'Surat Tugas PDF', type: 'file', required: true },
  { key: 'catatan_opsional', label: 'Catatan Tambahan', type: 'textarea', required: false },
  { key: 'newsletter_opt', label: 'Berlangganan Kabar (Opsional)', type: 'checkbox', required: false },
];

test('splitFormIntoSections organizes identity, multi-sections, and consent cleanly', () => {
  const sections = splitFormIntoSections(multiSectionFields, {
    includeIdentitySection: true,
    includeConsentSection: true,
  });
  assert.equal(sections.length, 4);
  assert.equal(sections[0].kind, 'identity');
  assert.equal(sections[1].title, 'Bagian Pertama');
  assert.equal(sections[2].title, 'Bagian Kedua');
  assert.equal(sections[3].kind, 'consent');
});

test('validateDynamicFormFull Case 1: empty first section blocks submit even when later sections are valid', () => {
  const res = validateDynamicFormFull(
    multiSectionFields,
    {
      asal_sekolah: 'SMAN 1 Bandung',
      no_hp: '081234567890',
      perlu_izin: 'Tidak',
      minat: ['Literasi', 'Tari'],
      berkas_wajib: { fileId: 'file-1', status: 'berhasil' },
    },
    {
      checkIdentity: { name: '', email: 'invalid-email' },
      checkPrivacyConsent: true,
      includeIdentitySection: true,
      includeConsentSection: true,
      submittedAttempt: true,
    }
  );
  assert.equal(res.valid, false);
  assert.equal(res.firstInvalidSectionIndex, 0);
  assert.ok(res.fieldErrors.__applicantName);
  assert.ok(res.fieldErrors.__applicantEmail);
  assert.equal(res.sectionStatuses[0], 'memiliki_kesalahan');
  assert.equal(res.sectionStatuses[1], 'lengkap');
  assert.equal(res.sectionStatuses[2], 'lengkap');
});

test('validateDynamicFormFull Case 2: invalid section 3 blocks submit and points to index 2', () => {
  const res = validateDynamicFormFull(
    multiSectionFields,
    {
      asal_sekolah: 'SMAN 1 Bandung',
      no_hp: '081234567890',
      perlu_izin: 'Tidak',
      minat: ['Literasi'], // < minSelections (2)
      // missing berkas_wajib
    },
    {
      checkIdentity: { name: 'Rina Kartika', email: 'rina@sekolah.id' },
      checkPrivacyConsent: true,
      includeIdentitySection: true,
      includeConsentSection: true,
      submittedAttempt: true,
    }
  );
  assert.equal(res.valid, false);
  assert.equal(res.firstInvalidSectionIndex, 2);
  assert.ok(res.fieldErrors.minat);
  assert.ok(res.fieldErrors.berkas_wajib);
});

test('validateDynamicFormFull Case 3 & 5: required filled, optional empty or boolean false, hidden conditional ignored', () => {
  const res = validateDynamicFormFull(
    multiSectionFields,
    {
      asal_sekolah: 'SMAN 2 Yogyakarta',
      no_hp: '+628123456789',
      perlu_izin: 'Tidak',
      // nama_pendamping omitted because perlu_izin !== 'Ya'
      minat: ['Literasi', 'Musik'],
      berkas_wajib: 'file-uuid-valid',
      catatan_opsional: '   ',
      newsletter_opt: false,
    },
    {
      checkIdentity: { name: 'Budi Santoso', email: 'budi@pelajar.id', provinceCode: '34' },
      checkPrivacyConsent: true,
      includeIdentitySection: true,
      includeConsentSection: true,
      submittedAttempt: true,
    }
  );
  assert.equal(res.valid, true, res.summaryMessage);
  assert.equal(res.firstInvalidSectionIndex, -1);
});

test('validateDynamicFormFull Case 4: visible conditional required field missing blocks submit', () => {
  const res = validateDynamicFormFull(
    multiSectionFields,
    {
      asal_sekolah: 'SMAN 3 Surabaya',
      no_hp: '081234567890',
      perlu_izin: 'Ya',
      // nama_pendamping missing while visible!
      minat: ['Literasi', 'Musik'],
      berkas_wajib: { fileId: 'file-2', status: 'berhasil' },
    },
    {
      checkIdentity: { name: 'Dewi Lestari', email: 'dewi@pelajar.id' },
      checkPrivacyConsent: true,
      includeIdentitySection: true,
      includeConsentSection: true,
      submittedAttempt: true,
    }
  );
  assert.equal(res.valid, false);
  assert.ok(res.fieldErrors.nama_pendamping);
  assert.equal(res.firstInvalidSectionIndex, 1);
});

test('validateDynamicFormFull Case 7: failed or still-uploading file state must never pass as valid', () => {
  const resFailed = validateDynamicFormFull(
    multiSectionFields,
    {
      asal_sekolah: 'SMAN 3 Surabaya',
      no_hp: '081234567890',
      perlu_izin: 'Tidak',
      minat: ['Literasi', 'Musik'],
      berkas_wajib: { fileId: '', status: 'gagal' },
    },
    {
      checkIdentity: { name: 'Dewi Lestari', email: 'dewi@pelajar.id' },
      checkPrivacyConsent: true,
      includeIdentitySection: true,
      includeConsentSection: true,
      uploadedFailedKeys: ['berkas_wajib'],
      submittedAttempt: true,
    }
  );
  assert.equal(resFailed.valid, false);
  assert.ok(resFailed.fieldErrors.berkas_wajib);

  const resUploading = validateDynamicFormFull(
    multiSectionFields,
    {
      asal_sekolah: 'SMAN 3 Surabaya',
      no_hp: '081234567890',
      perlu_izin: 'Tidak',
      minat: ['Literasi', 'Musik'],
      berkas_wajib: { fileId: 'tmp', status: 'mengunggah' },
    },
    {
      checkIdentity: { name: 'Dewi Lestari', email: 'dewi@pelajar.id' },
      checkPrivacyConsent: true,
      includeIdentitySection: true,
      includeConsentSection: true,
      uploadingKeys: ['berkas_wajib'],
      submittedAttempt: true,
    }
  );
  assert.equal(resUploading.valid, false);
  assert.ok(resUploading.fieldErrors.berkas_wajib);
});

test('validateProposalFull & validateLklFull enforce multi-step checks on submit while permitting drafts', () => {
  const draftProp = validateProposalFull({ title: 'Draft Festival Budaya' }, { saveAsDraft: true });
  assert.equal(draftProp.valid, true);

  const invalidProp = validateProposalFull(
    {
      title: 'Festival Aksara',
      bidang: 'Kebudayaan',
      category: 'Lokakarya',
      eventDate: '',
      location: 'AB',
      estimatedParticipants: 0,
      objective: 'Menguatkan budaya pelajar Nusantara',
      targetAudience: 'Pelajar',
    },
    { saveAsDraft: false, submittedAttempt: true }
  );
  assert.equal(invalidProp.valid, false);
  assert.equal(invalidProp.firstInvalidSectionIndex, 1);

  const draftLkl = validateLklFull({ activityName: 'Draft LKL Kegiatan' }, { saveAsDraft: true });
  assert.equal(draftLkl.valid, true);

  const invalidDaringLkl = validateLklFull(
    {
      activityName: 'Webinar Budaya Nusantara',
      activityMode: 'daring',
      eventDate: '2026-12-20',
      participantCount: 45,
      platformName: 'Zoom Meeting',
      platformLink: 'not-a-valid-url',
      summary: 'Kegiatan berjalan lancar dengan antusiasme tinggi.',
      outcomes: 'Peserta membuat esai budaya.',
    },
    { saveAsDraft: false, submittedAttempt: true }
  );
  assert.equal(invalidDaringLkl.valid, false);
  assert.ok(invalidDaringLkl.fieldErrors.platformLink);
  assert.equal(invalidDaringLkl.firstInvalidSectionIndex, 1);
});
