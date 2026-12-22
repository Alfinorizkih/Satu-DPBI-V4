import JSZip from 'jszip';
import { formatJakartaReadableDate, type LetterheadConfigData } from './docPdfService';
import { inspectFileMagicBytes } from './security';

export interface BeritaAcaraPayload {
  title: string;
  documentNumber?: string | null;
  verificationId: string;
  hariTanggalWaktu?: string;
  tempat?: string;
  agenda?: string;
  pimpinan?: string;
  unitOrRegion?: string;
  pesertaList?: string[] | string;
  hasilKeputusan?: string;
  catatan?: string;
  signerName?: string;
  signerTitle?: string;
  issuedDate?: string;
  letterhead?: Partial<LetterheadConfigData>;
}

export interface ExtractedKopFromDocx {
  orgLine1: string;
  orgLine2: string;
  unitName: string;
  addressLine: string;
  phoneLine: string;
  emailLine: string;
  websiteLine: string;
  rawLines: string[];
  logoImage?: {
    buffer: Buffer;
    mimeType: string;
    fileName: string;
  } | null;
}

function escapeXml(value: string): string {
  return String(value ?? '')
    .replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g, '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function decodeXmlEntities(xmlText: string): string {
  return xmlText
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_m, dec) => {
      const code = Number(dec);
      return Number.isFinite(code) && code >= 9 && code <= 0x10ffff ? String.fromCodePoint(code) : ' ';
    });
}

export function normalizePesertaList(input?: string[] | string | null): string[] {
  if (!input) return [];
  if (Array.isArray(input)) {
    return input.map((s) => String(s || '').trim()).filter(Boolean);
  }
  return String(input)
    .split(/[\r\n,;]+/)
    .map((s) => s.trim())
    .filter(Boolean);
}

export function formatBeritaAcaraBodyText(data: {
  hariTanggalWaktu?: string;
  tempat?: string;
  agenda?: string;
  pimpinan?: string;
  unitOrRegion?: string;
  pesertaList?: string[] | string;
  hasilKeputusan?: string;
  catatan?: string;
  description?: string;
}): string {
  const peserta = normalizePesertaList(data.pesertaList);
  const parts: string[] = [];
  if (data.hariTanggalWaktu) parts.push(`Hari / Tanggal / Waktu : ${data.hariTanggalWaktu.trim()}`);
  if (data.tempat) parts.push(`Tempat Pelaksanaan     : ${data.tempat.trim()}`);
  if (data.agenda) parts.push(`Agenda / Kegiatan      : ${data.agenda.trim()}`);
  if (data.pimpinan) parts.push(`Pimpinan / PJ          : ${data.pimpinan.trim()}`);
  if (data.unitOrRegion) parts.push(`Unit / Wilayah         : ${data.unitOrRegion.trim()}`);

  if (peserta.length > 0) {
    parts.push('', 'Daftar Peserta / Pihak Hadir:');
    peserta.forEach((p, idx) => {
      parts.push(`${idx + 1}. ${p}`);
    });
  }

  if (data.hasilKeputusan?.trim()) {
    parts.push('', 'Hasil Pembahasan & Keputusan:', data.hasilKeputusan.trim());
  }
  if (data.catatan?.trim()) {
    parts.push('', 'Catatan Tambahan:', data.catatan.trim());
  }
  if (data.description?.trim() && parts.length === 0) {
    parts.push(data.description.trim());
  } else if (data.description?.trim() && !parts.join('\n').includes(data.description.trim())) {
    parts.push('', data.description.trim());
  }

  parts.push(
    '',
    'Demikian Berita Acara ini dibuat dengan sebenar-benarnya sebagai dokumentasi resmi Duta Pelajar Berbudaya Indonesia.'
  );
  return parts.join('\n');
}

function makeParagraphXml(
  text: string,
  opts?: {
    bold?: boolean;
    italic?: boolean;
    sizeHalfPt?: number;
    align?: 'left' | 'center' | 'right' | 'both';
    spacingBefore?: number;
    spacingAfter?: number;
    bottomBorder?: 'double' | 'single' | null;
    colorHex?: string;
  }
): string {
  const alignVal = opts?.align || 'left';
  const sz = opts?.sizeHalfPt ?? 22;
  const before = opts?.spacingBefore ?? 0;
  const after = opts?.spacingAfter ?? 80;
  const pBdr =
    opts?.bottomBorder === 'double'
      ? '<w:pBdr><w:bottom w:val="double" w:sz="12" w:space="6" w:color="0F172A"/></w:pBdr>'
      : opts?.bottomBorder === 'single'
      ? '<w:pBdr><w:bottom w:val="single" w:sz="6" w:space="4" w:color="CBD5E1"/></w:pBdr>'
      : '';

  const rPrParts: string[] = [
    '<w:rFonts w:ascii="Times New Roman" w:hAnsi="Times New Roman" w:cs="Times New Roman"/>',
    `<w:sz w:val="${sz}"/><w:szCs w:val="${sz}"/>`,
  ];
  if (opts?.bold) rPrParts.push('<w:b/>');
  if (opts?.italic) rPrParts.push('<w:i/>');
  if (opts?.colorHex) rPrParts.push(`<w:color w:val="${opts.colorHex}"/>`);

  const lines = String(text ?? '').split(/\r?\n/);
  const runsXml = lines
    .map((line, idx) => {
      const br = idx > 0 ? '<w:br/>' : '';
      return `<w:r><w:rPr>${rPrParts.join('')}</w:rPr>${br}<w:t xml:space="preserve">${escapeXml(line)}</w:t></w:r>`;
    })
    .join('');

  return `<w:p><w:pPr><w:jc w:val="${alignVal}"/><w:spacing w:before="${before}" w:after="${after}" w:line="276" w:lineRule="auto"/>${pBdr}</w:pPr>${runsXml}</w:p>`;
}

function makeTableRowXml(label: string, value: string): string {
  return `<w:tr>
    <w:tc>
      <w:tcPr><w:tcW w:w="2900" w:type="dxa"/><w:tcMar><w:top w:w="80" w:type="dxa"/><w:bottom w:w="80" w:type="dxa"/><w:left w:w="120" w:type="dxa"/><w:right w:w="120" w:type="dxa"/></w:tcMar></w:tcPr>
      ${makeParagraphXml(label, { bold: true, sizeHalfPt: 21, spacingAfter: 0 })}
    </w:tc>
    <w:tc>
      <w:tcPr><w:tcW w:w="6300" w:type="dxa"/><w:tcMar><w:top w:w="80" w:type="dxa"/><w:bottom w:w="80" w:type="dxa"/><w:left w:w="120" w:type="dxa"/><w:right w:w="120" w:type="dxa"/></w:tcMar></w:tcPr>
      ${makeParagraphXml(value || '-', { sizeHalfPt: 21, spacingAfter: 0 })}
    </w:tc>
  </w:tr>`;
}

import { getOfficialDpbiLogoBytes } from './docPdfService';

export async function generateBeritaAcaraDocx(payload: BeritaAcaraPayload): Promise<Buffer> {
  const zip = new JSZip();

  const lh = payload.letterhead || {};
  const org1 = (lh.orgLine1 || 'DUTA PELAJAR').toUpperCase();
  const org2 = (lh.orgLine2 || 'BERBUDAYA INDONESIA').toUpperCase();
  const kopAlign = lh.textAlign === 'left' ? 'left' : 'center';

  const bodyBlocks: string[] = [];

  // Kop Surat Header
  bodyBlocks.push(makeParagraphXml(org1, { bold: true, sizeHalfPt: 28, align: kopAlign, spacingAfter: 20, colorHex: '0F172A' }));
  bodyBlocks.push(makeParagraphXml(org2, { bold: true, sizeHalfPt: 28, align: kopAlign, spacingAfter: 30, colorHex: '0F172A' }));
  if (lh.unitName) {
    bodyBlocks.push(makeParagraphXml(lh.unitName, { bold: true, sizeHalfPt: 22, align: kopAlign, spacingAfter: 20, colorHex: '0284C7' }));
  }
  if (lh.addressLine) {
    bodyBlocks.push(makeParagraphXml(lh.addressLine, { sizeHalfPt: 18, align: kopAlign, spacingAfter: 10, colorHex: '334155' }));
  }
  const contactLine = [lh.phoneLine, lh.emailLine || 'E-mail: dutapelajarberbudayaindonesia@gmail.com', lh.websiteLine || 'Website: linktr.ee/dutapelajarberbudaya']
    .filter(Boolean)
    .join('  |  ');
  bodyBlocks.push(
    makeParagraphXml(contactLine, {
      italic: true,
      sizeHalfPt: 18,
      align: kopAlign,
      spacingAfter: 180,
      bottomBorder: 'double',
      colorHex: '1E3A8A',
    })
  );

  // Document Title & Number
  bodyBlocks.push(makeParagraphXml('BERITA ACARA', { bold: true, sizeHalfPt: 28, align: 'center', spacingBefore: 120, spacingAfter: 40, colorHex: '0F172A' }));
  bodyBlocks.push(makeParagraphXml(payload.title || 'Berita Acara Resmi DPBI', { bold: true, sizeHalfPt: 24, align: 'center', spacingAfter: 40 }));
  bodyBlocks.push(
    makeParagraphXml(`Nomor: ${payload.documentNumber || 'MENUNGGU PENOMORAN RESMI'}`, {
      bold: true,
      sizeHalfPt: 21,
      align: 'center',
      spacingAfter: 200,
      colorHex: '475569',
    })
  );

  // Intro sentence
  bodyBlocks.push(
    makeParagraphXml(
      `Pada hari ini telah dilaksanakan pencatatan resmi Berita Acara kegiatan "${payload.agenda || payload.title}" di lingkungan ${payload.unitOrRegion || 'Duta Pelajar Berbudaya Indonesia (DPBI)'} dengan rincian sebagai berikut:`,
      { sizeHalfPt: 22, align: 'both', spacingAfter: 140 }
    )
  );

  // Structured Metadata Table
  const metaRows = [
    makeTableRowXml('Hari / Tanggal / Waktu', payload.hariTanggalWaktu || formatJakartaReadableDate(payload.issuedDate)),
    makeTableRowXml('Tempat Pelaksanaan', payload.tempat || payload.unitOrRegion || 'Sekretariat DPBI'),
    makeTableRowXml('Agenda / Kegiatan', payload.agenda || payload.title),
    makeTableRowXml('Pimpinan / Penanggung Jawab', payload.pimpinan || payload.signerName || '-'),
    makeTableRowXml('Unit / Wilayah', payload.unitOrRegion || 'Nasional'),
  ];

  bodyBlocks.push(`<w:tbl>
    <w:tblPr>
      <w:tblW w:w="9200" w:type="dxa"/>
      <w:tblBorders>
        <w:top w:val="single" w:sz="4" w:space="0" w:color="CBD5E1"/>
        <w:left w:val="single" w:sz="4" w:space="0" w:color="CBD5E1"/>
        <w:bottom w:val="single" w:sz="4" w:space="0" w:color="CBD5E1"/>
        <w:right w:val="single" w:sz="4" w:space="0" w:color="CBD5E1"/>
        <w:insideH w:val="single" w:sz="4" w:space="0" w:color="E2E8F0"/>
        <w:insideV w:val="single" w:sz="4" w:space="0" w:color="E2E8F0"/>
      </w:tblBorders>
    </w:tblPr>
    ${metaRows.join('')}
  </w:tbl>`);

  // Peserta List
  const peserta = normalizePesertaList(payload.pesertaList);
  bodyBlocks.push(makeParagraphXml('Daftar Peserta / Pihak Hadir:', { bold: true, sizeHalfPt: 22, spacingBefore: 200, spacingAfter: 60 }));
  if (peserta.length === 0) {
    bodyBlocks.push(makeParagraphXml('- Tercatat sesuai daftar hadir kegiatan.', { sizeHalfPt: 22, spacingAfter: 100 }));
  } else {
    peserta.forEach((p, idx) => {
      bodyBlocks.push(makeParagraphXml(`${idx + 1}. ${p}`, { sizeHalfPt: 22, spacingAfter: 40 }));
    });
  }

  // Hasil Keputusan
  bodyBlocks.push(makeParagraphXml('Hasil Pembahasan & Keputusan:', { bold: true, sizeHalfPt: 22, spacingBefore: 180, spacingAfter: 60 }));
  bodyBlocks.push(
    makeParagraphXml(
      payload.hasilKeputusan?.trim() || 'Seluruh agenda telah dilaksanakan dengan tertib sesuai ketentuan organisasi DPBI.',
      { sizeHalfPt: 22, align: 'both', spacingAfter: 120 }
    )
  );

  // Catatan
  if (payload.catatan?.trim()) {
    bodyBlocks.push(makeParagraphXml('Catatan Tambahan:', { bold: true, sizeHalfPt: 22, spacingBefore: 120, spacingAfter: 60 }));
    bodyBlocks.push(makeParagraphXml(payload.catatan.trim(), { sizeHalfPt: 22, align: 'both', spacingAfter: 140 }));
  }

  // Closing & Signature
  bodyBlocks.push(
    makeParagraphXml(
      'Demikian Berita Acara ini dibuat dengan sebenar-benarnya untuk dapat dipergunakan sebagaimana mestinya dalam tata kelola resmi SATU DPBI.',
      { sizeHalfPt: 22, align: 'both', spacingBefore: 120, spacingAfter: 240 }
    )
  );

  bodyBlocks.push(
    makeParagraphXml(`Ditetapkan di ${payload.unitOrRegion || 'Jakarta'}, ${formatJakartaReadableDate(payload.issuedDate)}`, {
      sizeHalfPt: 21,
      align: 'right',
      spacingAfter: 20,
    })
  );
  bodyBlocks.push(
    makeParagraphXml(payload.signerTitle || 'Pejabat Berwenang DPBI', {
      bold: true,
      sizeHalfPt: 21,
      align: 'right',
      spacingAfter: 360,
    })
  );
  bodyBlocks.push(
    makeParagraphXml(payload.signerName || 'Pimpinan SATU DPBI', {
      bold: true,
      sizeHalfPt: 22,
      align: 'right',
      spacingAfter: 160,
    })
  );

  bodyBlocks.push(
    makeParagraphXml(
      `ID Verifikasi Digital: ${payload.verificationId} · Cek keaslian resmi pada https://satu.dutapelajarberbudaya.web.id/verify`,
      {
        italic: true,
        sizeHalfPt: 16,
        align: 'center',
        spacingBefore: 160,
        spacingAfter: 0,
        colorHex: '64748B',
      }
    )
  );

  const watermarkEnabled = lh.watermarkEnabled !== false;
  const wmBytes = watermarkEnabled ? getOfficialDpbiLogoBytes() : null;
  const wmOpacityPct = Math.max(5, Math.min(35, Number(lh.watermarkOpacity ?? 15)));
  const wmSizePt = Math.max(140, Math.min(340, Math.round((Number(lh.watermarkSize ?? 36) / 36) * 240)));

  const contentTypesXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Default Extension="png" ContentType="image/png"/>
  <Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
  <Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>
  ${wmBytes ? '<Override PartName="/word/header1.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.header+xml"/>' : ''}
</Types>`;

  const rootRelsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
</Relationships>`;

  const docRelsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>
  ${wmBytes ? '<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/header" Target="header1.xml"/>' : ''}
</Relationships>`;

  if (wmBytes) {
    const headerRelsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rIdWm" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/watermark.png"/>
</Relationships>`;
    const headerXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:hdr xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"
       xmlns:v="urn:schemas-microsoft-com:vml"
       xmlns:o="urn:schemas-microsoft-com:office:office"
       xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <w:p>
    <w:r>
      <w:pict>
        <v:shape id="DPBIWatermarkObject" o:spid="_x0000_s2049"
                 type="#_x0000_t75"
                 style="position:absolute;margin-left:0;margin-top:0;width:${wmSizePt}pt;height:${wmSizePt}pt;z-index:-251658240;mso-position-horizontal:center;mso-position-horizontal-relative:margin;mso-position-vertical:center;mso-position-vertical-relative:margin"
                 o:allowincell="f">
          <v:imagedata r:id="rIdWm" o:title="Logo Resmi DPBI" gain="${Math.round(wmOpacityPct * 2000)}f" blacklevel="22000f"/>
        </v:shape>
      </w:pict>
    </w:r>
  </w:p>
</w:hdr>`;
    zip.file('word/media/watermark.png', wmBytes);
    zip.file('word/_rels/header1.xml.rels', headerRelsXml);
    zip.file('word/header1.xml', headerXml);
  }

  const stylesXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:docDefaults>
    <w:rPrDefault>
      <w:rPr>
        <w:rFonts w:ascii="Times New Roman" w:hAnsi="Times New Roman" w:cs="Times New Roman"/>
        <w:sz w:val="22"/><w:szCs w:val="22"/>
      </w:rPr>
    </w:rPrDefault>
  </w:docDefaults>
</w:styles>`;

  const documentXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <w:body>
    ${bodyBlocks.join('\n    ')}
    <w:sectPr>
      ${wmBytes ? '<w:headerReference w:type="default" r:id="rId2"/>' : ''}
      <w:pgSz w:w="11906" w:h="16838"/>
      <w:pgMar w:top="1134" w:right="1134" w:bottom="1134" w:left="1134" w:header="720" w:footer="720" w:gutter="0"/>
    </w:sectPr>
  </w:body>
</w:document>`;

  zip.file('[Content_Types].xml', contentTypesXml);
  zip.file('_rels/.rels', rootRelsXml);
  zip.file('word/_rels/document.xml.rels', docRelsXml);
  zip.file('word/styles.xml', stylesXml);
  zip.file('word/document.xml', documentXml);

  return zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
}

export async function extractKopFromDocxBuffer(buffer: Buffer): Promise<ExtractedKopFromDocx> {
  if (!buffer || buffer.length < 30 || buffer.length > 12 * 1024 * 1024) {
    throw new Error('Ukuran berkas DOCX tidak valid (maksimal 12 MB).');
  }
  if (buffer[0] !== 0x50 || buffer[1] !== 0x4b || buffer[2] !== 0x03 || buffer[3] !== 0x04) {
    throw new Error('Berkas bukan arsip DOCX yang sah.');
  }

  const zip = await JSZip.loadAsync(buffer);
  const entryNames = Object.keys(zip.files);
  if (entryNames.length > 400) {
    throw new Error('Arsip DOCX mengandung terlalu banyak entri.');
  }

  const dangerous = entryNames.find((name) => {
    const low = name.toLowerCase();
    return low.includes('vbaproject.bin') || low.includes('vbadata.xml') || /\.(bin|exe|dll|js|vbs|ps1|bat|cmd|sh|scr)$/i.test(low);
  });
  if (dangerous) {
    throw new Error(`Berkas ditolak karena memuat komponen tidak diizinkan (${dangerous}).`);
  }

  if (!zip.files['[Content_Types].xml'] || !zip.files['word/document.xml']) {
    throw new Error('Struktur berkas Word DOCX tidak lengkap (word/document.xml tidak ditemukan).');
  }

  const headerXmlPaths = entryNames
    .filter((n) => /^word\/header\d*\.xml$/i.test(n) && !zip.files[n].dir)
    .sort();
  const xmlPaths = [...headerXmlPaths, 'word/document.xml'];

  let totalXmlBytes = 0;
  const extractedHeaderLines: string[] = [];
  const extractedBodyTopLines: string[] = [];

  for (const p of xmlPaths) {
    const xmlStr = await zip.files[p].async('string');
    totalXmlBytes += Buffer.byteLength(xmlStr, 'utf8');
    if (totalXmlBytes > 15 * 1024 * 1024) {
      throw new Error('Ukuran XML dokumen DOCX melebihi batas aman 15 MB.');
    }
    const normalized = xmlStr
      .replace(/<w:br\b[^>]*\/?>/gi, '\n')
      .replace(/<\/w:p>/gi, '\n')
      .replace(/<\/w:tr>/gi, '\n')
      .replace(/<w:tab\b[^>]*\/?>/gi, ' ')
      .replace(/<[^>]+>/g, '');
    const lines = decodeXmlEntities(normalized)
      .split(/\r?\n/)
      .map((l) => l.replace(/\s+/g, ' ').trim())
      .filter(Boolean);
    if (p === 'word/document.xml') {
      extractedBodyTopLines.push(...lines.slice(0, 10));
    } else {
      extractedHeaderLines.push(...lines.slice(0, 10));
    }
  }

  const candidateLines = (extractedHeaderLines.length >= 2 ? extractedHeaderLines : extractedBodyTopLines).slice(0, 10);

  // Heuristic Kop field mapping from extracted header lines
  let emailLine = '';
  let websiteLine = '';
  let phoneLine = '';
  let addressLine = '';
  const headingCandidates: string[] = [];

  for (const line of candidateLines) {
    const low = line.toLowerCase();
    if (!emailLine && (low.includes('e-mail') || low.includes('email') || /[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/i.test(line))) {
      emailLine = line.startsWith('E-mail') || line.startsWith('Email') ? line : `E-mail: ${line}`;
      continue;
    }
    if (!websiteLine && (low.includes('website') || low.includes('web:') || /https?:\/\/|www\.|linktr\.ee|\.web\.id|\.or\.id/i.test(line))) {
      websiteLine = line.startsWith('Website') ? line : `Website: ${line}`;
      continue;
    }
    if (!phoneLine && (low.includes('telp') || low.includes('telepon') || low.includes('hp') || low.includes('wa') || /\+62|08\d{7,}|\(\d{3,4}\)\s*\d{5,}/.test(line))) {
      phoneLine = line;
      continue;
    }
    if (!addressLine && (low.includes('jl.') || low.includes('jalan') || low.includes('sekretariat') || low.includes('gedung') || low.includes('kota ') || low.includes('provinsi'))) {
      addressLine = line;
      continue;
    }
    headingCandidates.push(line);
  }

  const orgLine1 = headingCandidates[0] || 'DUTA PELAJAR';
  const orgLine2 = headingCandidates[1] || 'BERBUDAYA INDONESIA';
  const unitName = headingCandidates[2] || '';

  // Look for first safe raster logo inside word/media/*
  let logoImage: ExtractedKopFromDocx['logoImage'] = null;
  const mediaEntries = entryNames
    .filter((n) => /^word\/media\/.+\.(png|jpg|jpeg|webp)$/i.test(n) && !zip.files[n].dir)
    .sort();
  for (const mPath of mediaEntries) {
    const imgBuf = await zip.files[mPath].async('nodebuffer');
    if (imgBuf.length === 0 || imgBuf.length > 4 * 1024 * 1024) continue;
    const fileName = mPath.split('/').pop() || 'kop-logo.png';
    const insp = inspectFileMagicBytes(imgBuf, '', fileName);
    if (insp.valid && ['image/png', 'image/jpeg', 'image/webp'].includes(insp.detectedMime)) {
      logoImage = {
        buffer: imgBuf,
        mimeType: insp.detectedMime,
        fileName,
      };
      break;
    }
  }

  return {
    orgLine1,
    orgLine2,
    unitName,
    addressLine,
    phoneLine,
    emailLine: emailLine || 'E-mail: dutapelajarberbudayaindonesia@gmail.com',
    websiteLine: websiteLine || 'Website: linktr.ee/dutapelajarberbudaya',
    rawLines: candidateLines,
    logoImage,
  };
}

export interface StructuredDocxExtractResult {
  validDocx: boolean;
  fileType: 'docx';
  textQuality: 'text_readable' | 'partial' | 'corrupt';
  isScanned: false;
  needsManualOcr: false;
  confidenceScore: number;
  confidenceLabel: 'tinggi' | 'sedang' | 'rendah';
  pageCount: number;
  paragraphCount: number;
  tableCount: number;
  title: string | null;
  subject: string | null;
  documentNumber: string | null;
  detectedNumbers: string[];
  verificationIds: string[];
  detectedDates: string[];
  applicantName: string | null;
  location: string | null;
  email: string | null;
  phone: string | null;
  summarySnippet: string;
  paragraphs: string[];
  warnings: string[];
}

export async function extractDocxStructuredData(buffer: Buffer): Promise<StructuredDocxExtractResult> {
  if (!buffer || buffer.length < 30 || buffer.length > 15 * 1024 * 1024) {
    return {
      validDocx: false,
      fileType: 'docx',
      textQuality: 'corrupt',
      isScanned: false,
      needsManualOcr: false,
      confidenceScore: 0,
      confidenceLabel: 'rendah',
      pageCount: 0,
      paragraphCount: 0,
      tableCount: 0,
      title: null,
      subject: null,
      documentNumber: null,
      detectedNumbers: [],
      verificationIds: [],
      detectedDates: [],
      applicantName: null,
      location: null,
      email: null,
      phone: null,
      summarySnippet: '',
      paragraphs: [],
      warnings: ['Ukuran berkas DOCX tidak valid (maksimal 15 MB).'],
    };
  }
  if (buffer[0] !== 0x50 || buffer[1] !== 0x4b || buffer[2] !== 0x03 || buffer[3] !== 0x04) {
    return {
      validDocx: false,
      fileType: 'docx',
      textQuality: 'corrupt',
      isScanned: false,
      needsManualOcr: false,
      confidenceScore: 0,
      confidenceLabel: 'rendah',
      pageCount: 0,
      paragraphCount: 0,
      tableCount: 0,
      title: null,
      subject: null,
      documentNumber: null,
      detectedNumbers: [],
      verificationIds: [],
      detectedDates: [],
      applicantName: null,
      location: null,
      email: null,
      phone: null,
      summarySnippet: '',
      paragraphs: [],
      warnings: ['Header berkas bukan arsip DOCX yang sah (ZIP/OOXML).'],
    };
  }

  let zip: JSZip;
  try {
    zip = await JSZip.loadAsync(buffer);
  } catch {
    return {
      validDocx: false,
      fileType: 'docx',
      textQuality: 'corrupt',
      isScanned: false,
      needsManualOcr: false,
      confidenceScore: 0,
      confidenceLabel: 'rendah',
      pageCount: 0,
      paragraphCount: 0,
      tableCount: 0,
      title: null,
      subject: null,
      documentNumber: null,
      detectedNumbers: [],
      verificationIds: [],
      detectedDates: [],
      applicantName: null,
      location: null,
      email: null,
      phone: null,
      summarySnippet: '',
      paragraphs: [],
      warnings: ['Arsip DOCX rusak atau tidak dapat dibaca.'],
    };
  }

  const entryNames = Object.keys(zip.files);
  const dangerous = entryNames.find((name) => {
    const low = name.toLowerCase();
    return low.includes('vbaproject.bin') || low.includes('vbadata.xml') || /\.(bin|exe|dll|js|vbs|ps1|bat|cmd|sh|scr)$/i.test(low);
  });
  if (dangerous || !zip.files['word/document.xml']) {
    return {
      validDocx: false,
      fileType: 'docx',
      textQuality: 'corrupt',
      isScanned: false,
      needsManualOcr: false,
      confidenceScore: 0,
      confidenceLabel: 'rendah',
      pageCount: 0,
      paragraphCount: 0,
      tableCount: 0,
      title: null,
      subject: null,
      documentNumber: null,
      detectedNumbers: [],
      verificationIds: [],
      detectedDates: [],
      applicantName: null,
      location: null,
      email: null,
      phone: null,
      summarySnippet: '',
      paragraphs: [],
      warnings: [
        dangerous
          ? `Berkas ditolak karena mengandung komponen tidak diizinkan (${dangerous}).`
          : 'Struktur word/document.xml tidak ditemukan di arsip DOCX.',
      ],
    };
  }

  const docXml = await zip.files['word/document.xml'].async('string');
  const tableCount = (docXml.match(/<w:tbl\b/gi) || []).length;
  const pageBreaks = (docXml.match(/w:type="page"/gi) || []).length + 1;

  const paragraphs = decodeXmlEntities(
    docXml
      .replace(/<w:br\b[^>]*\/?>/gi, '\n')
      .replace(/<\/w:p>/gi, '\n')
      .replace(/<\/w:tr>/gi, '\n')
      .replace(/<w:tab\b[^>]*\/?>/gi, ' ')
      .replace(/<[^>]+>/g, '')
  )
    .split(/\r?\n/)
    .map((l) => l.replace(/\s+/g, ' ').trim())
    .filter(Boolean);

  const combinedText = paragraphs.join(' ');
  const letterMatches = combinedText.match(/\b\d{1,4}\/[A-Z0-9-]+\/[A-Z0-9-]+\/[IVXLCDM]+\/\d{4}\b/gi) || [];
  const certMatches = combinedText.match(/\bDPBI\/[A-Z]+\/[A-Z0-9-]+\/[A-Z0-9-]+\/\d{4}(?:\/\d{1,4})?\b/gi) || [];
  const genericNoMatches = combinedText.match(/(?:Nomor|No\.?)\s*:\s*([A-Z0-9./-]{6,48})/gi) || [];
  const detectedNumbers = Array.from(
    new Set([
      ...letterMatches,
      ...certMatches,
      ...genericNoMatches.map((m) => m.replace(/^(?:Nomor|No\.?)\s*:\s*/i, '').trim()),
    ])
  );
  const verificationIds = Array.from(
    new Set(combinedText.match(/\b(?:dpbi-doc-[a-f0-9]{8,}|DPBI-VRF-[A-Z0-9-]+)\b/gi) || [])
  );
  const isoDates = Array.from(new Set(combinedText.match(/\b20\d{2}-\d{2}-\d{2}\b/g) || []));
  const nameMatch =
    combinedText.match(/(?:Nama\s*(?:Pemohon|Pengaju|Penanggung\s*Jawab|PIC|Lengkap|Penerima)|Pelapor)\s*:\s*([A-Za-z.'\s,-]{3,60})/i) ||
    combinedText.match(/(?:Diberikan kepada|Kepada Yth\.?)\s+([A-Za-z.'\s,-]{3,60})/i);
  const locMatch = combinedText.match(/(?:Lokasi|Tempat|Alamat|Wilayah)\s*:\s*([A-Za-z0-9.,'/\s-]{3,80})/i);
  const perihalMatch = combinedText.match(/(?:Perihal|Judul|Kegiatan)\s*:\s*([A-Za-z0-9.,'/\s:-]{4,100})/i);
  const emailMatch = combinedText.match(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/);
  const phoneMatch = combinedText.match(/(?:\+62|08)[0-9\s-]{8,14}/);

  const hasText = combinedText.replace(/[^a-zA-Z0-9]/g, '').length >= 25;
  const warnings: string[] = [];
  if (!hasText) {
    warnings.push('Isi teks pada DOCX sangat singkat; periksa apakah isi naskah berada pada gambar tempelan.');
  }

  return {
    validDocx: true,
    fileType: 'docx',
    textQuality: hasText ? 'text_readable' : 'partial',
    isScanned: false,
    needsManualOcr: false,
    confidenceScore: hasText ? 92 : 45,
    confidenceLabel: hasText ? 'tinggi' : 'sedang',
    pageCount: Math.max(1, pageBreaks),
    paragraphCount: paragraphs.length,
    tableCount,
    title: perihalMatch ? perihalMatch[1].trim() : paragraphs[0] || null,
    subject: perihalMatch ? perihalMatch[1].trim() : null,
    documentNumber: detectedNumbers[0] || null,
    detectedNumbers,
    verificationIds,
    detectedDates: isoDates,
    applicantName: nameMatch ? nameMatch[1].trim() : null,
    location: locMatch ? locMatch[1].trim() : null,
    email: emailMatch ? emailMatch[0].trim().toLowerCase() : null,
    phone: phoneMatch ? phoneMatch[0].replace(/\s+/g, '').trim() : null,
    summarySnippet: combinedText.slice(0, 460),
    paragraphs: paragraphs.slice(0, 30),
    warnings,
  };
}
