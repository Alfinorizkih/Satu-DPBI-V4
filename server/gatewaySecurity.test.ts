import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildPublicApiEnvelope,
  computeApiKeyExpiryIso,
  extractBearerToken,
  generateHighEntropyApiKey,
  hashApiKey,
  isApiKeyExpired,
  maskClientIp,
  normalizeAllowedScopes,
  parseImageDimensionsFromBuffer,
  sanitizePublicRecord,
  SlidingWindowKeyRateLimiter,
  timingSafeHexEquals,
  validateFormalPortraitDimensions,
} from './gatewaySecurity';

function createMinimalPng(width: number, height: number): Buffer {
  const buf = Buffer.alloc(33);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(buf, 0);
  buf.writeUInt32BE(13, 8);
  buf.write('IHDR', 12, 'ascii');
  buf.writeUInt32BE(width, 16);
  buf.writeUInt32BE(height, 20);
  buf[24] = 8;
  buf[25] = 2;
  return buf;
}

function createMinimalJpeg(width: number, height: number): Buffer {
  // SOI + SOF0 + EOI
  return Buffer.from([
    0xff, 0xd8,
    0xff, 0xc0, 0x00, 0x11, 0x08,
    (height >> 8) & 0xff, height & 0xff,
    (width >> 8) & 0xff, width & 0xff,
    0x03, 0x01, 0x11, 0x00, 0x02, 0x11, 0x00, 0x03, 0x11, 0x00,
    0xff, 0xd9,
  ]);
}

test('API key generation uses CSPRNG, returns prefix + SHA-256 hash, and never collides', () => {
  const a = generateHighEntropyApiKey('production');
  const b = generateHighEntropyApiKey('development');
  assert.ok(a.plaintextKey.startsWith('dpbi_live_'));
  assert.ok(b.plaintextKey.startsWith('dpbi_dev_'));
  assert.notEqual(a.plaintextKey, b.plaintextKey);
  assert.notEqual(a.keyHash, b.keyHash);
  assert.equal(a.keyHash.length, 64);
  assert.equal(hashApiKey(a.plaintextKey), a.keyHash);
  assert.equal(timingSafeHexEquals(hashApiKey(a.plaintextKey), a.keyHash), true);
  assert.equal(timingSafeHexEquals(hashApiKey('dpbi_live_wrong'), a.keyHash), false);
});

test('Bearer token extraction & scope normalization obey strict least-privilege defaults', () => {
  assert.equal(extractBearerToken('Bearer dpbi_live_12345678_abcdefghijklmnopqrstuvwxyz'), 'dpbi_live_12345678_abcdefghijklmnopqrstuvwxyz');
  assert.equal(extractBearerToken('Basic abcdefg'), null);
  assert.equal(extractBearerToken('Bearer short'), null);

  const scopes = normalizeAllowedScopes(['public:directory:read', 'admin:all:write', 'public:coordinators:read', 'public:directory:read']);
  assert.deepEqual(scopes, ['public:directory:read', 'public:coordinators:read']);
});

test('Key expiry & sliding-window rate limiter behave accurately', () => {
  const future = computeApiKeyExpiryIso(30);
  assert.ok(future);
  assert.equal(isApiKeyExpired(future), false);
  assert.equal(isApiKeyExpired(new Date(Date.now() - 10_000).toISOString()), true);
  assert.equal(isApiKeyExpired(null), false);

  const limiter = new SlidingWindowKeyRateLimiter();
  const base = 1_700_000_000_000;
  const r1 = limiter.checkAndRecord('k1', 2, 60_000, base);
  const r2 = limiter.checkAndRecord('k1', 2, 60_000, base + 100);
  const r3 = limiter.checkAndRecord('k1', 2, 60_000, base + 200);
  assert.equal(r1.allowed, true);
  assert.equal(r1.remaining, 1);
  assert.equal(r2.allowed, true);
  assert.equal(r2.remaining, 0);
  assert.equal(r3.allowed, false);
  assert.equal(r3.remaining, 0);
  assert.ok(r3.retryAfterSec >= 1);

  const afterWindow = limiter.checkAndRecord('k1', 2, 60_000, base + 61_000);
  assert.equal(afterWindow.allowed, true);
});

test('Image dimension parser & portrait validator reject corrupt or undersized files while accepting valid 3:4 portraits', () => {
  const validPng = createMinimalPng(600, 800);
  const parsedPng = parseImageDimensionsFromBuffer(validPng);
  assert.equal(parsedPng.valid, true);
  assert.equal(parsedPng.mimeType, 'image/png');
  assert.equal(parsedPng.width, 600);
  assert.equal(parsedPng.height, 800);
  assert.equal(validateFormalPortraitDimensions(parsedPng).ok, true);

  const validJpg = createMinimalJpeg(450, 600);
  const parsedJpg = parseImageDimensionsFromBuffer(validJpg);
  assert.equal(parsedJpg.valid, true);
  assert.equal(parsedJpg.mimeType, 'image/jpeg');
  assert.equal(validateFormalPortraitDimensions(parsedJpg).ok, true);

  const tinyPng = createMinimalPng(120, 160);
  const tinyCheck = validateFormalPortraitDimensions(parseImageDimensionsFromBuffer(tinyPng));
  assert.equal(tinyCheck.ok, false);
  assert.match(tinyCheck.error || '', /terlalu kecil/i);

  const landscapeJpg = createMinimalJpeg(1200, 400);
  const ratioCheck = validateFormalPortraitDimensions(parseImageDimensionsFromBuffer(landscapeJpg));
  assert.equal(ratioCheck.ok, false);

  const junk = parseImageDimensionsFromBuffer(Buffer.from('not-an-image-payload'));
  assert.equal(junk.valid, false);
});

test('PII sanitizer strips sensitive keys and IP masking hides host octets', () => {
  const sanitized = sanitizePublicRecord({
    fullName: 'Siti Nurhaliza Putri',
    positionTitle: 'Koordinator Wilayah',
    provinceName: 'Jawa Barat',
    nik: '3273010101010001',
    full_address: 'Jl. Merdeka No 10',
    birth_date: '2007-05-12',
    phone: '081234567890',
    email: 'private@example.com',
    password_hash: 'salt:hash',
    key_hash: 'deadbeef',
  }) as Record<string, unknown>;

  assert.equal(sanitized.fullName, 'Siti Nurhaliza Putri');
  assert.equal('nik' in sanitized, false);
  assert.equal('full_address' in sanitized, false);
  assert.equal('birth_date' in sanitized, false);
  assert.equal('phone' in sanitized, false);
  assert.equal('email' in sanitized, false);
  assert.equal('password_hash' in sanitized, false);
  assert.equal('key_hash' in sanitized, false);

  assert.equal(maskClientIp('192.168.12.44'), '192.168.12.0');
  const env = buildPublicApiEnvelope({ ok: true }, 'req-123');
  assert.equal(env.success, true);
  assert.equal(env.meta.version, 'v1');
  assert.equal(env.meta.request_id, 'req-123');
});
