## [4.5.1] — Security Dependency Patch & Compatibility Hardening

**Tanggal:** 10 Desember 2026  
**Upgrade:** `4.5.0` → `4.5.1`  
**Jenis:** Patch Release

### Security
- Memperbarui `unzipper` menjadi `0.12.5` melalui dependency override ExcelJS.
- Memperbarui `uuid` menjadi `11.1.1` melalui dependency override ExcelJS.
- Memperbarui `glob` menjadi `14.0.6` untuk memperbaiki temuan keamanan pada dependency archiver-utils.
- Mempertahankan ExcelJS `4.4.0` untuk menjaga kompatibilitas fitur spreadsheet.

### Compatibility & Quality Assurance
- Memvalidasi kompatibilitas `glob.sync()` dengan `archiver-utils`.
- Menambahkan automated regression test untuk `glob`, `archiver-utils`, dan ExcelJS XLSX.
- Menguji operasi pembuatan dan pembacaan XLSX.
- Mempertahankan seluruh pengujian aplikasi yang telah tersedia.

### Security Audit
- Hasil audit dependency setelah override: 0 vulnerabilities.
- Tidak menggunakan `npm audit fix --force`.
- Tidak melakukan downgrade ExcelJS.
- Tidak melakukan migration database.

### Release Requirements
- TypeScript lint: PASS.
- Automated tests: wajib seluruhnya PASS.
- Production build: wajib PASS.
- Production dependency audit: wajib 0 vulnerabilities.
- Staging verification: wajib selesai sebelum deployment produksi.
