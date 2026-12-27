import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import type { AuditData, Block, Chapter } from './book-types';
import { escHtml, inlineFormatHtml } from './book-types';
import { buildChaptersPart1 } from './chapters-part1';
import { buildChaptersPart2 } from './chapters-part2';
import { buildChaptersPart3 } from './chapters-part3';
import { buildChaptersPart4 } from './chapters-part4';

const require = createRequire(import.meta.url);
const ROOT = process.cwd();
const SRC_DIR = path.resolve(ROOT, 'docs/pedoman-induk/src');
const DIAG_DIR = path.resolve(ROOT, 'docs/pedoman-induk/diagrams');
const SCR_DIR = path.resolve(ROOT, 'docs/pedoman-induk/screenshots');
const AUDIT_PATH = path.resolve(SRC_DIR, 'audit-data.json');
const OUT_MD = path.resolve(SRC_DIR, 'BUKU_PEDOMAN_INDUK_SATU_DPBI_v4.13.0.md');
const OUT_HTML = path.resolve(SRC_DIR, 'book.html');
const OUT_PDF = path.resolve(ROOT, 'BUKU_PEDOMAN_INDUK_SATU_DPBI_v4.13.0.pdf');

const LOGO_DPBI_PATH = path.resolve(ROOT, 'public/assets/aistudio/logotp_bf31c116.png');
const LOGO_SATU_PATH = path.resolve(ROOT, 'public/assets/aistudio/icon-utama_7bb14cc7.png');

const audit: AuditData = JSON.parse(fs.readFileSync(AUDIT_PATH, 'utf8'));

const chapters: Chapter[] = [
  ...buildChaptersPart1(audit),
  ...buildChaptersPart2(audit),
  ...buildChaptersPart3(audit),
  ...buildChaptersPart4(audit),
];

function imgDataUri(filePath: string): string {
  const buf = fs.readFileSync(filePath);
  return `data:image/png;base64,${buf.toString('base64')}`;
}

const logoDpbiUri = imgDataUri(LOGO_DPBI_PATH);
const logoSatuUri = imgDataUri(LOGO_SATU_PATH);

// Preload screenshots & SVGs
const screenshotCache = new Map<string, string>();
const svgCache = new Map<string, string>();
for (const ch of chapters) {
  for (const sec of ch.sections) {
    for (const blk of sec.blocks) {
      if (blk.type === 'screenshot' && !screenshotCache.has(blk.file)) {
        screenshotCache.set(blk.file, imgDataUri(path.join(SCR_DIR, blk.file)));
      }
      if (blk.type === 'diagram' && !svgCache.has(blk.file)) {
        const rawSvg = fs.readFileSync(path.join(DIAG_DIR, blk.file), 'utf8').replace(/^<\?xml[^>]*\?>\s*/i, '');
        svgCache.set(blk.file, rawSvg.replace('<svg ', '<svg style="width:100%;height:auto;display:block;" '));
      }
    }
  }
}

// Collect TOC, Figures, and Tables registries
interface TocEntry { kind: 'chapter' | 'section'; label: string; searchTokens: string[]; page?: number }
interface ListEntry { id: string; label: string; searchTokens: string[]; page?: number }

const tocEntries: TocEntry[] = [];
const figureEntries: ListEntry[] = [];
const tableEntries: ListEntry[] = [];

for (const ch of chapters) {
  tocEntries.push({
    kind: 'chapter',
    label: `BAB ${ch.number} — ${ch.title}`,
    searchTokens: [`BAB ${ch.number} — ${ch.title}`, `BAB ${ch.number}`, ch.title],
  });
  for (const sec of ch.sections) {
    tocEntries.push({
      kind: 'section',
      label: sec.title,
      searchTokens: [sec.title, sec.title.split('(')[0].trim()],
    });
    for (const blk of sec.blocks) {
      if (blk.type === 'diagram' || blk.type === 'screenshot') {
        figureEntries.push({
          id: blk.id,
          label: blk.caption,
          searchTokens: [blk.caption.split('—')[0].trim(), blk.caption.slice(0, 48)],
        });
      }
      if (blk.type === 'table') {
        tableEntries.push({
          id: blk.id,
          label: blk.caption,
          searchTokens: [blk.caption.split('—')[0].trim(), blk.caption.slice(0, 48)],
        });
      }
    }
  }
}

// ---------------------------------------------------------------------------
// 1. Generate Unified Editable Markdown
// ---------------------------------------------------------------------------
function renderBlockMd(b: Block): string {
  switch (b.type) {
    case 'p':
      return `${b.text}\n`;
    case 'h3':
      return `#### ${b.text}\n`;
    case 'ul':
      return b.items.map((it) => `- ${it}`).join('\n') + '\n';
    case 'ol':
      return b.items.map((it, i) => `${i + 1}. ${it}`).join('\n') + '\n';
    case 'callout':
      return `> **[${b.kind.toUpperCase()}] ${b.title}**\n> ${b.text}\n`;
    case 'table': {
      const head = `**${b.caption}**\n\n| ${b.headers.join(' | ')} |\n| ${b.headers.map(() => '---').join(' | ')} |`;
      const body = b.rows.map((r) => `| ${r.map((c) => String(c ?? '—').replace(/\n/g, ' ')).join(' | ')} |`).join('\n');
      return `${head}\n${body}\n`;
    }
    case 'diagram':
      return `![${b.caption}](../diagrams/${b.file})\n*${b.caption}*\n`;
    case 'screenshot':
      return `![${b.caption}](../screenshots/${b.file})\n*${b.caption}*\n`;
    case 'guide':
      return [
        `#### ${b.title}`,
        `- **Peran Terkait:** ${b.role}`,
        `- **Tujuan:** ${b.tujuan}`,
        `- **Persyaratan:** ${b.persyaratan.join('; ')}`,
        `- **Langkah-Langkah:**`,
        ...b.langkah.map((l, idx) => `  ${idx + 1}. ${l}`),
        `- **Hasil yang Diharapkan:** ${b.hasil}`,
        `- **Kesalahan Umum:** ${b.kesalahanUmum.join('; ')}`,
        `- **Solusi:** ${b.solusi.join('; ')}`,
        '',
      ].join('\n');
  }
}

const mdOut = [
  '# BUKU PEDOMAN INDUK SATU DPBI',
  '*Panduan Sistem, Tata Kelola, Mekanisme Organisasi, Administrasi Digital, dan Pengoperasian Sistem Administrasi Terpadu Duta Pelajar Berbudaya Indonesia.*',
  '',
  '- **Versi Aplikasi Acuan:** 4.13.0',
  '- **Tanggal Penyusunan:** 27 Desember 2026',
  '- **Status Dokumen:** Pedoman Induk Internal',
  '- **Alamat Aplikasi:** https://satu.dutapelajarberbudaya.web.id',
  '- **Repository:** https://github.com/Alfinorizkih/Satu-DPBI-V4',
  '',
  '---',
  '',
  ...chapters.flatMap((ch) => [
    `## BAB ${ch.number} — ${ch.title}`,
    `*${ch.subtitle}*`,
    '',
    ...ch.sections.flatMap((sec) => [`### ${sec.title}`, '', ...sec.blocks.map(renderBlockMd)]),
    '---',
    '',
  ]),
].join('\n');

fs.writeFileSync(OUT_MD, mdOut);
console.log('Generated Markdown source:', OUT_MD);

// ---------------------------------------------------------------------------
// 2. Render Print-Grade Institutional A4 HTML
// ---------------------------------------------------------------------------
function renderBlockHtml(b: Block): string {
  switch (b.type) {
    case 'p':
      return `<p class="body-p">${inlineFormatHtml(b.text)}</p>`;
    case 'h3':
      return `<h4 class="sub-h4">${inlineFormatHtml(b.text)}</h4>`;
    case 'ul':
      return `<ul class="styled-ul">${b.items.map((it) => `<li>${inlineFormatHtml(it)}</li>`).join('')}</ul>`;
    case 'ol':
      return `<ol class="styled-ol">${b.items.map((it) => `<li>${inlineFormatHtml(it)}</li>`).join('')}</ol>`;
    case 'callout':
      return `
        <div class="callout callout-${b.kind}">
          <div class="callout-title">${escHtml(b.title)}</div>
          <div class="callout-body">${inlineFormatHtml(b.text)}</div>
        </div>`;
    case 'table': {
      const cls = b.compact ? 'data-table compact' : 'data-table';
      return `
        <div class="table-wrap" id="${escHtml(b.id)}">
          <div class="table-caption">${inlineFormatHtml(b.caption)}</div>
          <table class="${cls}">
            <thead><tr>${b.headers.map((h) => `<th>${inlineFormatHtml(h)}</th>`).join('')}</tr></thead>
            <tbody>
              ${b.rows.map((row) => `<tr>${row.map((cell) => `<td>${inlineFormatHtml(cell)}</td>`).join('')}</tr>`).join('')}
            </tbody>
          </table>
        </div>`;
    }
    case 'diagram':
      return `
        <figure class="figure-card diagram-card" id="${escHtml(b.id)}">
          <div class="diagram-frame">${svgCache.get(b.file) ?? ''}</div>
          <figcaption>${inlineFormatHtml(b.caption)}</figcaption>
        </figure>`;
    case 'screenshot':
      return `
        <figure class="figure-card screenshot-card" id="${escHtml(b.id)}">
          <img class="scr-img" src="${screenshotCache.get(b.file) ?? ''}" alt="${escHtml(b.caption)}" />
          <figcaption>${inlineFormatHtml(b.caption)}</figcaption>
        </figure>`;
    case 'guide':
      return `
        <div class="guide-card">
          <div class="guide-header">
            <span class="guide-role">${escHtml(b.role)}</span>
            <h4 class="guide-title">${inlineFormatHtml(b.title)}</h4>
          </div>
          <div class="guide-grid">
            <div class="guide-row"><strong>Tujuan:</strong> ${inlineFormatHtml(b.tujuan)}</div>
            <div class="guide-row"><strong>Persyaratan:</strong>
              <ul>${b.persyaratan.map((p) => `<li>${inlineFormatHtml(p)}</li>`).join('')}</ul>
            </div>
            <div class="guide-row"><strong>Langkah-Langkah:</strong>
              <ol>${b.langkah.map((l) => `<li>${inlineFormatHtml(l)}</li>`).join('')}</ol>
            </div>
            <div class="guide-row guide-ok"><strong>Hasil yang Diharapkan:</strong> ${inlineFormatHtml(b.hasil)}</div>
            <div class="guide-split">
              <div class="guide-err"><strong>Kesalahan Umum:</strong><ul>${b.kesalahanUmum.map((e) => `<li>${inlineFormatHtml(e)}</li>`).join('')}</ul></div>
              <div class="guide-fix"><strong>Solusi Aman:</strong><ul>${b.solusi.map((s) => `<li>${inlineFormatHtml(s)}</li>`).join('')}</ul></div>
            </div>
          </div>
        </div>`;
  }
}

function buildHtml(
  toc: TocEntry[],
  figs: ListEntry[],
  tbls: ListEntry[],
): string {
  const tocRowsHtml = toc
    .map((e) => {
      const pg = e.page ? String(e.page) : '..';
      const cls = e.kind === 'chapter' ? 'toc-ch' : 'toc-sec';
      return `<div class="toc-row ${cls}"><span class="toc-label">${inlineFormatHtml(e.label)}</span><span class="toc-dots"></span><span class="toc-pg">${pg}</span></div>`;
    })
    .join('\n');

  const figRowsHtml = figs
    .map((f) => `<div class="toc-row toc-item"><span class="toc-label">${inlineFormatHtml(f.label)}</span><span class="toc-dots"></span><span class="toc-pg">${f.page ?? '..'}</span></div>`)
    .join('\n');

  const tblRowsHtml = tbls
    .map((t) => `<div class="toc-row toc-item"><span class="toc-label">${inlineFormatHtml(t.label)}</span><span class="toc-dots"></span><span class="toc-pg">${t.page ?? '..'}</span></div>`)
    .join('\n');

  const chaptersHtml = chapters
    .map(
      (ch) => `
    <section class="chapter-block" id="${escHtml(ch.id)}">
      <div class="chapter-banner">
        <div class="ch-kicker">BAGIAN ${String(ch.number).padStart(2, '0')} · SATU DPBI v4.13.0</div>
        <h1 class="ch-title">BAB ${ch.number} — ${escHtml(ch.title)}</h1>
        <p class="ch-sub">${escHtml(ch.subtitle)}</p>
      </div>
      ${ch.sections
        .map(
          (sec) => `
        <div class="sec-block" id="${escHtml(sec.id)}">
          <h2 class="sec-title">${inlineFormatHtml(sec.title)}</h2>
          ${sec.blocks.map(renderBlockHtml).join('\n')}
        </div>`,
        )
        .join('\n')}
    </section>`,
    )
    .join('\n');

  return `<!DOCTYPE html>
<html lang="id">
<head>
<meta charset="UTF-8" />
<title>BUKU PEDOMAN INDUK SATU DPBI v4.13.0</title>
<style>
  @page {
    size: A4 portrait;
    margin: 20mm 15mm 20mm 15mm;
    @top-left {
      content: "BUKU PEDOMAN INDUK SATU DPBI v4.13.0";
      font-family: 'DejaVu Sans', Arial, sans-serif;
      font-size: 7.5pt;
      font-weight: 700;
      color: #0F294A;
      border-bottom: 0.75pt solid #CBD5E1;
      padding-bottom: 3pt;
      margin-bottom: 4pt;
    }
    @top-right {
      content: "Pedoman Induk Internal · Duta Pelajar Berbudaya Indonesia";
      font-family: 'DejaVu Sans', Arial, sans-serif;
      font-size: 7.5pt;
      color: #64748B;
      border-bottom: 0.75pt solid #CBD5E1;
      padding-bottom: 3pt;
      margin-bottom: 4pt;
    }
    @bottom-left {
      content: "satu.dutapelajarberbudaya.web.id · Dokumen Resmi Internal";
      font-family: 'DejaVu Sans', Arial, sans-serif;
      font-size: 7.5pt;
      color: #64748B;
      border-top: 0.75pt solid #CBD5E1;
      padding-top: 3pt;
    }
    @bottom-right {
      content: "Halaman " counter(page) " dari " counter(pages);
      font-family: 'DejaVu Sans', Arial, sans-serif;
      font-size: 8pt;
      font-weight: 700;
      color: #0F294A;
      border-top: 0.75pt solid #CBD5E1;
      padding-top: 3pt;
    }
  }
  @page :first {
    margin: 0;
    @top-left { content: none; }
    @top-right { content: none; }
    @bottom-left { content: none; }
    @bottom-right { content: none; }
  }

  * { box-sizing: border-box; }
  body {
    margin: 0;
    padding: 0;
    font-family: 'DejaVu Sans', 'Liberation Sans', Arial, sans-serif;
    font-size: 9.4pt;
    line-height: 1.56;
    color: #1E293B;
    background: #FFFFFF;
  }

  /* Cover Page */
  .cover-page {
    width: 210mm;
    height: 296.5mm;
    overflow: hidden;
    page-break-after: always;
    background: linear-gradient(160deg, #091B33 0%, #0F294A 52%, #173B6C 100%);
    color: #FFFFFF;
    padding: 18mm 18mm 16mm 18mm;
    display: flex;
    flex-direction: column;
    justify-content: space-between;
    position: relative;
  }
  .cover-gold-bar {
    height: 4px;
    width: 100%;
    background: linear-gradient(90deg, #D4A13E, #FDE68A, #B48327);
    border-radius: 2px;
    margin-bottom: 10mm;
  }
  .cover-logos {
    display: flex;
    align-items: center;
    gap: 14px;
    margin-bottom: 12mm;
  }
  .logo-pill {
    background: rgba(255,255,255,0.97);
    border: 1.5px solid #D4A13E;
    border-radius: 12px;
    padding: 8px 14px;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    height: 68px;
    box-shadow: 0 8px 24px rgba(0,0,0,0.22);
  }
  .logo-pill img { max-height: 50px; width: auto; object-fit: contain; display: block; }
  .cover-kicker {
    display: inline-block;
    background: rgba(180,131,39,0.22);
    border: 1px solid #D4A13E;
    color: #FDE68A;
    font-size: 8.5pt;
    font-weight: 700;
    letter-spacing: 1.4px;
    padding: 5px 12px;
    border-radius: 6px;
    margin-bottom: 8mm;
  }
  .cover-title {
    font-size: 30pt;
    line-height: 1.15;
    font-weight: 800;
    margin: 0 0 6mm 0;
    color: #FFFFFF;
    letter-spacing: -0.3px;
  }
  .cover-subtitle {
    font-size: 12pt;
    line-height: 1.5;
    color: #E2E8F0;
    font-weight: 400;
    margin: 0 0 12mm 0;
    max-width: 162mm;
    border-left: 3.5px solid #D4A13E;
    padding-left: 12px;
  }
  .cover-meta-grid {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 8px 14px;
    background: rgba(255,255,255,0.08);
    border: 1px solid rgba(255,255,255,0.18);
    border-radius: 10px;
    padding: 14px 16px;
    margin-top: 6mm;
  }
  .cover-meta-item .lbl { font-size: 7.5pt; text-transform: uppercase; letter-spacing: 0.7px; color: #FDE68A; font-weight: 700; }
  .cover-meta-item .val { font-size: 9.2pt; color: #FFFFFF; font-weight: 600; margin-top: 2px; word-break: break-word; }
  .cover-footer {
    border-top: 1px solid rgba(255,255,255,0.22);
    padding-top: 10px;
    display: flex;
    justify-content: space-between;
    font-size: 8.2pt;
    color: #CBD5E1;
  }

  /* Front Matter Pages */
  .front-page { page-break-before: always; }
  .fm-title {
    font-size: 16pt;
    font-weight: 800;
    color: #0F294A;
    border-bottom: 2.5px solid #B48327;
    padding-bottom: 5px;
    margin: 0 0 12px 0;
  }
  .fm-sub { font-size: 9pt; color: #64748B; margin: -6px 0 12px 0; }

  /* TOC / Lists */
  .toc-row {
    display: flex;
    align-items: baseline;
    font-size: 8.7pt;
    line-height: 1.45;
    margin-bottom: 3.5px;
    break-inside: avoid;
  }
  .toc-ch { font-weight: 700; color: #0F294A; margin-top: 7px; font-size: 9.3pt; }
  .toc-sec { padding-left: 14px; color: #334155; font-size: 8.4pt; }
  .toc-item { color: #334155; font-size: 8.3pt; margin-bottom: 4px; }
  .toc-label { flex: 0 1 auto; }
  .toc-dots { flex: 1 1 auto; border-bottom: 1px dotted #94A3B8; margin: 0 6px; min-width: 14px; }
  .toc-pg { flex: 0 0 auto; font-weight: 700; color: #0F294A; min-width: 22px; text-align: right; }

  /* Chapters */
  .chapter-block { page-break-before: always; }
  .chapter-banner {
    background: linear-gradient(135deg, #0F294A 0%, #1D4478 100%);
    color: #FFFFFF;
    border-radius: 10px;
    padding: 14px 18px;
    border-bottom: 4px solid #B48327;
    margin-bottom: 16px;
    break-inside: avoid;
  }
  .ch-kicker { font-size: 7.8pt; font-weight: 700; letter-spacing: 1px; color: #FDE68A; margin-bottom: 4px; }
  .ch-title { font-size: 16.5pt; font-weight: 800; margin: 0 0 4px 0; color: #FFFFFF; line-height: 1.25; }
  .ch-sub { font-size: 8.8pt; margin: 0; color: #E2E8F0; line-height: 1.4; }

  .sec-title {
    font-size: 12pt;
    font-weight: 700;
    color: #0F294A;
    border-left: 4px solid #B48327;
    padding-left: 9px;
    margin: 16px 0 8px 0;
    page-break-after: avoid;
  }
  .sub-h4 { font-size: 10pt; font-weight: 700; color: #1D4478; margin: 12px 0 5px 0; page-break-after: avoid; }
  .body-p { margin: 0 0 8px 0; text-align: justify; }
  .styled-ul, .styled-ol { margin: 4px 0 10px 0; padding-left: 18px; }
  .styled-ul li, .styled-ol li { margin-bottom: 4.5px; }

  code {
    font-family: 'DejaVu Sans Mono', 'Liberation Mono', monospace;
    font-size: 7.9pt;
    background: #F1F5F9;
    color: #0F294A;
    padding: 1px 3.5px;
    border-radius: 3px;
    border: 0.5px solid #E2E8F0;
    overflow-wrap: break-word;
  }
  th code {
    background: rgba(255,255,255,0.16);
    color: #FDE68A;
    border-color: rgba(255,255,255,0.28);
    white-space: nowrap;
  }

  /* Callouts */
  .callout {
    border-radius: 8px;
    padding: 10px 13px;
    margin: 10px 0 12px 0;
    break-inside: avoid;
    border: 1px solid #CBD5E1;
  }
  .callout-info { background: #F0F9FF; border-left: 4px solid #0284C7; }
  .callout-warn { background: #FEF7E6; border-left: 4px solid #B48327; }
  .callout-danger { background: #FEF2F2; border-left: 4px solid #B91C1C; }
  .callout-audit { background: #F8FAFC; border-left: 4px solid #0F294A; }
  .callout-title { font-size: 9pt; font-weight: 700; color: #0F294A; margin-bottom: 4px; }
  .callout-body { font-size: 8.7pt; color: #334155; line-height: 1.5; }

  /* Tables */
  .table-wrap { margin: 10px 0 14px 0; }
  .table-caption { font-size: 8.6pt; font-weight: 700; color: #0F294A; margin-bottom: 5px; page-break-after: avoid; }
  table.data-table {
    width: 100%;
    border-collapse: collapse;
    font-size: 8.1pt;
    line-height: 1.42;
    table-layout: auto;
  }
  table.data-table.compact { font-size: 7.6pt; line-height: 1.36; }
  table.data-table thead { display: table-header-group; }
  table.data-table tr { break-inside: avoid; }
  table.data-table th {
    background: #0F294A;
    color: #FFFFFF;
    text-align: left;
    padding: 6px 7px;
    font-weight: 700;
    border: 0.75px solid #0F294A;
    vertical-align: top;
    word-break: normal;
  }
  table.data-table td {
    padding: 5px 7px;
    border: 0.75px solid #CBD5E1;
    vertical-align: top;
    overflow-wrap: break-word;
    word-break: normal;
  }
  table.data-table td:first-child { min-width: 30px; }
  table.data-table td:last-child { overflow-wrap: anywhere; }
  table.data-table tbody tr:nth-child(even) { background: #F8FAFC; }

  /* Figures & Screenshots */
  .figure-card {
    margin: 10px 0 14px 0;
    border: 1px solid #CBD5E1;
    border-radius: 8px;
    padding: 8px;
    background: #F8FAFC;
    break-inside: avoid;
  }
  .figure-card figcaption {
    font-size: 8.2pt;
    font-weight: 700;
    color: #0F294A;
    text-align: center;
    margin-top: 6px;
  }
  .diagram-frame { background: #FFFFFF; border-radius: 6px; overflow: hidden; }
  .scr-img {
    width: 100%;
    max-height: 105mm;
    object-fit: contain;
    display: block;
    margin: 0 auto;
    border-radius: 5px;
    border: 1px solid #CBD5E1;
    background: #FFFFFF;
  }

  /* Step-by-step Role Guides */
  .guide-card {
    border: 1px solid #CBD5E1;
    border-radius: 8px;
    margin: 10px 0 14px 0;
    overflow: hidden;
    break-inside: avoid;
  }
  .guide-header {
    background: #0F294A;
    color: #FFFFFF;
    padding: 8px 12px;
    border-bottom: 2.5px solid #B48327;
  }
  .guide-role {
    display: inline-block;
    font-size: 7.3pt;
    font-weight: 700;
    color: #FDE68A;
    text-transform: uppercase;
    letter-spacing: 0.5px;
  }
  .guide-title { margin: 2px 0 0 0; font-size: 9.8pt; font-weight: 700; color: #FFFFFF; }
  .guide-grid { padding: 9px 12px; font-size: 8.4pt; background: #FFFFFF; }
  .guide-row { margin-bottom: 6px; }
  .guide-row ul, .guide-row ol { margin: 3px 0 0 0; padding-left: 17px; }
  .guide-ok { background: #ECFDF5; border-left: 3px solid #047857; padding: 5px 8px; border-radius: 4px; }
  .guide-split { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; margin-top: 6px; }
  .guide-err { background: #FEF2F2; border-left: 3px solid #B91C1C; padding: 5px 8px; border-radius: 4px; }
  .guide-fix { background: #F0F9FF; border-left: 3px solid #0284C7; padding: 5px 8px; border-radius: 4px; }
  .guide-err ul, .guide-fix ul { margin: 3px 0 0 0; padding-left: 15px; }
</style>
</head>
<body>

  <!-- COVER PAGE -->
  <div class="cover-page">
    <div>
      <div class="cover-gold-bar"></div>
      <div class="cover-logos">
        <div class="logo-pill"><img src="${logoDpbiUri}" alt="Logo Duta Pelajar Berbudaya Indonesia" /></div>
        <div class="logo-pill"><img src="${logoSatuUri}" alt="Logo SATU DPBI" /></div>
      </div>
      <div class="cover-kicker">PEDOMAN INDUK INTERNAL RESMI · VERSI 4.13.0</div>
      <h1 class="cover-title">BUKU PEDOMAN INDUK SATU DPBI</h1>
      <p class="cover-subtitle">Panduan Sistem, Tata Kelola, Mekanisme Organisasi, Administrasi Digital, dan Pengoperasian Sistem Administrasi Terpadu Duta Pelajar Berbudaya Indonesia.</p>
    </div>

    <div>
      <div class="cover-meta-grid">
        <div class="cover-meta-item"><div class="lbl">Nama Sistem</div><div class="val">SATU DPBI</div></div>
        <div class="cover-meta-item"><div class="lbl">Organisasi</div><div class="val">Duta Pelajar Berbudaya Indonesia</div></div>
        <div class="cover-meta-item"><div class="lbl">Versi Aplikasi Acuan</div><div class="val">4.13.0 (182 Tabel · 41 Migrasi · ${audit.counts.endpoints} Endpoint)</div></div>
        <div class="cover-meta-item"><div class="lbl">Tanggal Penyusunan</div><div class="val">27 Desember 2026</div></div>
        <div class="cover-meta-item"><div class="lbl">Status Dokumen</div><div class="val">Pedoman Induk Internal</div></div>
        <div class="cover-meta-item"><div class="lbl">Alamat Aplikasi</div><div class="val">https://satu.dutapelajarberbudaya.web.id</div></div>
        <div class="cover-meta-item"><div class="lbl">Repository Sumber</div><div class="val">https://github.com/Alfinorizkih/Satu-DPBI-V4</div></div>
        <div class="cover-meta-item"><div class="lbl">Cakupan Pembaca</div><div class="val">Founder, Pembina, Super Admin, Pengurus Nasional, Korwil, Duta, Pengembang</div></div>
      </div>
      <div class="cover-footer" style="margin-top: 10mm;">
        <span>© 2026 Duta Pelajar Berbudaya Indonesia · Tata Kelola & Rekayasa Sistem</span>
        <span>Edisi Induk 1.0.0 (Acuan v4.13.0)</span>
      </div>
    </div>
  </div>

  <!-- FRONT MATTER: IDENTITAS, KATA PENGANTAR, TUJUAN, CARA PENGGUNAAN -->
  <div class="front-page">
    <h1 class="fm-title">Lembar Identitas, Kata Pengantar & Cara Menggunakan Pedoman</h1>
    <p class="fm-sub">Bagian Pembuka Resmi — BUKU PEDOMAN INDUK SATU DPBI v4.13.0</p>

    <div class="callout callout-audit">
      <div class="callout-title">Identitas Resmi Dokumen</div>
      <div class="callout-body">
        <strong>Judul:</strong> Buku Pedoman Induk SATU DPBI<br/>
        <strong>Subjudul:</strong> Panduan Sistem, Tata Kelola, Mekanisme Organisasi, Administrasi Digital, dan Pengoperasian Sistem Administrasi Terpadu Duta Pelajar Berbudaya Indonesia.<br/>
        <strong>Versi Sistem Acuan:</strong> <code>4.13.0</code> · <strong>Tanggal Penyusunan:</strong> 27 Desember 2026 · <strong>Status:</strong> Pedoman Induk Internal<br/>
        <strong>Verifikasi Kejujuran Audit:</strong> Seluruh angka, nama peran, nama tabel, migrasi, endpoint, pekerjaan penjadwal, dan tangkapan layar pada buku ini diekstrak langsung dari basis kode dan SQLite WAL aktual v4.13.0 tanpa data fiktif atau rahasia.
      </div>
    </div>

    <h3 class="sub-h4">Kata Pengantar</h3>
    <p class="body-p">Puji syukur ke hadirat Tuhan Yang Maha Esa atas tersusunnya <strong>Buku Pedoman Induk SATU DPBI</strong> versi acuan <strong>4.13.0</strong>. Seiring berkembangnya gerakan Duta Pelajar Berbudaya Indonesia di 38 provinsi, organisasi memerlukan satu rujukan tunggal yang menjembatani tata kelola kelembagaan, disiplin administrasi digital, perlindungan data pelajar, dan ketahanan teknologi perangkat lunak.</p>
    <p class="body-p">Pedoman induk ini dirancang bukan semata untuk pengembang perangkat lunak, melainkan agar Founder, Co-Founder, Dewan Pembina Yayasan, Penanggung Jawab, Super Admin, Pengurus Nasional 6 Bidang, Sekretariat Nasional, Koordinator Wilayah 38 Provinsi, Duta, hingga pengelola sistem penerus memiliki pemahaman yang seragam mengenai cara organisasi ini bekerja dan bagaimana sistem menjaganya.</p>

    <h3 class="sub-h4">Tujuan & Ruang Lingkup</h3>
    <ul class="styled-ul">
      <li><strong>Menyatukan Peta Tata Kelola & Sistem:</strong> Menjelaskan kaitan antara struktur organisasi DPBI, siklus hidup 15 tahap Duta, pemisahan kohort Non-Duta, serta penegakan RBAC 8 peran di dalam server.</li>
      <li><strong>Menjadi Panduan Operasional Harian:</strong> Memberikan langkah kerja terstruktur per peran (termasuk 21 topik khusus Super Admin, panduan Korwil, dan panduan Duta/Alumni) lengkap dengan penanganan kesalahan umum.</li>
      <li><strong>Menjamin Keberlanjutan Teknis & Audit:</strong> Mendokumentasikan 182 tabel basis data, 41 migrasi, 19 job & 14 aturan scheduler WIB, API Gateway v1, prosedur backup WAL-safe, SOP, dan daftar temuan jujur hal-hal yang belum terimplementasi.</li>
    </ul>

    <h3 class="sub-h4">Cara Menggunakan Buku Pedoman Ini</h3>
    <table class="data-table compact">
      <thead><tr><th>Profil Pembaca</th><th>Bab yang Wajib Diprioritaskan</th></tr></thead>
      <tbody>
        <tr><td><strong>Founder, Co-Founder, Pembina & Pengurus Nasional</strong></td><td>Bab 1, Bab 2, Bab 3, Bab 5, Bab 6 (Matriks RBAC & TPA), Bab 19 (14 SOP), & Daftar Temuan Audit.</td></tr>
        <tr><td><strong>Super Admin & Wakil Super Admin</strong></td><td>Bab 6, Bab 7 (Alur 4, 6, 9, 10, 12, 15), <strong>Bab 8 (21 Topik Khusus Super Admin)</strong>, Bab 13, Bab 14, Bab 16, Bab 17, Bab 18.</td></tr>
        <tr><td><strong>Sekretariat Nasional & Koordinator Wilayah</strong></td><td>Bab 2, Bab 3, Bab 6, Bab 7 (Alur 3–13), <strong>Bab 9 (Panduan Korwil)</strong>, Bab 11 (Dokumen & TTE), Bab 19.</td></tr>
        <tr><td><strong>Duta Pelajar & Alumni</strong></td><td>Bab 1, Bab 3, Bab 7 (Alur 1, 2, 3, 7, 8, 11, 14, 15), <strong>Bab 10 (Panduan Duta & Alumni 30 Hari)</strong>.</td></tr>
        <tr><td><strong>Tim Pengembang & Penjaga Infrastruktur</strong></td><td>Bab 4, Bab 13, Bab 14 (182 Tabel & 41 Migrasi), Bab 15 (Scheduler WIB), Bab 16, Bab 17, Bab 20, Bab 21.</td></tr>
      </tbody>
    </table>
  </div>

  <!-- DAFTAR ISI -->
  <div class="front-page">
    <h1 class="fm-title">Daftar Isi</h1>
    <p class="fm-sub">Pemetaan Lengkap Bab 1 s.d. Bab 21 beserta Nomor Halaman Terkalibrasi</p>
    ${tocRowsHtml}
  </div>

  <!-- DAFTAR GAMBAR & TABEL -->
  <div class="front-page">
    <h1 class="fm-title">Daftar Gambar, Diagram & Tabel</h1>
    <p class="fm-sub">13 Diagram Arsitektur/Alur SVG, 18 Tangkapan Layar Aktual & Seluruh Tabel Referensi</p>
    <h3 class="sub-h4">Daftar Gambar (Diagram & Tangkapan Layar)</h3>
    ${figRowsHtml}
    <h3 class="sub-h4" style="margin-top:14px;">Daftar Tabel</h3>
    ${tblRowsHtml}
  </div>

  <!-- BODY CHAPTERS (BAB 1 - 21) -->
  ${chaptersHtml}

</body>
</html>`;
}

// ---------------------------------------------------------------------------
// 3. Two-Pass PDF Build with Exact Page Number Calibration
// ---------------------------------------------------------------------------
async function compilePdf(): Promise<void> {
  const pwPath = '/usr/local/share/bun-global/node_modules/playwright-core';
  const { chromium } = require(pwPath);

  console.log('Pass 1: Writing initial HTML and rendering PDF...');
  fs.writeFileSync(OUT_HTML, buildHtml(tocEntries, figureEntries, tableEntries));

  const browser = await chromium.launch({ headless: true, args: ['--no-sandbox'] });
  try {
    const page = await browser.newPage();

    // Pass 1
    await page.goto(`file://${OUT_HTML}`, { waitUntil: 'load', timeout: 60000 });
    await page.pdf({
      path: OUT_PDF,
      format: 'A4',
      printBackground: true,
      preferCSSPageSize: true,
      timeout: 120000,
    });

    // Extract per-page text using Ghostscript txtwrite (%04d pattern -> 1 file per exact PDF page)
    const tmpPagesDir = '/tmp/dpbi_pdf_pages';
    fs.rmSync(tmpPagesDir, { recursive: true, force: true });
    fs.mkdirSync(tmpPagesDir, { recursive: true });
    execFileSync('gs', ['-q', '-sDEVICE=txtwrite', '-o', `${tmpPagesDir}/p_%04d.txt`, OUT_PDF], {
      maxBuffer: 50 * 1024 * 1024,
    });
    const pageFiles = fs.readdirSync(tmpPagesDir).filter((f) => f.endsWith('.txt')).sort();
    const norm = (s: string) =>
      s
        .replace(/\uFB00/g, 'ff')
        .replace(/\uFB01/g, 'fi')
        .replace(/\uFB02/g, 'fl')
        .replace(/\uFB03/g, 'ffi')
        .replace(/\uFB04/g, 'ffl')
        .replace(/[`*]/g, '')
        .replace(/\(\s+/g, '(')
        .replace(/\s+\)/g, ')')
        .replace(/\s+/g, ' ')
        .trim();
    const normPages = pageFiles.map((f) => norm(fs.readFileSync(path.join(tmpPagesDir, f), 'utf8')));

    // Skip Cover & Front Matter (Daftar Isi / Daftar Gambar / Daftar Tabel) when locating actual body items
    let bodyStartPageIdx = normPages.findIndex((txt) => txt.includes('BAGIAN 01') && txt.includes('BAB 1'));
    if (bodyStartPageIdx < 0) bodyStartPageIdx = 3;

    const findPage = (tokens: string[]): number | undefined => {
      for (let i = bodyStartPageIdx; i < normPages.length; i++) {
        const pageTxt = normPages[i];
        if (tokens.some((tok) => pageTxt.includes(norm(tok)))) {
          return i + 1;
        }
      }
      return undefined;
    };

    for (const e of tocEntries) e.page = findPage(e.searchTokens);
    for (const f of figureEntries) f.page = findPage(f.searchTokens);
    for (const t of tableEntries) t.page = findPage(t.searchTokens);

    const missingToc = tocEntries.filter((e) => !e.page).map((e) => e.label);
    const missingFig = figureEntries.filter((f) => !f.page).map((f) => f.label);
    const missingTbl = tableEntries.filter((t) => !t.page).map((t) => t.label);
    console.log(
      `Pass 1 complete: ${normPages.length} total pages (BAB 1 starts on p.${bodyStartPageIdx + 1}). Missing -> TOC:${missingToc.length}, Fig:${missingFig.length}, Tbl:${missingTbl.length}`,
    );
    if (missingToc.length) console.log('Missing TOC:', missingToc);
    if (missingFig.length) console.log('Missing Fig:', missingFig);
    if (missingTbl.length) console.log('Missing Tbl:', missingTbl);

    // Pass 2: Rebuild HTML with exact page numbers and render final PDF
    fs.writeFileSync(OUT_HTML, buildHtml(tocEntries, figureEntries, tableEntries));
    await page.goto(`file://${OUT_HTML}`, { waitUntil: 'load', timeout: 60000 });
    await page.pdf({
      path: OUT_PDF,
      format: 'A4',
      printBackground: true,
      preferCSSPageSize: true,
      timeout: 120000,
    });
    fs.rmSync(tmpPagesDir, { recursive: true, force: true });
    console.log('Pass 2 complete! Final PDF written to:', OUT_PDF);
  } finally {
    await browser.close();
  }
}

compilePdf().catch((err) => {
  console.error(err);
  process.exit(1);
});
