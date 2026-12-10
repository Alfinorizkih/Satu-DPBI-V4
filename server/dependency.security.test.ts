import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import test from 'node:test';
import ExcelJS from 'exceljs';

const rootRequire = createRequire(import.meta.url);
const excelRequire = createRequire(rootRequire.resolve('exceljs'));
const archiverRequire = createRequire(excelRequire.resolve('archiver'));
const utilsPath = archiverRequire.resolve('archiver-utils');
const utilsRequire = createRequire(utilsPath);

const glob = utilsRequire('glob') as {
  sync: (pattern: string, options: { cwd: string }) => string[];
};

const archiverUtils = utilsRequire(utilsPath) as {
  file: {
    expand: (options: { cwd: string }, patterns: string[]) => string[];
  };
};

test('Security dependency: glob.sync and archiver-utils remain compatible', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'satu-dpbi-glob-'));

  try {
    fs.writeFileSync(path.join(dir, 'marker.txt'), 'SATU DPBI');

    assert.ok(glob.sync('*.txt', { cwd: dir }).includes('marker.txt'));

    const matches = archiverUtils.file.expand(
      { cwd: dir },
      ['*.txt']
    );

    assert.ok(matches.includes('marker.txt'));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('Security dependency: ExcelJS XLSX write/read round-trip', async () => {
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet('SATU DPBI QA');

  sheet.getCell('A1').value = 'SATU DPBI';
  sheet.getCell('B1').value = 451;

  const buffer = await workbook.xlsx.writeBuffer();

  const restored = new ExcelJS.Workbook();
  await restored.xlsx.load(buffer);

  const result = restored.getWorksheet('SATU DPBI QA');

  assert.equal(result?.getCell('A1').value, 'SATU DPBI');
  assert.equal(result?.getCell('B1').value, 451);
});
