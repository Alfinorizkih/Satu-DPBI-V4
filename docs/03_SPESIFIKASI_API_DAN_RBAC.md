# BAGIAN XX — 03. SPESIFIKASI API GATEWAY, SCOPES RBAC, & LIFECYCLE GATE

Spesifikasi OpenAPI 3.1 langsung tersedia secara dinamis pada endpoint: **`GET /api/v1/docs`**

---

## 1. Jenis API Key & Aturan Pemisahan Ketat (`server/gatewaySecurity.ts`)

| Jenis Key | Prefix Format | Penggunaan Sah | Pembatasan Sistem |
|---|---|---|---|
| `server_secret` | `dpbi_live_<prefix>.<secret>` | Komunikasi backend-to-backend tepercaya | Dapat memakai scope baca/tulis sesuai otorisasi; wajib via header `Authorization: Bearer ...` (key di query URL ditolak `401`) |
| `public_client` | `dpbi_pub_<prefix>.<secret>` | Klien publik / SPA read-only | Ditolak (`HTTP 403`) bila mengakses operasi tulis, `email:send`, `database:write`, `storage:write`, `selection:write`, atau `satu:*:write` |
| `webhook_secret` | `whsec_<...>` | Penandatanganan & verifikasi HMAC-SHA256 webhook | Ditolak (`HTTP 403`) jika dikirim sebagai header `Authorization: Bearer` |

Seluruh API Key hanya disimpan dalam bentuk **SHA-256 hash** di database; nilai mentah hanya ditampilkan satu kali saat pembuatan atau rotasi (`secretOnce`).

---

## 2. Siklus Hidup Aplikasi 7 Tahap (Lifecycle Registry Gate)

```
draft ──▶ menunggu_persetujuan ──▶ disetujui ──▶ aktif ──▶ suspended ──▶ revoked
                                      │             ▲
                                      └──▶ sandbox ─┘
```
- Aplikasi berstatus `draft`, `menunggu_persetujuan`, `suspended`, atau `revoked` **otomatis diblokir (`HTTP 403`)** di seluruh route produksi `/api/v1/platform/*`.
- Hanya aplikasi berstatus `aktif` (atau `sandbox` terbatas sesuai aturan sandbox) yang lolos gerbang gateway.

---

## 3. Daftar 33 Platform Scopes + Public/Tenant Scopes (`server/gatewaySecurity.ts`)

- **DBaaS (`5`)**: `database:read`, `database:write`, `database:schema`, `database:import`, `database:export`
- **Storage (`3`)**: `storage:read`, `storage:write`, `storage:signed_url`
- **Email (`2`)**: `email:send`, `email:read`
- **Webhooks (`2`)**: `webhook:read`, `webhook:manage`
- **Integrasi & Seleksi (`8`)**: `members:read`, `members:write`, `applications:read`, `applications:write`, `import:write`, `export:read`, `selection:read`, `selection:write`
- **Backup (`2`)**: `backup:read`, `backup:trigger`
- **Data Tervalidasi SATU DPBI (`11`)**:
  `satu:organization:read`, `satu:personnel:read`, `satu:personnel:write`, `satu:announcements:read`, `satu:announcements:write`, `satu:documents:read`, `satu:calendar:read`, `satu:approvals:read`, `satu:correspondence:read`, `satu:activities:read`, `satu:audit:read`
- Tambahan: **10 Public Scopes** (`public:*:read`), **4 Bidirectional Scopes**, dan **4 Tenant Legacy Scopes**.

---

## 4. Katalog Lengkap Endpoint Aktif Gateway & Admin Pusat (`/api/...`)

### A. Endpoint Publik (Tanpa PII — Rate-Limited)
- `GET /api/v1/docs` — Spesifikasi OpenAPI 3.1 langsung
- `GET /api/v1/public/selection-status` — Status periode, tahapan, dan jadwal seleksi aktif dalam zona waktu `Asia/Jakarta`
- `GET /api/v1/public/organization`, `/regions`, `/directory`, `/partners`, `/programs`, `/news`, `/documents`
- `GET /api/v1/public/email/unsubscribe` — Tautan berhenti berlangganan email ke `email_suppression_list`

### B. Endpoint Gateway Eksternal (`/api/v1/platform/*` — Wajib Bearer + Scope + IP Allowlist + RPM Limit)
- **Aplikasi**: `GET /api/v1/platform/app/me`, `PATCH /api/v1/platform/app/me`
- **DBaaS**: `GET /api/v1/platform/database/schema`, `GET/POST /api/v1/platform/data/:resource`, `PATCH/DELETE /api/v1/platform/data/:resource/:id`, `POST /api/v1/platform/data/:resource/batch` (transaksi atomik `BEGIN IMMEDIATE`/`COMMIT`/`ROLLBACK`)
- **Storage**: `GET/POST /api/v1/platform/storage/buckets`, `GET /api/v1/platform/storage/:bucket/objects`, `POST /api/v1/platform/storage/:bucket/upload`, `GET/DELETE /api/v1/platform/storage/objects/:objectId`, `POST /api/v1/platform/storage/objects/:objectId/signed-url`, `GET /api/v1/platform/storage/signed/:token`, `GET /api/v1/platform/storage/public/:tenantSlug/:bucketSlug/*`
- **Email & Import/Export**: `POST /api/v1/platform/email/send`, `POST /api/v1/platform/email/bulk`, `GET /api/v1/platform/email/logs`, `/templates`, `POST /api/v1/platform/import/stage`, `POST /api/v1/platform/import/:id/commit`, `POST /api/v1/platform/export`, `GET /api/v1/platform/export/download/:token`
- **Webhooks**: `GET /api/v1/platform/webhooks`, `POST /api/v1/platform/webhooks/inbound/:tenantSlug` (verifikasi HMAC + anti-replay timestamp + idempotency `delivery_id`)
- **Seleksi Nasional**: `GET /api/v1/platform/selection/batches`, `GET/POST /api/v1/platform/selection/participants`, `POST /api/v1/platform/selection/stages/:stageKey/results`, `GET/POST /api/v1/platform/selection/announcements`
- **Backup**: `GET /api/v1/platform/backups/status`, `POST /api/v1/platform/backups/trigger`
- **Integrasi Tervalidasi SATU DPBI (12+ endpoints)**:
  - `GET/POST /api/v1/platform/satu/personalia` (`POST` masuk antrean persetujuan `account_requests`, **tidak** menulis langsung ke `personnel`)
  - `GET /api/v1/platform/satu/pengguna`, `angkatan`, `alumni`, `wilayah`, `persetujuan`, `pengumuman` (`GET`/`POST`), `persuratan`, `dokumen`, `kalender`, `aktivitas`, `audit-log`

### C. Endpoint Panel Super Admin (`/api/admin/api/*` — Wajib Sesi Login Super Admin)
Meliputi seluruh manajemen untuk 20 halaman UI di bawah `/admin/api/...`: Overview, Applications Registry & Transitions, Keys (Create/Rotate/Revoke), DBaaS Tables & Rows, Storage Buckets/Upload/Signed URL/Restore/Purge, Email Templates & Suppression List, Import Stage/Commit/Rollback, Export Create, Webhook Logs & Replay, Background Queues Tick/Retry/Cancel, Selection Batches/Schedules/Evaluate/Approve/Sync, Monitoring, WAL Backup/Verify/Restore, Incidents, Alerts Rules/Evaluate/Acknowledge, Scopes & Audit Logs.
