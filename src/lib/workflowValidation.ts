import type { FormSectionStatus, IncompleteSectionInfo } from './editorial';

export interface ProposalValidationInput {
  title?: string;
  bidang?: string;
  category?: string;
  riskLevel?: string;
  eventDate?: string;
  location?: string;
  estimatedParticipants?: number | string;
  activityMode?: string;
  objective?: string;
  targetAudience?: string;
  pdfFileId?: string | null;
  pdfUploadFailed?: boolean;
}

export interface LklValidationInput {
  activityName?: string;
  activityMode?: string;
  eventDate?: string;
  participantCount?: number | string;
  regency?: string;
  venueName?: string;
  platformName?: string;
  platformLink?: string;
  summary?: string;
  outcomes?: string;
  pdfFileId?: string | null;
  pdfUploadFailed?: boolean;
  photoUploadFailed?: boolean;
}

export interface WorkflowValidationResult {
  valid: boolean;
  errors: string[];
  fieldErrors: Record<string, string>;
  sectionStatuses: FormSectionStatus[];
  incompleteSections: IncompleteSectionInfo[];
  firstInvalidSectionIndex: number;
  summaryMessage: string;
}

export function validateProposalFull(
  input: ProposalValidationInput,
  options?: { saveAsDraft?: boolean; submittedAttempt?: boolean; touchedSections?: number[] }
): WorkflowValidationResult {
  const saveAsDraft = Boolean(options?.saveAsDraft);
  const submittedAttempt = Boolean(options?.submittedAttempt);
  const touched = new Set(options?.touchedSections || []);

  const title = String(input.title || '').trim();
  const bidang = String(input.bidang || '').trim();
  const category = String(input.category || '').trim();
  const eventDate = String(input.eventDate || '').trim();
  const location = String(input.location || '').trim();
  const participants = Number(input.estimatedParticipants ?? 0);
  const objective = String(input.objective || '').trim();
  const targetAudience = String(input.targetAudience || '').trim();

  const fieldErrors: Record<string, string> = {};
  const stepErrors: string[][] = [[], [], [], []];

  // Step 0: Identitas & Program
  if (title.length < 4) {
    const msg = 'Judul kegiatan wajib diisi minimal 4 karakter.';
    fieldErrors.title = msg;
    stepErrors[0].push(msg);
  }
  if (!saveAsDraft) {
    if (!bidang) {
      const msg = 'Bidang kegiatan wajib dipilih.';
      fieldErrors.bidang = msg;
      stepErrors[0].push(msg);
    }
    if (!category) {
      const msg = 'Kategori kegiatan wajib diisi.';
      fieldErrors.category = msg;
      stepErrors[0].push(msg);
    }

    // Step 1: Jadwal & Lokasi
    if (!eventDate || !/^\d{4}-\d{2}-\d{2}$/.test(eventDate) || Number.isNaN(Date.parse(`${eventDate}T00:00:00Z`))) {
      const msg = 'Tanggal pelaksanaan kegiatan wajib diisi dengan format yang sah.';
      fieldErrors.eventDate = msg;
      stepErrors[1].push(msg);
    }
    if (location.length < 3) {
      const msg = 'Lokasi gedung/sekolah atau platform daring wajib diisi minimal 3 karakter.';
      fieldErrors.location = msg;
      stepErrors[1].push(msg);
    }
    if (!Number.isFinite(participants) || participants < 1) {
      const msg = 'Estimasi jumlah peserta minimal 1 orang.';
      fieldErrors.estimatedParticipants = msg;
      stepErrors[1].push(msg);
    }

    // Step 2: Tujuan & Berkas PDF
    if (targetAudience.length < 2) {
      const msg = 'Sasaran peserta wajib diisi minimal 2 karakter.';
      fieldErrors.targetAudience = msg;
      stepErrors[2].push(msg);
    }
    if (objective.length < 10) {
      const msg = 'Tujuan & sasaran kegiatan wajib diisi minimal 10 karakter.';
      fieldErrors.objective = msg;
      stepErrors[2].push(msg);
    }
  }

  if (input.pdfUploadFailed) {
    const msg = 'Unggahan PDF proposal gagal. Unggah ulang atau hapus berkas bermasalah.';
    fieldErrors.pdfFileId = msg;
    stepErrors[2].push(msg);
  }

  const stepMeta = [
    { index: 0, id: 'identitas', title: 'Identitas & Program', hasInput: Boolean(title || category) },
    { index: 1, id: 'jadwal', title: 'Jadwal & Lokasi', hasInput: Boolean(eventDate || location) },
    { index: 2, id: 'tujuan', title: 'Tujuan & Berkas PDF', hasInput: Boolean(objective || input.pdfFileId) },
    { index: 3, id: 'konfirmasi', title: 'Ringkasan & Kirim', hasInput: false },
  ];

  const allPriorComplete = stepErrors[0].length === 0 && stepErrors[1].length === 0 && stepErrors[2].length === 0;
  const incompleteSections: IncompleteSectionInfo[] = [];
  const sectionStatuses: FormSectionStatus[] = [];

  for (const s of stepMeta) {
    const errs = stepErrors[s.index];
    if (s.index === 3) {
      sectionStatuses.push(allPriorComplete ? 'lengkap' : 'belum_lengkap');
      continue;
    }
    if (errs.length > 0) {
      incompleteSections.push({
        index: s.index,
        id: s.id,
        title: s.title,
        missingCount: errs.length,
        errors: errs,
      });
      if (submittedAttempt || touched.has(s.index)) {
        sectionStatuses.push('memiliki_kesalahan');
      } else if (s.hasInput) {
        sectionStatuses.push('sedang_dikerjakan');
      } else {
        sectionStatuses.push('belum_dimulai');
      }
    } else {
      sectionStatuses.push('lengkap');
    }
  }

  const errors = [...stepErrors[0], ...stepErrors[1], ...stepErrors[2]];
  const valid = errors.length === 0;
  const firstInvalidSectionIndex = incompleteSections.length > 0 ? incompleteSections[0].index : -1;
  const summaryMessage = valid
    ? ''
    : `Pengajuan proposal belum dapat dikirim. Lengkapi bagian: ${incompleteSections.map((x) => x.title).join(', ')}.`;

  return {
    valid,
    errors,
    fieldErrors,
    sectionStatuses,
    incompleteSections,
    firstInvalidSectionIndex,
    summaryMessage,
  };
}

export function validateLklFull(
  input: LklValidationInput,
  options?: { saveAsDraft?: boolean; submittedAttempt?: boolean; touchedSections?: number[] }
): WorkflowValidationResult {
  const saveAsDraft = Boolean(options?.saveAsDraft);
  const submittedAttempt = Boolean(options?.submittedAttempt);
  const touched = new Set(options?.touchedSections || []);

  const activityName = String(input.activityName || '').trim();
  const mode = input.activityMode === 'daring' ? 'daring' : 'luring';
  const eventDate = String(input.eventDate || '').trim();
  const participantCount = Number(input.participantCount ?? 0);
  const regency = String(input.regency || '').trim();
  const venueName = String(input.venueName || '').trim();
  const platformName = String(input.platformName || '').trim();
  const platformLink = String(input.platformLink || '').trim();
  const summary = String(input.summary || '').trim();
  const outcomes = String(input.outcomes || '').trim();

  const fieldErrors: Record<string, string> = {};
  const stepErrors: string[][] = [[], [], [], []];

  // Step 0: Identitas & Proposal
  if (activityName.length < 4) {
    const msg = 'Nama kegiatan wajib diisi minimal 4 karakter.';
    fieldErrors.activityName = msg;
    stepErrors[0].push(msg);
  }

  if (!saveAsDraft) {
    // Step 1: Moda, Jadwal & Lokasi
    if (!eventDate || !/^\d{4}-\d{2}-\d{2}$/.test(eventDate) || Number.isNaN(Date.parse(`${eventDate}T00:00:00Z`))) {
      const msg = 'Tanggal pelaksanaan kegiatan wajib diisi dengan format yang sah.';
      fieldErrors.eventDate = msg;
      stepErrors[1].push(msg);
    }
    if (!Number.isFinite(participantCount) || participantCount < 1) {
      const msg = 'Jumlah peserta wajib diisi minimal 1 orang.';
      fieldErrors.participantCount = msg;
      stepErrors[1].push(msg);
    }
    if (mode === 'luring') {
      if (regency.length < 2) {
        const msg = 'Kabupaten / Kota wajib diisi untuk kegiatan luring.';
        fieldErrors.regency = msg;
        stepErrors[1].push(msg);
      }
      if (venueName.length < 2) {
        const msg = 'Nama tempat kegiatan wajib diisi untuk kegiatan luring.';
        fieldErrors.venueName = msg;
        stepErrors[1].push(msg);
      }
    } else {
      if (platformName.length < 2) {
        const msg = 'Nama platform daring wajib diisi.';
        fieldErrors.platformName = msg;
        stepErrors[1].push(msg);
      }
      if (platformLink) {
        try {
          const parsed = new URL(platformLink);
          if (!['http:', 'https:'].includes(parsed.protocol)) {
            const msg = 'Tautan kegiatan daring harus diawali http:// atau https://.';
            fieldErrors.platformLink = msg;
            stepErrors[1].push(msg);
          }
        } catch {
          const msg = 'Format tautan kegiatan daring tidak valid.';
          fieldErrors.platformLink = msg;
          stepErrors[1].push(msg);
        }
      }
    }

    // Step 2: Capaian & Berkas
    if (summary.length < 10) {
      const msg = 'Ringkasan pelaksanaan kegiatan wajib diisi minimal 10 karakter.';
      fieldErrors.summary = msg;
      stepErrors[2].push(msg);
    }
    if (outcomes.length < 5) {
      const msg = 'Hasil & capaian kegiatan wajib diisi minimal 5 karakter.';
      fieldErrors.outcomes = msg;
      stepErrors[2].push(msg);
    }
  }

  if (input.pdfUploadFailed) {
    const msg = 'Unggahan PDF LKL gagal. Unggah ulang berkas PDF yang valid.';
    fieldErrors.pdfFileId = msg;
    stepErrors[2].push(msg);
  }
  if (input.photoUploadFailed) {
    const msg = 'Unggahan foto dokumentasi gagal. Ulangi pengunggahan foto.';
    fieldErrors.photoFileIds = msg;
    stepErrors[2].push(msg);
  }

  const stepMeta = [
    { index: 0, id: 'identitas', title: 'Identitas & Proposal', hasInput: Boolean(activityName) },
    {
      index: 1,
      id: 'moda',
      title: 'Moda, Jadwal & Lokasi',
      hasInput: Boolean(eventDate || regency || venueName || platformName),
    },
    { index: 2, id: 'capaian', title: 'Capaian & Berkas', hasInput: Boolean(summary || outcomes || input.pdfFileId) },
    { index: 3, id: 'konfirmasi', title: 'Ringkasan & Kirim', hasInput: false },
  ];

  const allPriorComplete = stepErrors[0].length === 0 && stepErrors[1].length === 0 && stepErrors[2].length === 0;
  const incompleteSections: IncompleteSectionInfo[] = [];
  const sectionStatuses: FormSectionStatus[] = [];

  for (const s of stepMeta) {
    const errs = stepErrors[s.index];
    if (s.index === 3) {
      sectionStatuses.push(allPriorComplete ? 'lengkap' : 'belum_lengkap');
      continue;
    }
    if (errs.length > 0) {
      incompleteSections.push({
        index: s.index,
        id: s.id,
        title: s.title,
        missingCount: errs.length,
        errors: errs,
      });
      if (submittedAttempt || touched.has(s.index)) {
        sectionStatuses.push('memiliki_kesalahan');
      } else if (s.hasInput) {
        sectionStatuses.push('sedang_dikerjakan');
      } else {
        sectionStatuses.push('belum_dimulai');
      }
    } else {
      sectionStatuses.push('lengkap');
    }
  }

  const errors = [...stepErrors[0], ...stepErrors[1], ...stepErrors[2]];
  const valid = errors.length === 0;
  const firstInvalidSectionIndex = incompleteSections.length > 0 ? incompleteSections[0].index : -1;
  const summaryMessage = valid
    ? ''
    : `Laporan LKL belum dapat dikirim. Periksa bagian: ${incompleteSections.map((x) => x.title).join(', ')}.`;

  return {
    valid,
    errors,
    fieldErrors,
    sectionStatuses,
    incompleteSections,
    firstInvalidSectionIndex,
    summaryMessage,
  };
}
