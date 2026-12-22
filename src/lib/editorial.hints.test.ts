import test from 'node:test';
import assert from 'node:assert/strict';
import { analyzeEditorialDraftFactualHints } from './editorial';

test('Editorial draft assistant extracts only source-derived hints without fabricating facts or dates', () => {
  const title = 'Pelantikan Pengurus Wilayah Jawa Barat 2026';
  const body = `## Rangkaian Pelantikan

Pada 14 Desember 2026, DPBI Jawa Barat menggelar pelantikan pengurus wilayah serta rapat kerja tahunan di Gedung Merdeka Bandung yang dihadiri perwakilan pelajar dari berbagai kabupaten dan kota.

"Pelajar daerah harus merawat literasi dan etika organisasi," ujar Koordinator Wilayah dalam sambutan resmi pembukaan kegiatan tersebut.`;

  const hints = analyzeEditorialDraftFactualHints(title, body);

  assert.ok(hints.wordCount >= 40);
  assert.equal(hints.readingMinutes, 1);
  assert.equal(hints.suggestedSlug, 'pelantikan-pengurus-wilayah-jawa-barat-2026');
  assert.ok(hints.detectedDates.includes('14 Desember 2026'));
  assert.ok(hints.detectedQuotes.some((q) => q.includes('merawat literasi')));
  assert.ok(hints.detectedHeadings.includes('Rangkaian Pelantikan'));
  assert.ok(hints.suggestedSeoTitle.startsWith('Pelantikan Pengurus Wilayah'));
  assert.equal(hints.consistencyNotes.length, 0);
});

test('Editorial draft assistant surfaces non-fabricating consistency reminders for sparse drafts', () => {
  const sparse = analyzeEditorialDraftFactualHints('', 'Isi sangat pendek.');
  assert.equal(sparse.detectedDates.length, 0);
  assert.equal(sparse.detectedQuotes.length, 0);
  assert.ok(sparse.consistencyNotes.length >= 2);
});
