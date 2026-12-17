import test from 'node:test';
import assert from 'node:assert/strict';
import { isPublicWebsitePath, matchPrivateRoute, resolveBaseNavPath } from './routes';
import { calculateAlumniWindow, csvSafeCell } from './rbac';
import { enqueueLklOfflineDraft, loadLklSyncQueue, removeLklQueueItem } from './pwa';

test('v4.7 route matcher handles analytics, doc center, creation paths, and public channels', () => {
  const analytics = matchPrivateRoute('/analitik');
  assert.equal(analytics?.kind, 'analytics');
  assert.equal(analytics?.module, 'dashboard');

  const taskCreate = matchPrivateRoute('/tugas/baru');
  assert.equal(taskCreate?.kind, 'tasks');
  assert.equal(taskCreate?.kind === 'tasks' ? taskCreate.mode : undefined, 'create');

  const docCenter = matchPrivateRoute('/pusat-dokumen');
  assert.equal(docCenter?.kind, 'official_doc_center');

  const rbacSettings = matchPrivateRoute('/pengaturan/hak-akses');
  assert.equal(rbacSettings?.kind, 'settings');
  assert.equal(rbacSettings?.kind === 'settings' ? rbacSettings.initialTab : undefined, 'hak_akses');

  assert.equal(resolveBaseNavPath('/analytics'), '/analitik');

  for (const pub of ['/berita', '/berita/festival-nusantara', '/artikel', '/artikel/esai-pelajar', '/galeri', '/formulir', '/formulir/daftar', '/mitra']) {
    assert.equal(isPublicWebsitePath(pub), true, `Expected ${pub} to be recognized as public path`);
  }
  assert.equal(isPublicWebsitePath('/portofolio'), false);
  assert.equal(isPublicWebsitePath('/analitik'), false);
});

test('csvSafeCell neutralizes spreadsheet formula injection safely', () => {
  assert.equal(csvSafeCell('=CMD|"/C calc"!A0'), `"'=CMD|""/C calc""!A0"`);
  assert.equal(csvSafeCell('+12345'), `"'+12345"`);
  assert.equal(csvSafeCell('-100'), `"'-100"`);
  assert.equal(csvSafeCell('@SUM(A1:A2)'), `"'@SUM(A1:A2)"`);
  assert.equal(csvSafeCell('Pelajar Berbudaya'), `"Pelajar Berbudaya"`);
});

test('calculateAlumniWindow computes active 30-day retention and expiry properly', () => {
  // Term ended 20 days ago -> 10 days remaining inside 30-day post-term window
  const termEnded20dAgo = new Date(Date.now() - 20 * 86400_000).toISOString();
  const active = calculateAlumniWindow(termEnded20dAgo);
  assert.equal(active.expired, false);
  assert.equal(active.inWindow, true);
  assert.ok(active.daysRemaining >= 9 && active.daysRemaining <= 11);

  // Term ended 35 days ago -> 30-day window expired
  const termEnded35dAgo = new Date(Date.now() - 35 * 86400_000).toISOString();
  const expired = calculateAlumniWindow(termEnded35dAgo);
  assert.equal(expired.expired, true);
  assert.equal(expired.daysRemaining, 0);
});

test('Offline LKL local queue round-trips and removes entries deterministically', () => {
  const store = new Map<string, string>();
  (globalThis as unknown as { window: unknown }).window = {
    localStorage: {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => store.set(k, v),
      removeItem: (k: string) => store.delete(k),
    },
  };

  const userId = 'usr-test-offline';
  enqueueLklOfflineDraft(userId, {
    offlineClientId: 'off-unit-1',
    title: 'Pentas Seni Daerah',
    provinceCode: '32',
    eventDate: '2026-12-12',
    locationText: 'Bandung',
    participantCount: 30,
    summary: 'Ringkasan pelaksanaan kegiatan Pentas Seni Daerah.',
    impactNotes: 'Pelajar mengenal seni lokal.',
    checklist: [],
    submitToReview: true,
  });

  const loaded = loadLklSyncQueue(userId);
  assert.equal(loaded.length, 1);
  assert.equal(loaded[0].syncState, 'menunggu_sinkronisasi');

  const afterRemove = removeLklQueueItem(userId, 'off-unit-1');
  assert.equal(afterRemove.length, 0);
});
