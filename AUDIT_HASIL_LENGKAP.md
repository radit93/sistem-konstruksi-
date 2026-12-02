# Hasil Audit Menyeluruh PCM Piping Dashboard

**Dokumen:** konsolidasi final — daftar lengkap 36 temuan, bukti, dampak, dan rekomendasi perbaikan.

**Tanggal audit:** 2 Desember 2026
**Lingkungan saat audit:** Laravel 12 + MariaDB (port 3307) + React/esbuild, branch `neil`, commit `ceab6a5` (merge `origin/stya` @ `fb6a3a4`)
**Metode:** satu dataset uji (`AUD-9001`) ditelusuri end-to-end lewat API dan UI (Playwright), diverifikasi langsung ke database, ditambah probe otorisasi, integritas, dan keamanan.
**Status kode saat audit:** tidak ada perubahan logika produksi; yang dilakukan hanya merge `origin/stya`, rebuild bundle, dan penyelesaian konflik. Status terkini ada pada blok update di bawah. Database uji berisi data audit; backup tersedia di `/tmp/opencode/pcm_audit_backup.sql`.

> **Update 2 Des 2026 — integrasi `stya` + `radit` + Track C ke `main`**
> `main` dan `neil` sekarang di `db6d410`, hasil merge `origin/radit` @ `a5de231` dan `origin/stya` @ `28c3cd1` di atas Track C `ade2d55`. Test suite: **58 passed, 688 assertions**; `vendor/bin/pint --dirty` bersih; `npm run build` OK (bundle 1.1 MB); migrasi `2026_11_17_*` dan `2026_11_18_*` diterapkan, rollback tiga migrasi Track C lalu re-apply tetap berhasil pada salinan DB.
>
> **Status:** 21 dari 36 temuan `FIXED` — 6/6 P0, 13/13 P1, 2/17 P2. Sisa 12 `OPEN`, 2 `PARTIAL`, 1 `ENV`.
> - Track C: K-06, T-01, T-02, T-03, T-04, T-06, T-08, T-10, T-12.
> - `origin/stya`: K-01, K-02, K-03, S-13, S-15, plus modul HSE (permit, hazard, TBM, manhours) dan `joint_test_package`.
> - `origin/radit`: K-04, K-05, T-05, T-07, T-09, T-11, T-13 (stok, issuing, adjustment, receiving).
>
> **Catatan deploy:** permission baru `hse.approve`, `hse.hazard.report`, dan `hse.hazard.respond` berasal dari `AccessCatalog`. Database lama perlu menjalankan `php artisan db:seed --class=RolePermissionSeeder` sekali; database baru mendapatkannya otomatis dari migrasi akses.

> **Update 2 Des 2026 — re-audit setelah merge `origin/stya` (historis, sebelum perbaikan)**
> Branch `neil` sekarang di `ceab6a5` (merge `origin/stya` @ `fb6a3a4`). Test suite: **33 passed, 368 assertions**. Dataset re-audit: project `AUD-9002-112518` (id 7), drawing 483, joint 223/224.
>
> **Hasil:** seluruh temuan P0 dan P1 masih reproducible. Perbaikan parsial dari `stya`:
> - Nomor test package tidak lagi default `TP-2428-MPP-01`; kini `TP-{job_no}-PKG-{n}`. Tetapi fallback `jobCode='2428'` masih muncul saat project aktif tidak ada di prop `projects` — UI menampilkan `TP-2428-PKG-05`, heading masih `(Job 2428)`, readiness masih `joints?.length || 28`, dan `pkg_no` masih bisa duplikat (`201`).
> - Nomor laporan QA/QC: server sekarang meng-generate nomor traceable **hanya** jika `report_no` kosong atau berawalan `QC-SEQ`/`QC-VR`/`AUTO`. UI masih mengirim `QC-2428-...`, sehingga nomor hardcode tetap tersimpan apa adanya (inspeksi id 147: `QC-2428-AUDIT-UI-J02-PT-01`).
> - HSE punya template deskripsi/tindakan; `project_id` masih diabaikan.
> - Menu "Kontrak & BOQ" dihapus, diganti "Grafik"; halaman Laporan baru (`ProjectReportSection`).
> - Route milestone duplikat dirapikan.
>
> **Tetap terbuka:** K-01–K-06 dan T-01–T-13. Bukti re-audit: `PLANNED → FITUP_OK` masih `422`; QA masih bisa `PLANNED → VISUAL_OK → NDT_OK`; duplicate drawing `201`; joint drawing tidak ada `201`; joint project tidak ada → `500` SQLSTATE (bukan validasi); qty receiving negatif `201`; upload HTML/PHP `201` (HTML disajikan `text/html`, PHP `text/x-php`); cancel issuing tetap meninggalkan stok berlebih; over-BOM `201`; adjustment self-approve `200`; HSE filter project diabaikan (respons bahkan tidak punya `project_id`); role testpackage tetap `0` joint dan `TESTED` `403`; overview `stock_alerts=[]`; login 8× `401` tanpa throttle. Detail: `/tmp/opencode/stya_probe_results.json`.

---

## 1. Ringkasan Eksekutif

Alur utama **berhasil dilalui end-to-end** untuk satu dataset: project → drawing/BOM → joint → receiving → inspeksi material → stok → issuing → fabrikasi → QA/QC → test package → HSE → schedule → laporan → overview. Namun keberhasilan itu hanya tercapai dengan **beberapa langkah yang menyimpang dari UI** dan **celah kontrol yang serius**:

- **3 temuan kritis keamanan**: upload file berbahaya (stored XSS + file PHP) ke storage publik, `APP_DEBUG=true` yang membocorkan SQL/stack trace, dan tidak ada rate limit login.
- **3 temuan kritis integritas data**: pembatalan issuing tidak membalik retur (stok 100 menjadi 108), pembuatan stok manual melewati QC, dan duplikasi nomor drawing yang menyebabkan joint project lain masuk ke project yang salah.
- **Alur fabrikasi dan test package tidak konsisten**: UI menawarkan transisi status yang ditolak backend, role Test Package tidak bisa melihat joint maupun menandai `TESTED`, dan angka kesiapan hydrotest di-hardcode `0/28`.
- **Modul HSE dan Test Package tidak benar-benar terpisah per project**: tabelnya tidak punya `project_id`, sehingga filter project diabaikan.
- **Issuing tidak dibatasi BOM**: lot material 2" yang tidak terkait BOM 4" tetap bisa di-issue 20 meter terhadap BOM yang sudah terpenuhi 48/48.
- **Banyak bug UX yang membuat pengguna non-teknis salah input**: field "No. Paket / Surat Jalan" ternyata terikat ke field vendor, master vendor tidak pernah dimuat, qty negatif diterima, tanggal tampil mentah, dan pesan error berisi SQL.

Skor kesiapan produksi: **belum layak produksi**. Perbaikan P0 (keamanan + integritas stok) harus selesai sebelum dipakai di proyek nyata.

---

## 2. Daftar Lengkap Temuan

**Total: 36 temuan** — 6 kritis (P0), 13 tinggi (P1), 17 sedang/rendah (P2).

**Legenda status re-audit (terakhir diperbarui `db6d410`):**

| Status | Arti |
|---|---|
| `OPEN` | Masih reproducible persis seperti bukti awal |
| `PARTIAL` | Ada perbaikan sebagian, tetapi celah utama masih terbuka |
| `FIXED` | Diperbaiki di branch integrasi (`fix/track-c-audit`, `stya`, atau `radit`); ada test regresi dan/atau verifikasi runtime |
| `ENV` | Temuan konfigurasi lingkungan, bukan bug kode |

### 2.1 Kritis (P0)

| ID | Modul | Temuan | Bukti kunci | Status | Perbaikan |
|---|---|---|---|---|---|
| K-01 | Drawing / upload | File berbahaya & stored XSS | `audit_xss.html` → `201`; diakses `200 text/html`; `shell.php` → `201`; tidak ada validasi MIME/ekstensi | `FIXED` | Whitelist MIME, private disk, serve via controller `attachment`, `nosniff`, CSP |
| K-02 | Konfigurasi / error | `APP_DEBUG=true` membocorkan SQL, path, stack trace | Duplikat `report_no` → `500` berisi `SQLSTATE`, `file`, `line`, `trace` | `FIXED` | `APP_DEBUG=false`, tangkap `QueryException` → `422`, log internal |
| K-03 | Auth | Tidak ada rate limit login | 12 percobaan salah → semua `401`, tanpa `429`; 8 percobaan re-audit juga `401` | `FIXED` | `throttle:5,1` per email+IP, lockout, CAPTCHA, audit log |
| K-04 | Material / stok | Cancel issuing tidak membalik retur → stok berlebih | Stok `100 → 102/10/92`; cancel → `102/0/102`; retur pada issuing `CANCELLED` tetap `201` → `103` | `FIXED` | Tolak cancel jika ada retur atau balik semua retur; retur hanya untuk `ISSUED`; ledger signed |
| K-05 | Material / stok | Pembuatan stok manual melewati receiving & QC | `POST /material-storings` `stock_in=100` tanpa `receiving_id` → `201` | `FIXED` | Hapus create manual atau permission khusus + dokumen + audit; tandai `OPENING` |
| K-06 | Drawing / joint | Duplikasi `drawing_no` & joint lintas project | Drawing duplikat → `201`; joint `project_id=6` tersimpan `project_id=3`; re-audit: project invalid → `500` FK atau ditimpa diam-diam | `FIXED` | Unique `(project_id, drawing_no)`; lookup drawing per project; tolak joint tanpa drawing valid |

### 2.2 Tinggi (P1)

| ID | Modul | Temuan | Bukti kunci | Status | Perbaikan |
|---|---|---|---|---|---|
| T-01 | Fabrikasi | UI menawarkan transisi status yang ditolak backend | `PLANNED → FITUP_OK` → `422`; jalur valid `RECEIVED → ISSUED → FITUP_OK → WELDED` → `200` | `FIXED` | Server kirim `allowed_transitions`; dropdown hanya status valid; stepper |
| T-02 | Test Package | Role tidak bisa melihat joint & menandai `TESTED` | `GET /joints` → `[]`; `PUT status=TESTED` → `403`; UI `0/28` fallback | `FIXED` | Beri `joint.view` read-only; izinkan `testpackage.write` menandai `TESTED`; hapus fallback 28 |
| T-03 | QA/QC | Inspeksi bisa melompati fabrikasi | Joint `PLANNED` → `VISUAL_OK` → `NDT_OK` tanpa fit-up/weld | `FIXED` | Inspeksi hanya jika minimal `WELDED`; validasi transisi server-side |
| T-04 | BOM | Auto-BOM + generate BOM menduplikasi baris & qty | BOM 1356 `Pipe 4"` qty 1 dan 1357 `Pipe Seamless` qty 48, keduanya `item_no=1`; kebutuhan 49 | `FIXED` | Upsert `(drawing_id, component_type, material_standard_id)`; unique `(drawing_id, item_no)`; preview |
| T-05 | Material / adjustment | Adjustment tidak masuk `stock_in/out` dan hilang saat cancel | `50/0/50` → adjustment `-5` → balance `45`; cancel issuing → balance `50`; `requested_by=approved_by=3` | `FIXED` | Adjustment menulis ledger; balance dari ledger; larang self-approval |
| T-06 | HSE / Test Package | Tidak terpisah per project | `hse_logs`/`test_packages` tanpa `project_id`; `GET /hse?project_id=3` mengembalikan semua; respons tanpa `project_id` | `FIXED` | Migrasi `project_id` + backfill; scope query; validasi/response |
| T-07 | Material / receiving | Form receiving rusak: label surat jalan terikat ke vendor | Label "No. Paket / Surat Jalan" → `form.vendor`; `vendors` tidak pernah dimuat; `shipment_no` dikomentari; input vendor duplikat | `FIXED` | Pisahkan `shipment_no` dan `vendor`; master vendor; hapus duplikat |
| T-08 | QA/QC | Nomor laporan di-hardcode `QC-2428-...` | `QaqcTab.jsx` baris 238/830; re-audit: `report_no=QC-2428-...` diterima apa adanya (inspeksi 147) | `FIXED` | Generate dari `job_no`; counter server; UI tidak boleh mengirim nomor final |
| T-09 | Material / issuing | Fallback stok tidak department-scoped | Tanpa `material_storing_id`, user Material mendapat lot CONS → `422`; lot MAT sendiri ada | `FIXED` | Fallback `where('department_id', $user->department_id)`; tampilkan pilihan lot |
| T-10 | Validasi | Input lemah: qty negatif, duplikat, referensi | Receiving `qty=-5` → `201`; `pkg_no` duplikat → `201`; joint drawing tidak ada → `201`; project invalid → `500` FK | `FIXED` | FormRequest; `min:0.01`; `exists:`; unique index; `QueryException` → `422` |
| T-11 | Material / issuing | Issuing tidak dibatasi sisa BOM & lot tidak sesuai | BOM 48 sudah di-issue 48; issue 20 lagi dengan lot 2" → `201`; total 68 | `FIXED` | `qty <= bom.qty - sum(issued)`; cocokkan standard/size/unit; tampilkan sisa |
| T-12 | Otorisasi | Permission catalog tidak ditegakkan untuk baca | HSE/TP/Fabrication `GET /drawings`, `/inspections`, `/test-packages`, `/hse`, `/bill-of-materials` → `200` | `FIXED` | Terapkan matrix di `checkRead()` atau dokumentasikan read terbuka; test per role |
| T-13 | Material / retur | Retur & adjustment lintas departemen | User Material (dept 3) retur terhadap issuing lot CONS (dept 4) → `201`; `approveAdjustment` tanpa cek project/department | `FIXED` | Cek `stock->department_id`; scope listing; test otorisasi |

### 2.3 Sedang & Rendah (P2)

| ID | Temuan | Bukti | Status | Perbaikan |
|---|---|---|---|---|
| S-01 | Edit inspeksi `ACCEPTED` menimpa `stock_in` | Inspeksi 20 → edit `accepted_qty=5` → `stock_in=5` | `OPEN` | Larang edit setelah accepted; koreksi lewat adjustment |
| S-02 | Movement adjustment memakai `abs()` | `recordMovement(... abs($delta) ...)` | `OPEN` | Simpan signed qty + tipe |
| S-03 | `updateIssuing` bisa mengganti drawing/target spool via `bom_id` | BOM drawing lain di project sama tidak dicek | `OPEN` | Validasi `bom.drawing_id` = `issuing.drawing_id` |
| S-04 | Overview membaca `stock_moves` legacy | 21 `material_stock_movements`, 0 `stock_moves`; `stock_alerts=[]` | `OPEN` | Ganti sumber ke `material_stock_movements` |
| S-05 | `/overview?project_id=3` mengabaikan filter | `joints_total=40` (semua project); scope `project_id=null` | `OPEN` | Terapkan project scope; pisahkan global vs project |
| S-06 | Judul & footer hardcode "Job No. 2428" | `app.blade.php`, `app.jsx`; heading Test Package `(Job 2428)`; fallback `jobCode='2428'` | `PARTIAL` | Ganti dengan project aktif; hapus semua fallback 2428 |
| S-07 | Kebutuhan material: stok project-wide + status kontradiktif | Pipe: required 49, issued 48, received 100, stock 52; `SHORTAGE` vs `STOCK_READY` | `OPEN` | Pisahkan total vs alokasi spool; samakan definisi status |
| S-08 | Tanggal mentah di tabel receiving | `2026-12-02T00:00:00.000000Z` | `OPEN` | Format `id-ID` |
| S-09 | Tidak ada pagination | Index mengembalikan semua baris | `OPEN` | Paginate + filter server-side |
| S-10 | Pesan error teknis | "Transisi status ... tidak valid", SQLSTATE | `OPEN` | Pesan manusiawi + kode error |
| S-11 | Default status joint DB `FITUP_OK`, UI `PLANNED` | `describe joints` | `OPEN` | Samakan default |
| S-12 | `syncWeldingMapToJoint` menyalin status tanpa validasi; `seq` bisa null | Kode service | `OPEN` | Validasi status & seq |
| S-13 | Tidak ada security headers/CSP; versi PHP bocor | Tanpa CSP/HSTS/X-Frame-Options/X-Content-Type-Options; `X-Powered-By: PHP/8.5.4` | `FIXED` | Tambah header; matikan `expose_php` |
| S-14 | Token di `localStorage` | `api.js` | `OPEN` | httpOnly cookie atau CSP ketat |
| S-15 | File drawing publik tanpa auth | `/storage/drawings/...` | `FIXED` | Private disk + signed URL |
| S-16 | DB root tanpa password + `--skip-grant-tables` (lokal) | Setup audit | `ENV` | Jangan dipakai di produksi; user DB terbatas |
| S-17 | Dead code/duplikasi cabang di `store()` | `material-inspections`, `drawings` | `PARTIAL` | Bersihkan; route milestone duplikat sudah dirapikan saat merge |

### 2.4 Ringkasan status

| Kategori | Jumlah | Open | Partial | Fixed | Env |
|---|---:|---:|---:|---:|---:|
| Kritis (P0) | 6 | 0 | 0 | 6 | 0 |
| Tinggi (P1) | 13 | 0 | 0 | 13 | 0 |
| Sedang/Rendah (P2) | 17 | 12 | 2 | 2 | 1 |
| **Total** | **36** | **12** | **2** | **21** | **1** |

> Integrasi `db6d410` menggabungkan tiga jalur perbaikan: Track C (K-06, T-01–T-04, T-06, T-08, T-10, T-12), `origin/stya` (K-01–K-03, S-13, S-15, plus modul HSE/test package), dan `origin/radit` (K-04, K-05, T-05, T-07, T-09, T-11, T-13). Seluruh temuan P0 dan P1 kini tertutup; sisa pekerjaan ada di P2.
>
> Commit Track C: `eead8d7` (perbaikan + test regresi), `053582c` (rollback migrasi reversible), `ade2d55` (dokumen). Merge: `8afd204` (radit) dan `db6d410` (stya). Verifikasi akhir: 58 lulus / 688 assertion, `pint --dirty` bersih, `npm run build` OK, serta `migrate:rollback --step=3` lalu `migrate` berhasil pada salinan DB.

---

## 3. Cakupan dan Metode

### 3.1 Dataset uji
- Project: `AUD-9001` — "Audit End-to-End 2026" (id 3)
- Drawing: `AUD-9001-M-15-MPP-AB-SHT1` (id 464)
- Joint: 210 (SP-01 seq 1), 211 (SP-01 seq 2)
- BOM: id 1356–1361
- Test package: id 141, HSE log: id 141
- Scope: 278, daily progress: 138, milestone: 145

### 3.2 Alur yang diuji
1. Login 9 role demo (`pcm123`)
2. Buat project
3. Buat drawing + `fitup_specs`
4. Generate BOM
5. Buat joint
6. Material receiving
7. Request inspection
8. Inspeksi material (ACCEPTED)
9. Stok otomatis
10. Issuing terhadap BOM
11. Inspeksi QA/QC (VT, RT)
12. Test package
13. HSE log
14. Scope, daily progress, milestone
15. Overview + laporan material + kebutuhan material

### 3.3 Hasil per tahap

| Tahap | Hasil | Catatan |
|---|---|---|
| Login 9 role | ✅ 200 | Token Sanctum; logout mencabut token (401 setelah logout) |
| Project | ✅ 201 | — |
| Drawing | ⚠️ 201 | Duplikat `drawing_no` diterima |
| Generate BOM | ⚠️ 201 | Duplikat baris Pipe + `item_no` 1 dua kali |
| Joint | ⚠️ 201 | Joint dengan drawing tidak ada diterima |
| Receiving | ⚠️ 201 | Qty negatif diterima; form UI rusak |
| Request inspection | ✅ 200 | — |
| Inspeksi material | ✅ 201 | ACCEPTED membuat stok |
| Stok | ✅ 200 | Otomatis dari inspeksi |
| Issuing | ✅ 201 | Fallback stok tidak department-scoped |
| Fabrikasi | ⚠️ 200 | Jalur valid OK; UI menawarkan transisi invalid |
| QA/QC | ⚠️ 200 | Bisa inspeksi joint `PLANNED` → `NDT_OK` |
| Test package | ⚠️ 201 | Tanpa `project_id`; role tidak bisa `TESTED` |
| HSE | ⚠️ 201 | `project_id` dikirim tapi diabaikan |
| Schedule/report | ✅ 200 | — |
| Overview | ⚠️ 200 | `stock_alerts` kosong; filter project diabaikan |

**Kesimpulan:** alur bisa selesai, tetapi memerlukan 6 kompromi/workaround. Sistem belum "aman untuk salah input".

---

## 4. Temuan Kritis (P0)

### K-01 — Stored XSS & upload file berbahaya pada Drawing (Kritis)

**Bukti:**
- Upload `audit_xss.html` sebagai drawing → `201`, `scan_path = /storage/drawings/A2ZnZTZvzaPPZRqB7XLuUoHdYhw4toq8Jn1mtA2v.html`.
- `GET http://127.0.0.1:8001/storage/drawings/A2ZnZTZvzaPPZRqB7XLuUoHdYhw4toq8Jn1mtA2v.html` → `200 text/html;charset=UTF-8` dengan isi `<html><body><script>alert('xss')</script></body></html>`.
- Upload `shell.php` sebagai drawing → `201`, file tersimpan di public disk (`/storage/drawings/9oBoD4xQx0EAOfzZcJsp4Vtnr08gIovkCrF8BIxX`).
- Tidak ada validasi ekstensi/MIME/ukuran di `CrudController::store()` untuk resource `drawings`.

**Dampak:** siapa pun yang bisa membuat drawing dapat menanam JavaScript yang berjalan di origin aplikasi (mencuri token dari `localStorage`), atau mengunggah file berbahaya. Jika konfigurasi server berubah menjadi mengeksekusi PHP, ini menjadi RCE.

**Perbaikan:**
- Whitelist ekstensi/MIME: `pdf, dwg, dxf, jpg, jpeg, png, xlsx, docx` (sesuai kebutuhan).
- Simpan di disk privat (`storage/app/private`), bukan `public`.
- Sajikan lewat controller dengan `Content-Disposition: attachment` dan `X-Content-Type-Options: nosniff`.
- Jangan pernah memakai nama file dari klien; gunakan UUID + ekstensi tervalidasi.
- Tambahkan CSP yang melarang script inline.

---

### K-02 — `APP_DEBUG=true` membocorkan SQL, path, dan stack trace (Kritis)

**Bukti:**
- `POST /api/material-inspections` dengan `report_no` duplikat → `500` dengan body:
  - `message`: `SQLSTATE[23000]: Integrity constraint violation: 1062 Duplicate entry 'MIR-AUD-9001-001' ...`
  - `exception`, `file`, `line`, `trace` lengkap.
- `.env`: `APP_ENV=local`, `APP_DEBUG=true`.

**Dampak:** penyerang mendapat struktur tabel, nama kolom, path server, dan framework version. Ini mempercepat eksploitasi.

**Perbaikan:**
- Produksi: `APP_ENV=production`, `APP_DEBUG=false`.
- Tangkap `QueryException` dan kembalikan pesan ramah (`422`) tanpa detail internal.
- Gunakan `report()`/log internal dengan request-id.

---

### K-03 — Tidak ada rate limit login (Kritis)

**Bukti:**
- 12 percobaan login password salah berturut-turut → semuanya `401`, tidak ada `429`.
- Tidak ada middleware `throttle` pada route `/api/login`.

**Dampak:** brute force dan credential stuffing bebas dilakukan.

**Perbaikan:**
- `throttle:5,1` per email+IP, lockout sementara, CAPTCHA setelah N gagal.
- Catat percobaan gagal ke audit log.
- Terapkan juga throttle global API.

---

### K-04 — Pembatalan issuing tidak membalik retur → stok berlebih (Kritis)

**Bukti (stok id 319, `AUD-RET-001`):**
- Stok awal 100.
- Issuing 10 → `stock_in=100, stock_out=10, balance=90`.
- Retur GOOD 2 → `stock_in=102, out=10, balance=92`.
- Retur DAMAGED 3 → tidak menambah stok (`102/10/92`), tetapi **memakan kuota retur** (retur GOOD 6 ditolak: "Qty return melebihi qty issuing").
- Retur GOOD 5 → `stock_in=107, out=10, balance=97`.
- `DELETE /material-issuings/375` (cancel) → `stock_in=108, stock_out=0, balance=108`.
- Retur pada issuing yang sudah `CANCELLED` (id 376) tetap diterima `201`.

**Dampak:** stok fisik dan sistem tidak cocok; laporan material, kebutuhan material, dan keputusan pengadaan menjadi salah. Ini bisa menyebabkan over-order atau over-issue.

**Perbaikan:**
- `cancelIssuing` harus menolak jika sudah ada retur, atau membalik semua retur terkait secara eksplisit.
- Retur hanya boleh untuk issuing `ISSUED`.
- Retur DAMAGED harus masuk ke lokasi karantina/scrap, bukan diam-diam memakan kuota tanpa jejak stok.
- Tambahkan ledger mutasi bertanda tangan (signed qty) dan rekonsiliasi.

---

### K-05 — Pembuatan stok manual melewati receiving & QC (Kritis)

**Bukti:**
- `POST /api/material-storings` dengan `stock_in=100`, `status=AVAILABLE`, tanpa `receiving_id` → `201`.
- Stok id 319 (`AUD-RET-001`) dibuat langsung dengan 100 meter, tanpa receiving/inspeksi.
- `CrudController` mengizinkan create manual; `recordOpeningStock` mencatat movement `manual`, tetapi tidak ada gate receiving/QC.

**Dampak:** kontrol kualitas dan ketertelusuran (heat number, MTC, asal vendor) bisa dilewati sepenuhnya oleh user Material Control.

**Perbaikan:**
- Hapus create manual untuk stok operasional, atau batasi ke permission khusus `stock.opening` + wajib dokumen + audit.
- Stok tanpa `receiving_id` harus ditandai `OPENING` dan tidak bisa di-issue ke produksi tanpa approval.
- Tambahkan kolom `source` dan `approved_by`.

---

### K-06 — Duplikasi `drawing_no` & joint lintas project (Kritis)

**Bukti:**
- `POST /api/drawings` dengan `drawing_no` yang sama → `201` (duplikat diterima).
- Drawing `DUP-XPROJ-001` dibuat di project 3 dan project 6.
- `POST /api/joints` dengan `project_id=6` dan drawing tersebut → joint id 214 tersimpan dengan `project_id=3`.
- Penyebab: `Drawing::where('drawing_no')->value('project_id')` mengambil baris pertama tanpa memfilter project.
- Re-audit `ceab6a5`: `POST /api/joints` dengan `project_id=999999` + drawing valid → `201` dan `project_id` ditimpa menjadi project drawing; jika drawing juga tidak ada → `500` SQLSTATE foreign key. Tidak ada validasi project di level request.

**Dampak:** joint masuk ke project yang salah; progres, laporan, dan test package menjadi kacau. Ini sulit dideteksi pengguna karena UI tidak menampilkan peringatan.

**Perbaikan:**
- Unique index `(project_id, drawing_no)` minimal; idealnya `drawing_no` unik global jika konvensi nomor memang global.
- Validasi di `store/update` dengan pesan yang jelas.
- `normalizeJointPayload` harus memakai `project_id` dari request sebagai filter lookup drawing, bukan hanya `drawing_no`.
- Tolak joint jika drawing tidak ditemukan di project tersebut.

**Status: `FIXED`.**

- Migrasi `2026_12_02_000002` menambahkan unique `(project_id, drawing_no)` setelah dedupe data lama.
- `CrudController::prepareJointPayload()` mencari drawing di dalam project request; drawing tidak dikenal atau milik project lain → `422`, dan `project_id` joint selalu diwarisi dari drawing.
- Create/update drawing menolak duplikat dengan `422`.
- Verifikasi: `test_track_c_drawing_uniqueness_and_joint_reference`.

---

## 5. Temuan Tinggi (P1)

### T-01 — UI fabrikasi menawarkan transisi status yang ditolak backend

**Bukti:**
- Modal "Update Joint" menampilkan semua opsi: `PLANNED, RECEIVED, ISSUED, FITUP_OK, WELDED, REPAIR`.
- Pilih `PLANNED → FITUP_OK` → simpan → `422` "Transisi status PLANNED ke FITUP_OK tidak valid."
- Jalur valid (`RECEIVED → ISSUED → FITUP_OK → WELDED`) berhasil `200`.

**Dampak:** pengguna mengira bisa melompat tahap, lalu mendapat error teknis. Ini memicu retry dan kebingungan.

**Perbaikan:**
- Satu sumber kebenaran transisi (server), kirim `allowed_transitions` ke UI.
- Dropdown hanya menampilkan status berikutnya yang valid + alasan.
- Tampilkan stepper: `PLANNED → RECEIVED → ISSUED → FITUP_OK → WELDED → TESTED`.

**Status: `FIXED`.**

- `CrudController` menghitung `allowed_transitions` dan `status_stepper` di server untuk `index`, `show`, dan `update` joint.
- `FabricationTab` dan `FieldErectionTab` mengisi dropdown dari `jointStatusOptions()`; status saat ini selalu ikut agar select tidak tampil kosong.
- Verifikasi: `test_track_c_drawing_uniqueness_and_joint_reference` (role fabrication mendapat `['RECEIVED']`, stepper memuat `WELDED`).

---

### T-02 — Role Test Package tidak bisa melihat joint & tidak bisa menandai `TESTED`

**Bukti:**
- Permission role `testpackage`: `dashboard.view, testpackage.view, testpackage.write, milestone.view, milestone.write` — **tanpa** `joint.view` / `joint.write`.
- `GET /api/joints` untuk role ini → `200 []` (kosong karena department scoping CONS vs QAQC).
- `PUT /api/joints/210` status `TESTED` → `403` "butuh izin joint.write".
- UI Test Package menampilkan "Status Joint NDT Clearance: 0 / 28 Joints Lolos" — angka 28 adalah fallback hardcode (`totalJoints = joints?.length || 28`).

**Dampak:** halaman test package selalu terlihat "belum siap" dan role-nya tidak bisa menyelesaikan pekerjaannya. Ini mematikan alur hydrotest.

**Perbaikan:**
- Beri `joint.view` (read-only) untuk role testpackage, atau buat endpoint khusus `GET /test-packages/{id}/readiness` yang menghitung joint per project.
- Izinkan `testpackage.write` menandai `TESTED` lewat endpoint terbatas (bukan `joint.write` penuh).
- Hapus fallback 28; tampilkan angka nyata atau "Belum ada data".

**Status: `FIXED`.**

- `AccessCatalog` memberi role `testpackage` izin `joint.view` + `joint.cross`; migrasi `2026_12_02_000003` menyinkronkan role di database.
- `checkWrite()` mengizinkan `testpackage.write` mengubah joint hanya bila payload berisi `status=TESTED`; field lain pada request yang sama → `403`.
- `TestPackageTab` menghitung readiness dari joint non-bolted project aktif; fallback `28` dihapus.
- Verifikasi: `test_track_c_testpackage_role_and_project_scope`.

---

### T-03 — QA/QC bisa melompati fabrikasi (`PLANNED → NDT_OK`)

**Bukti:**
- Joint 210 dibuat `PLANNED`, lalu inspeksi VISUAL PASS → `VISUAL_OK`, RT PASS → `NDT_OK`, tanpa welder/fit-up/weld date.
- `POST /api/inspections` tidak memeriksa status joint.

**Dampak:** joint yang belum dilas bisa dinyatakan lulus NDT. Ini risiko kualitas dan keselamatan yang serius.

**Perbaikan:**
- Inspeksi hanya boleh jika joint minimal `WELDED`.
- Validasi transisi di server: `VISUAL_OK` hanya dari `WELDED`, `NDT_OK` hanya dari `VISUAL_OK`/`WELDED`.
- Tampilkan status fabrikasi di modal inspeksi dan blokir dengan pesan jelas.

**Status: `FIXED`.**

- Gate inspeksi: joint welded minimal `WELDED`, joint bolted minimal `FITUP_OK`.
- Transisi hasil inspeksi: `VISUAL_OK` hanya dari `WELDED`/`REPAIR`; `NDT_OK` hanya dari `VISUAL_OK`/`WELDED`/`REPAIR`; selain itu `422`.
- Verifikasi: `test_track_c_inspection_gate_and_server_numbering` (VISUAL pada joint `FITUP_OK` → `422`).

---

### T-04 — Auto-BOM + generate BOM menduplikasi baris dan qty

**Bukti:**
- Drawing 464 dengan `fitup_specs` otomatis membuat baris BOM `FITUP_AUTO`.
- `POST /drawings/464/generate-bom` menambah baris Pipe lagi.
- BOM id 1356 (`Pipe 4"`, qty 1) dan 1357 (`Pipe Seamless BE ASTM A106 Gr. B`, qty 48) sama-sama `item_no = 1`.
- Kebutuhan material menjadi 49 (48 + 1).

**Dampak:** pengadaan dan issuing kelebihan 1 meter; laporan BOM tidak konsisten; `item_no` duplikat membingungkan.

**Perbaikan:**
- `generate-bom` harus upsert berdasarkan `(drawing_id, component_type, material_standard_id)` atau hapus baris auto sebelum generate.
- Unique constraint `(drawing_id, item_no)`.
- Tampilkan preview "baris baru / baris diperbarui" sebelum commit.

**Status: `FIXED`.**

- `AutoBomService` menghapus baris `GENERATED`/`FITUP_AUTO` lama dalam transaksi, menolak regenerate jika baris tersebut sudah dipakai issuing, lalu menomori ulang setelah `item_no` manual tertinggi.
- `BillOfMaterial::creating` memakai `max(item_no)+1`; migrasi menambahkan unique `(drawing_id, item_no)`.
- `POST /drawings/{id}/generate-bom?preview=1` mengembalikan rencana baris + jumlah baris yang diganti; UI meminta konfirmasi sebelum commit.
- Verifikasi: `test_track_c_auto_bom_regeneration_is_idempotent` (dua kali generate tidak menambah baris; item manual `90` dipertahankan).

---

### T-05 — Adjustment stok tidak masuk `stock_in/out`, dan hilang saat cancel

**Bukti:**
- Stok 320: `stock_in=50, stock_out=0, balance=50`.
- Adjustment `-5` disetujui → `balance=45` tetapi `stock_in/out` tetap 50/0.
- Issuing 10 → `stock_out=10, balance=40`.
- Cancel issuing → `stock_out=0, balance=50` → **adjustment -5 hilang**.
- `requested_by=3` dan `approved_by=3` (self-approval).

**Dampak:** koreksi stok tidak permanen dan tidak auditabel. Stok bisa "kembali" tanpa transaksi.

**Perbaikan:**
- Adjustment harus menulis ledger `stock_in`/`stock_out` atau tabel movement tersendiri.
- `balance` dihitung dari ledger, bukan dari `stock_in - stock_out` yang bisa ditimpa.
- Larang self-approval (approver ≠ requester).
- Simpan alasan + dokumen.

---

### T-06 — HSE & Test Package tidak terpisah per project

**Bukti:**
- Tabel `hse_logs` dan `test_packages` tidak punya kolom `project_id`.
- `POST /api/hse` dengan `project_id=4` → `201`, tetapi respons tidak memuat `project_id`.
- `GET /api/hse?project_id=3` → mengembalikan 2 baris (project 3 dan project 4).
- UI HSE mengirim `project_id` (baris 27 `HseTab.jsx`), tetapi backend mengabaikannya.
- UI Test Package juga tidak mengirim `project_id`.

**Dampak:** log HSE dan paket uji bercampur antar project. Ini berbahaya untuk audit K3 dan hydrotest.

**Perbaikan:**
- Migrasi: tambah `project_id` (nullable saat backfill, lalu NOT NULL), index, dan scope query.
- Backfill dari relasi yang ada atau minta user memilih project.
- Tambahkan `project_id` ke validasi dan response.

**Status: `FIXED`.**

- Migrasi `2026_12_02_000001` menambahkan `project_id` ke `test_packages` dan `hse_logs`, membackfill TP dari `pkg_no`/`line_no`, dan unique `(project_id, pkg_no)`.
- Tiga baris HSE legacy dibiarkan `NULL` karena tidak punya relasi project; penulisan baru wajib `project_id` valid.
- `HseTab` dan `TestPackageTab` memfilter serta mengirim `project_id` project aktif.
- Verifikasi: `test_track_c_testpackage_role_and_project_scope`, `test_track_c_hse_project_scope`, dan `GET /api/hse?project_id=…` hanya mengembalikan baris project tersebut.

---

### T-07 — Form receiving rusak: label surat jalan terikat ke vendor

**Bukti (kode `MaterialReceivingSection.jsx`):**
- Baris 572: label "No. Paket / Surat Jalan (Package No)".
- Baris 575: `PcmSelect` dengan `value={form.vendor}` dan `onChange` mengubah `form.vendor`.
- Baris 579: opsi vendor dari state `vendors`, tetapi `setVendors` **tidak pernah dipanggil**; tidak ada tabel `vendors` di database.
- Input `shipment_no` yang sebenarnya dikomentari (baris 584–593).
- Baris 615: input "Vendor / Supplier" juga terikat ke `form.vendor` (duplikat).
- Modal menampilkan "Belum ada vendor aktif di master." dan dropdown kosong.

**Dampak:** pengguna tidak bisa mengisi nomor surat jalan; nilai `shipment_no` hanya auto-generate `SJ-xxxx`. Data penerimaan dan penelusuran dokumen menjadi tidak valid.

**Perbaikan:**
- Pisahkan field: `shipment_no` (teks, auto-generate tapi bisa diedit) dan `vendor` (select dari master atau teks bebas).
- Buat endpoint master vendor + migrasi tabel.
- Hapus input duplikat.
- Tambahkan validasi format nomor dokumen.

---

### T-08 — Nomor laporan QA/QC di-hardcode `QC-2428-...`

**Bukti:**
- `QaqcTab.jsx` baris 238 dan 830: `report_no: \`QC-2428-${isoClean}-J${seqPad}-...\``.
- Untuk project `AUD-9001`, nomor yang dihasilkan tetap `QC-2428-...` (kecuali server mengganti untuk nilai kosong/`QC-SEQ`/`QC-VR`/`AUTO`).

**Dampak:** nomor laporan salah untuk semua project selain 2428; audit dokumen dan arsip QC menjadi kacau.

**Perbaikan:**
- Generate dari `job_no` project aktif: `QC-{job_no}-{drawing}-J{seq}-{kind}-{n}`.
- Simpan counter per project/drawing di server, bukan di client.
- Tampilkan preview nomor sebelum simpan.

**Status: `FIXED`.**

- Nomor laporan dibuat server di dalam transaksi dari `job_no` project + drawing + seq + jenis inspeksi + counter, dengan pengecekan duplikat.
- Nilai `report_no` dari klien diabaikan; `QaqcTab` hanya menampilkan pratinjau dan tidak mengirim nomor final.
- Verifikasi: `test_track_c_inspection_gate_and_server_numbering` (`QC-CLIENT-HARDCODED` tidak dipakai; nomor berawalan `QC-{job_no}-`).

---

### T-09 — Stok fallback issuing tidak department-scoped

**Bukti:**
- Project 5 punya stok CONS (id 321, lebih kecil) dan MAT (id 322).
- `POST /api/material-issuings` tanpa `material_storing_id` oleh user Material → `422` "Stok bukan milik departemen Anda" karena sistem memilih lot CONS lebih dulu.
- Dengan `material_storing_id=322` (lot MAT) → `201`.

**Dampak:** user melihat stoknya ada, tetapi issuing gagal dengan pesan yang membingungkan.

**Perbaikan:**
- Query fallback harus `where('department_id', $user->department_id)`.
- Jika tidak ada lot yang cocok, tampilkan daftar lot yang tersedia untuk dipilih.

---

### T-10 — Validasi input lemah (qty negatif, duplikat, referensi)

**Bukti:**
- Receiving `qty=-5` → `201`, tersimpan `-5.00 meter`.
- `pkg_no` test package duplikat → `201` (dua `TP-AUD-9001-01`).
- Joint `drawing_no=DWG-DOES-NOT-EXIST` → `201` (id 212).
- Joint `project_id=99999` + drawing valid → `201` dengan `project_id` ditimpa; jika drawing juga tidak ada → `500` SQLSTATE foreign key (bocor SQL).
- `store()` memakai `$request->all()` dengan validasi minimal.

**Dampak:** data kotor masuk dan merusak laporan; error baru muncul jauh di hilir.

**Perbaikan:**
- FormRequest untuk setiap resource; `min:0.01` untuk qty; `exists:` untuk FK.
- Unique index untuk `pkg_no`, `report_no`, `issue_no`, `return_no`, `adjustment_no`.
- Tangkap `QueryException` → `422` dengan pesan field.

**Status: `FIXED`.**

- `validateResourceInput()` menangani drawing, joint, inspection, test package, HSE, modul material, dan BOM: qty `min:0.01`, FK `exists:`, field wajib, dan enum status.
- Unique index untuk `(project_id, drawing_no)`, `(drawing_id, item_no)`, `(project_id, pkg_no)`, dan `inspections.report_no`.
- `QueryException` pada create/update diterjemahkan menjadi `422` dengan pesan field, bukan `500` SQLSTATE.
- Verifikasi: `test_track_c_material_receiving_rejects_negative_qty`, `test_track_c_drawing_uniqueness_and_joint_reference`.

---

### T-11 — Issuing tidak dibatasi sisa BOM & bisa menautkan lot yang tidak sesuai

**Bukti:**
- BOM id 1357: `Pipe Seamless BE ASTM A106 Gr. B`, qty 48, `material_standard_id=1`.
- Sudah di-issue 48 meter (sesuai kebutuhan).
- `POST /api/material-issuings` dengan `bom_id=1357`, `material_storing_id=319` (lot `Pipe Return Test` 2", standard null), qty 20 → `201` (issuing id 385).
- Total issuing terhadap BOM 48 menjadi 68 meter; lot yang dipakai tidak cocok spesifikasi/ukuran.
- Tidak ada pengecekan `sum(issued) + qty <= bom.qty` maupun kecocokan `material_standard_id`/size antara lot dan BOM saat `material_storing_id` eksplisit.

**Dampak:** material yang salah bisa tercatat sebagai pemakaian BOM; kebutuhan material dan sisa stok menjadi tidak akurat; potensi over-issue dan klaim material yang salah.

**Perbaikan:**
- Validasi sisa BOM: `qty <= bom.qty - sum(issued qty for bom_id)` (dengan toleransi + alasan over-issue).
- Wajibkan `material_standard_id`/size/unit lot sama dengan BOM, atau minta approval khusus.
- Tampilkan sisa kebutuhan BOM di form issuing dan blokir jika 0.

---

### T-12 — Otorisasi baca tidak menegakkan permission catalog

**Bukti:**
- Role HSE / Test Package / Fabrication dapat `GET /api/drawings`, `/inspections`, `/test-packages`, `/hse`, `/bill-of-materials` → `200`, padahal permission mereka tidak memuat `drawing.view`, `inspection.view`, dll.
- `checkRead()` hanya menegakkan permission untuk resource material; sisanya hanya login + department scope.
- Department scope tetap membatasi baris (contoh: HSE mendapat 0 drawing dan 0 BOM), tetapi respons `200` menyiratkan akses sah dan menyulitkan audit. Jika scoping salah konfigurasi, data bisa bocor.

**Dampak:** kontrol akses tidak konsisten dengan permission catalog; sulit dibuktikan aman saat audit.

**Perbaikan:**
- Terapkan permission matrix di `checkRead()` untuk semua resource, atau dokumentasikan eksplisit bahwa read terbuka untuk user login.
- Tambahkan test otorisasi per role/resource.

**Status: `FIXED`.**

- `CrudController::$readPermissions` + `checkRead()` menegakkan izin baca per resource; resource tanpa izin → `403`.
- Role diberi izin baca yang memang dibutuhkan alurnya (mis. Material dapat `drawing.view`/`stock.view`, QA/QC dapat `bill-of-materials`), sehingga tidak ada menu yang mati.
- `app.jsx` memuat resource secara toleran: `403` menjadi nilai kosong, error lain mempertahankan data lama dan menampilkan pesan sebagian.
- Verifikasi: `test_track_c_read_permission_matrix`; smoke Playwright role HSE, Fabrication, dan Test Package tanpa error global.

---

### T-13 — Retur & adjustment lintas departemen diizinkan

**Bukti:**
- Issuing id 386 (project 5) memakai stok CONS (department 4).
- User Material (department 3) `POST /api/material-returns` dengan `material_issuing_id=386` → `201`; return id 7 tersimpan dengan `department_id=4`, `created_by=3`.
- `MaterialInventoryController::storeReturn` hanya memeriksa `project_id`, tidak memeriksa department lot.
- `approveAdjustment` tidak memeriksa project/department sama sekali; siapa pun dengan `stock.write` bisa menyetujui adjustment mana pun via ID.
- `indexReturns`/`indexAdjustments` hanya project-scoped, tidak department-scoped.

**Dampak:** user dapat mengubah stok departemen lain dalam project yang sama; kepemilikan stok dan audit trail menjadi kabur.

**Perbaikan:**
- Cek `stock->department_id === user->department_id` (kecuali superadmin) pada return, adjustment, approve, reject, dan listing.
- Scope query return/adjustment per department.
- Tambahkan test otorisasi lintas department.

---

## 6. Temuan Sedang & Rendah (P2)

| ID | Temuan | Bukti | Perbaikan |
|---|---|---|---|
| S-01 | Edit inspeksi ACCEPTED menimpa `stock_in` tanpa audit | Inspeksi 20 → edit `accepted_qty=5` → `stock_in=5` | Larang edit setelah accepted; koreksi lewat adjustment |
| S-02 | Movement adjustment memakai `abs()` sehingga arah hilang | `recordMovement(... abs($delta) ...)` | Simpan signed qty + tipe |
| S-03 | `updateIssuing` bisa mengganti drawing/target spool via `bom_id` | BOM dari drawing lain di project sama tidak dicek | Validasi `bom.drawing_id` = `issuing.drawing_id` atau minta konfirmasi |
| S-04 | Overview membaca `stock_moves` legacy (0 baris) | 21 `material_stock_movements`, 0 `stock_moves`; `stock_alerts=[]` | Ganti sumber ke `material_stock_movements` |
| S-05 | `/overview?project_id=3` mengabaikan filter | `joints_total=40` (semua project), scope `project_id=null` | Terapkan project scope atau pisahkan global vs project |
| S-06 | Judul & footer hardcode "Job No. 2428" | `app.blade.php`, `app.jsx` | Ganti dengan nama project aktif |
| S-07 | Kebutuhan material menampilkan stok project-wide per baris dan status kontradiktif | Pipe: required 49, issued 48, received 100, stock 52; `status=SHORTAGE` tetapi `procurement=STOCK_READY` | Pisahkan ringkasan total vs alokasi per spool; samakan definisi status |
| S-08 | Tanggal mentah di tabel receiving | `2026-12-02T00:00:00.000000Z` | Format `id-ID` |
| S-09 | Tidak ada pagination | Index mengembalikan semua baris | Paginate + filter server-side |
| S-10 | Pesan error teknis | "Transisi status ... tidak valid", SQLSTATE | Pesan manusiawi + kode error |
| S-11 | Default status joint DB `FITUP_OK`, UI `PLANNED` | `describe joints` | Samakan default |
| S-12 | `syncWeldingMapToJoint` menyalin status tanpa validasi; `seq` bisa null | Kode service | Validasi status & seq |
| S-13 | Tidak ada security headers/CSP; versi PHP bocor | Respons `curl -I`: tanpa CSP/HSTS/X-Frame-Options/X-Content-Type-Options, ada `X-Powered-By: PHP/8.5.4` | Tambah header keamanan; matikan `expose_php` |
| S-14 | Token di `localStorage` | `api.js` | httpOnly cookie atau CSP ketat |
| S-15 | File drawing publik tanpa auth | `/storage/drawings/...` | Private disk + signed URL |
| S-16 | DB root tanpa password + `--skip-grant-tables` (lokal) | Setup audit | Jangan dipakai di produksi; user DB terbatas |
| S-17 | Dead code/duplikasi cabang di `store()` | `material-inspections`, `drawings` | Bersihkan |

---

## 7. Yang Sudah Baik

- **Sanctum token** dan logout benar-benar mencabut token (`/me` → 401 setelah logout).
- **Department scoping** untuk resource material berjalan (fabrication/hse/testpackage → 403 pada stok/issuing).
- **Project Guard** di modul material memaksa pemilihan project sebelum input — pola yang bagus untuk mencegah data tercampur.
- **Transaksi + `lockForUpdate`** dipakai di alur stok/issuing.
- **Validasi transisi joint** ada di backend (meski UI tidak sinkron).
- **Test suite** lulus: 33 test, 368 assertion (`php artisan test --compact`), tetapi belum mencakup temuan di atas.

---

## 8. Rekomendasi Keamanan (Hardening)

1. **Produksi:** `APP_ENV=production`, `APP_DEBUG=false`, `APP_KEY` baru, secret di secret manager.
2. **Upload:** whitelist MIME/ekstensi, private storage, serve via controller, `nosniff`, `Content-Disposition: attachment`, scan malware jika tersedia.
3. **Auth:** throttle login (5/menit per email+IP), lockout, audit log, MFA untuk admin.
4. **Otorisasi:** tegakkan permission matrix di semua endpoint (baca & tulis); tambahkan test per role.
5. **Headers:** CSP ketat (tanpa `unsafe-inline`), HSTS, `X-Frame-Options: DENY`, `Referrer-Policy`.
6. **Token:** pertimbangkan httpOnly cookie + CSRF, atau CSP untuk mengurangi dampak XSS.
7. **Database:** user DB least privilege, tanpa `root`, tanpa `skip-grant-tables`; backup terjadwal; enkripsi at-rest jika perlu.
8. **Audit trail:** catat siapa mengubah status/qty, kapan, dari nilai apa ke apa; jangan hanya `updated_at`.
9. **Rate limit API** global dan per endpoint berat (report/export).
10. **Dependency & framework** rutin di-update; `composer audit` / `npm audit` di CI.

---

## 9. Rekomendasi UX untuk Pengguna Non-Teknis

### 9.1 Satu bahasa, satu konteks
- Ganti semua label campur Inggris/Indonesia menjadi Indonesia konsisten ("Package No" → "No. Paket", "Update" → "Ubah", "LOGOUT" → "Keluar").
- Hapus hardcode "Job 2428"; tampilkan `job_no` + nama project aktif di header, footer, dan judul halaman.
- Setiap halaman modul harus menampilkan breadcrumb: `Project AUD-9001 › Material › Receiving`.

### 9.2 Alur berbentuk stepper, bukan dropdown bebas
- Untuk joint: tampilkan 6 langkah dengan status dan aksi berikutnya.
- Dropdown hanya berisi transisi valid; yang tidak valid disembunyikan atau diberi alasan.
- Untuk material: `Terima → Inspeksi → Simpan → Keluar` dengan badge status dan tombol "Langkah berikutnya".

### 9.3 Form yang memandu
- Pisahkan "No. Surat Jalan" dan "Vendor"; sediakan master vendor atau teks bebas.
- Qty tidak boleh negatif; tampilkan satuan default dan konversi.
- Tanggal pakai date picker dan format `dd/mm/yyyy`.
- Tampilkan ringkasan sebelum simpan: "Anda menerima 20 meter Pipe 6" dari PT X, HT-EDIT."
- Validasi inline per field, bukan alert global.

### 9.4 Dashboard yang jujur
- Pisahkan "Global Dashboard" (semua project) dan "Project Dashboard" (project aktif) secara visual.
- Jangan tampilkan angka global di halaman project.
- `stock_alerts` harus benar-benar berisi item di bawah minimum.
- Kebutuhan material: tampilkan total project di atas, lalu rincian per spool; beri label "Total project" vs "Kebutuhan spool ini".

### 9.5 Pesan error manusiawi
- Ganti "Transisi status PLANNED ke FITUP_OK tidak valid" menjadi "Joint ini belum diterima material. Selesaikan RECEIVED dan ISSUED dulu."
- Ganti SQLSTATE dengan "Nomor laporan sudah dipakai. Gunakan nomor lain."
- Sertakan tombol "Apa yang harus saya lakukan?" yang membuka panduan singkat.

### 9.6 Konfirmasi & pencegahan salah klik
- Konfirmasi dengan dampak: "Batalkan issuing 10 meter? Stok akan kembali 10 meter. Retur yang sudah ada akan dibatalkan."
- Tombol destruktif diberi warna berbeda dan butuh ketik nama item untuk aksi besar.
- Simpan draft otomatis untuk form panjang (receiving, inspeksi).

### 9.7 Bantuan kontekstual
- Glosarium istilah: ASTM, MTC, Heat No, NDT, Hydrotest, Blind, Reinstatement.
- Tooltip di field kritis.
- Halaman "Panduan 5 menit" per role (Material, QC, Test Package, HSE).

### 9.8 Tampilan data
- Format angka `id-ID`, tanggal `id-ID`, satuan jelas.
- Tabel dengan pagination, pencarian, filter status, dan sticky header.
- Ekspor CSV/PDF dengan nama file mengandung project + tanggal.

---

## 10. Prioritas Perbaikan

### P0 — sebelum produksi (1–2 minggu)
1. Upload validation + private storage + CSP (K-01).
2. `APP_DEBUG=false` + error handler (K-02).
3. Login throttling (K-03).
4. Perbaiki cancel issuing + retur (K-04).
5. Tutup pembuatan stok manual (K-05).
6. Unique drawing + validasi joint (K-06).
7. Gate inspeksi joint minimal `WELDED` (T-03).
8. Perbaiki role & readiness Test Package (T-02).
9. Batasi issuing terhadap sisa BOM + validasi lot (T-11).

### P1 — 2–4 minggu
10. Sinkronkan transisi status UI/backend (T-01).
11. Tambah `project_id` ke HSE/TP (T-06).
12. Perbaiki form receiving (T-07).
13. Perbaiki adjustment ledger + self-approval (T-05).
14. Perbaiki nomor laporan QA/QC (T-08).
15. Department-scope fallback issuing (T-09).
16. Validasi input & unique constraint (T-10).
17. Tegakkan otorisasi baca (T-12).
18. Scope retur/adjustment per department (T-13).
19. Perbaiki sumber overview & filter project (S-04, S-05).

### P2 — 1–2 bulan
20. Pagination, format tanggal/angka, pesan error.
21. Dinamiskan "Job 2428" dan label.
22. UX stepper, glosarium, konfirmasi dampak.
23. Audit trail lengkap.
24. Regression test untuk setiap temuan.

---

## 11. Bukti & Artefak

- `/tmp/opencode/e2e_audit.py` — skrip dataset end-to-end.
- `/tmp/opencode/e2e_results.json` — respons API dataset.
- `/tmp/opencode/probes.py`, `/tmp/opencode/probes2.py` — probe authz/keamanan/integritas.
- `/tmp/opencode/probe_results.json` — hasil probe.
- `/tmp/opencode/stya_probe.py` — skrip re-audit setelah merge `origin/stya`.
- `/tmp/opencode/stya_probe_results.json` — hasil re-audit `ceab6a5`.
- `/tmp/opencode/pcm_audit_backup.sql` — backup DB sebelum audit.
- Screenshot UI: `/tmp/opencode/ui_*.png` (login, receiving, modal receiving, fabrikasi, status options, error transisi, test package).
- Test suite: `php artisan test --compact` → 33 passed, 368 assertions.

---

## 12. Catatan Penutup

Dataset `AUD-9001` dan `AUD-9002-112518` sengaja ditinggalkan di database lokal untuk reproduksi temuan. Untuk mengembalikan kondisi awal, pulihkan backup:

```bash
mysql -h127.0.0.1 -P3307 -uroot pcm_dashboard < /tmp/opencode/pcm_audit_backup.sql
```

Tidak ada logika produksi yang diubah selama audit. Yang dilakukan hanya merge `origin/stya` ke `neil`, rebuild bundle frontend, dan penyelesaian konflik merge. Semua temuan di atas dapat direproduksi dengan skrip dan langkah yang tercatat.
