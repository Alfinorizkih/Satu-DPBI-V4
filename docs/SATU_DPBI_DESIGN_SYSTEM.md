# SATU DPBI — Sistem Desain Resmi (v4.5.0)

**Prinsip:** *Existing Identity, Refined Experience (Improve, Don't Replace).*

---

## 1. Identitas Warna & Design Tokens
- **Primer Institusi (Deep Navy / Slate Navy):** `#0F172A` (`bg-slate-900` / `#0C4A6E` pada aksen header resmi), latar gelap `#090D16` / `#020617`.
- **Aksen Aksi Utama (DPBI Sky Blue):** `#0284C7` (hover `#0369A1`), ring fokus jelas untuk aksesibilitas keyboard.
- **Aksen Kehormatan / Emas (DPBI Gold):** `#D97706` / `#F59E0B` untuk penanda prestasi, angkatan, dan aksen seremonial terukur.
- **Permukaan Netral:** Latar aplikasi terang `#F8FAFC` dengan teks `#0F172A` / `#334155`.
- **Status Semantik:**
  - `sukses / terverifikasi / aktif`: Emerald (`emerald-600/700`, latar lembut `emerald-50`).
  - `menunggu / perlu_revisi`: Amber (`amber-600/700`, latar lembut `amber-50`).
  - `gagal / ditolak / dicabut`: Rose (`rose-600/700`, latar lembut `rose-50`).
  - `informasi / ditangani`: Sky (`sky-600/700`).

---

## 2. Tipografi & Hierarki Visual
- **Heading / Display:** Font kelas `.font-display` dengan bobot `font-bold`, tracking rapi (`tracking-tight`).
- **Body UI:** Skala `text-sm` (14px) untuk konten utama, `text-xs` (12px) untuk kontrol rapat & tabel, `text-[11px]` untuk metadata sekunder.
- **Monospace & Angka:** `.font-mono.tabular-nums` wajib untuk nomor anggota (`DPBI-YYYY-XXXX`), nomor tiket (`TIKET-...`), nomor surat/sertifikat, kode referensi error (`ERR-...`), persentase, dan timestamp agar kolom selalu sejajar.

---

## 3. Floating Card & Glassmorphism Terukur
- **Kelas standar:** `.glass-surface` / `GlassCard` (`rounded-xl`, border tipis semi-transparan `border-slate-200/80 dark:border-slate-800`, shadow lembut, blur terukur tanpa mengganggu keterbacaan teks).
- **Disiplin tata letak:** Tidak membungkus setiap elemen kecil dalam card terpisah; gunakan card untuk kelompok informasi bermakna (statistik KPI, formulir utama, panel ringkasan, kartu tiket, widget status sistem).

---

## 4. Sistem Modal, Dialog, Drawer & Formulir Panjang
1. **Modal & Dialog (`src/components/ui/Overlay.tsx`):**
   - Selalu dilengkapi backdrop gelap + blur halus (`bg-slate-950/50 backdrop-blur-sm`), `role="dialog"`, `aria-modal="true"`, `aria-label`.
   - Focus trap (`Tab` / `Shift+Tab`), pemulihan fokus ke tombol pemicu saat tutup, penguncian scroll latar belakang (`document.body.style.overflow = 'hidden'`), dukungan tombol `Escape`, serta konfirmasi `hasUnsavedChanges` agar pengguna tidak kehilangan isian formulir tanpa sengaja.
2. **Overlay Bantu (`CommandPalette`, `ContextualHelpDrawer`, `RoleTourModal`, `A4PrintModal`):**
   - Menyelaraskan dukungan penutupan via `Escape`, klik luar backdrop aman, dan scroll lock.
3. **Pemisahan Halaman Penuh vs Modal:**
   - Proses multi-tahap kompleks (registrasi personel 3 tahap + dokumen + opsi akun, bulk import CSV, pengajuan proposal/LKL, profil lengkap, pengaturan sistem) menggunakan **halaman penuh** dengan breadcrumb & ringkasan samping.
   - Modal dibatasi untuk tindakan cepat, konfirmasi destruktif, pratinjau dokumen/cetak, atau percakapan/triage tiket.

---

## 5. Ilustrasi, Fotografi & Responsivitas Mobile
- **Aset Visual:** Menggunakan ilustrasi terkurasi pada empty state (`EmptyState`), halaman error (`ErrorView` 400–503), dan hero beranda tanpa ikon dekoratif generik berlebihan.
- **Rasio & Crop Gambar:** Banner publik mendukung konfigurasi `objectFit` (`cover`/`contain`) dan `objectPosition` (`top`/`center`/`bottom`) agar wajah atau elemen penting tidak terpotong di desktop maupun mobile.
- **Responsivitas (`< md` / `390px`):**
  - Tabel data kompleks otomatis beralih menjadi kartu mobile (`md:hidden`) atau container `overflow-x-auto`.
  - Navigasi bawah seluler (`AppShell.tsx`) tersembunyi otomatis saat input keyboard aktif atau drawer navigasi terbuka, dengan area sentuh minimum `>= 40px`.
  - Menghormati preferensi aksesibilitas `MotionConfig reducedMotion="user"`.
