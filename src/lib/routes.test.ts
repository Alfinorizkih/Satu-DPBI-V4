import test from 'node:test';
import assert from 'node:assert/strict';
import { isPublicWebsitePath, matchPrivateRoute, normalizePathname, resolveBaseNavPath } from './routes';

test('normalizePathname cleans query/hash and trailing slash cleanly', () => {
  assert.equal(normalizePathname('/berita/kabar-satu/?utm=1#top'), '/berita/kabar-satu');
  assert.equal(normalizePathname('/formulir/lampung/pendataan-2026/'), '/formulir/lampung/pendataan-2026');
  assert.equal(normalizePathname('/'), '/');
});

test('isPublicWebsitePath recognizes all v4.8.0 public community, nested form, and legal routes', () => {
  assert.equal(isPublicWebsitePath('/berita'), true);
  assert.equal(isPublicWebsitePath('/berita/pelantikan-duta-2026'), true);
  assert.equal(isPublicWebsitePath('/artikel'), true);
  assert.equal(isPublicWebsitePath('/artikel/budaya-literasi-daerah'), true);
  assert.equal(isPublicWebsitePath('/penulis/redaksi-dpbi'), true);
  assert.equal(isPublicWebsitePath('/galeri'), true);
  assert.equal(isPublicWebsitePath('/formulir'), true);
  assert.equal(isPublicWebsitePath('/formulir/lampung/duta-pelajar-2026/registrasi'), true);
  assert.equal(isPublicWebsitePath('/mitra'), true);
  assert.equal(isPublicWebsitePath('/portofolio'), false);
  assert.equal(isPublicWebsitePath('/portofolio/prt-001'), false);
  assert.equal(isPublicWebsitePath('/pengumuman/pendaftaran-nasional'), true);
  assert.equal(isPublicWebsitePath('/pengumuman/detail/ann-01'), false);
  assert.equal(isPublicWebsitePath('/pengumuman/ann-01/ubah'), false);
  assert.equal(isPublicWebsitePath('/login'), true);
  assert.equal(isPublicWebsitePath('/masuk'), true);
  assert.equal(normalizePathname('/masuk/'), '/masuk');
  assert.equal(isPublicWebsitePath('/direktori'), true);
  assert.equal(isPublicWebsitePath('/direktori/lampung'), true);
  assert.equal(isPublicWebsitePath('/studio-konten'), false);
});

test('matchPrivateRoute resolves studio-konten, cms settings, approvals, and rejects path traversal', () => {
  assert.deepEqual(matchPrivateRoute('/studio-konten'), {
    kind: 'content_studio',
    title: 'Studio Konten & Publikasi',
  });
  assert.equal(matchPrivateRoute('/pengaturan/cms')?.kind, 'settings');
  assert.equal((matchPrivateRoute('/pengaturan/cms') as { initialTab?: string } | null)?.initialTab, 'cms');
  assert.equal(matchPrivateRoute('/pengaturan/integrasi')?.kind, 'api_integrations');
  assert.equal(matchPrivateRoute('/pengurus-wilayah')?.kind, 'regional_board');
  assert.equal(matchPrivateRoute('/cms')?.kind, 'settings');
  assert.equal(matchPrivateRoute('/persetujuan')?.kind, 'approval_center');
  assert.equal(matchPrivateRoute('/pengumuman/detail/ann-1')?.kind, 'announcements');
  assert.equal(matchPrivateRoute('/pengumuman/ann-1/ubah')?.kind, 'announcements');
  assert.equal(matchPrivateRoute('/proposal/..%2Fsecret'), null);
});

test('resolveBaseNavPath maps sub-routes to stable sidebar keys', () => {
  assert.equal(resolveBaseNavPath('/studio-konten'), '/studio-konten');
  assert.equal(resolveBaseNavPath('/pengaturan/cms'), '/pengaturan/cms');
  assert.equal(resolveBaseNavPath('/pengaturan/integrasi'), '/pengaturan/integrasi');
  assert.equal(resolveBaseNavPath('/pengurus-wilayah'), '/pengurus-wilayah');
  assert.equal(resolveBaseNavPath('/cms'), '/pengaturan/cms');
  assert.equal(resolveBaseNavPath('/pengumuman/ann-1/ubah'), '/pengumuman');
  assert.equal(resolveBaseNavPath('/pusat-bantuan'), '/bantuan');
  assert.equal(resolveBaseNavPath('/hak-cipta'), '/ketentuan');
});
