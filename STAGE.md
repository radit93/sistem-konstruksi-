# STAGE.md: Panduan Kerja Tim PCM Piping Dashboard

> **Untuk AI agent:** baca file ini sampai habis sebelum menulis kode. Kerjakan **hanya** track milik user-mu (lihat bagian 8). Kalau tugas menyentuh hal di bagian 7 (Keputusan Terbuka) yang belum diputuskan, **berhenti dan tanya user**, jangan menebak.
>
> **Untuk manusia:** berikan file ini ke agent kalian di awal sesi, contohnya: "Baca STAGE.md, saya pemilik track X, kerjakan tugas X-1".

Versi dokumen: 9 Des 2026. Basis kode: `main` = `bangil` @ `95fd22d`. Sumber temuan: audit 9 Des 2026 (empat area) ditambah `AUDIT_HASIL_LENGKAP.md`.

---

## 1. Sistem ini apa

PCM Piping Dashboard adalah sistem kontrol proyek pemipaan untuk 7 role operasional ditambah superadmin. Satu joint (sambungan las) bergerak dari drawing Engineering, material dari gudang, fabrikasi dan las, inspeksi QA/QC, uji tekan (test package), sampai reinstatement. HSE dan Project Management berjalan paralel.

- Stack: Laravel 11 (PHP 8.4) API dengan Sanctum, React yang di-bundle esbuild, MySQL/MariaDB.
- Kode aplikasi ada di `pcm-backend/`. Dokumen domain ada di `ANALISIS.txt` dan `KESIMPULAN_SIAP_EKSEKUSI.txt`. Aturan UI ada di `pcm-backend/DESIGN.md`. Aturan Laravel ada di `pcm-backend/CLAUDE.md` (sama dengan `AGENTS.md`).
- Target deploy: cPanel shared hosting (tanpa Node di server, tanpa websocket). Realtime memakai polling 30 detik.

---

## 2. Aturan git (wajib)

| Aturan | Detail |
|---|---|
| Satu orang, satu branch | `bangil`, `neil`, `radit`, `stya`, `gabby`. Jangan buat branch `fix/*` atau `feature/*` tambahan. |
| `main` = integrasi | Hanya **integrator** (bagian 8) yang merge ke `main`. Jangan push langsung ke `main` atau ke branch orang lain. |
| Sinkron sebelum mulai | `git fetch origin && git merge origin/main` ke branch sendiri **setiap kali mulai sesi**. |
| Commit kecil | Satu tugas (ID di bagian 8) = satu commit atau beberapa commit kecil. Format: `fix(material): <apa> [M-1]`, `feat(hse): ... [H-2]`. Bahasa Indonesia. |
| Jangan commit `pcm-backend/public/build/app.js` | File hasil build ini selalu konflik. Build hanya untuk tes lokal. Integrator yang mem-build dan commit setelah merge ke `main`. Kalau sudah terlanjur berubah: `git checkout -- pcm-backend/public/build/app.js`. |
| Jangan reformat file yang tidak kamu ubah | Jangan jalankan Pint atau Prettier ke seluruh file atau repo. Cukup `vendor/bin/pint --dirty`. Reformat massal membuat merge kacau. |
| Jangan ubah migrasi lama | Perubahan skema selalu lewat migrasi **baru** `YYYY_MM_DD_HHMMSS_<nama>.php` dengan `down()` yang benar. |

---

## 3. Setup lokal

```bash
cd pcm-backend
composer install && npm install
cp .env.example .env   # lalu set DB_* sesuai mesinmu; APP_DEBUG=true hanya di lokal
php artisan key:generate
php artisan migrate --seed
npm run build          # BUKAN "vite build" / "npm run dev": vite mengosongkan public/build
php artisan serve
```

- Database dev: `pcm_dashboard`. Database test: `pcm_dashboard_test` (wajib terpisah, karena test bisa menghapus data).
- `phpunit.xml` memakai port 3307. Kalau MySQL-mu di 3306 (XAMPP), jalankan test dengan:
  `DB_PORT=3306 DB_DATABASE=pcm_dashboard_test php artisan test`
- **Jangan pernah** menjalankan test dengan `DB_DATABASE=pcm_dashboard`.
- Setelah migrasi yang menambah permission: `php artisan db:seed --class=RolePermissionSeeder`.

---

## 4. Sumber kebenaran domain

### 4.1 Role, departemen, dan wilayah kerja

Sumber kode: `app/Support/AccessCatalog.php` (role, permission, matriks) dan `resources/js/components/Sidebar.jsx` (menu).

| Role | Dept | Pemilik modul | Catatan |
|---|---|---|---|
| `superadmin` | semua | Administrasi (Project, User, Role, Hak Akses, Departemen, Master Parameter) | Satu-satunya yang membuat project dan stok awal (opening) |
| `project_manager` | PMO | PM: Project List, Grafik (S-curve), Budget, Daily Progress, Milestone, Laporan | Status "hanya baca" masih **keputusan terbuka D-1** |
| `engineer` | ENG | Isometric Drawing, Welding Map, Line Service, BOQ, BOM, Material Standard, Document Control | Welding map membuat joint secara otomatis |
| `material` | MAT | Kebutuhan Material, Receiving, Storing, Warehouse, Open Yard, Return & Adjustment, Issuing | Hanya **melihat** Material Inspection |
| `fabrication` | CONS | Fabrication Shop, Fabrication Fill, Field Erection | Pemilik status joint sampai WELDED |
| `qaqc` | QAQC | QA-QC Inspection, Material Inspection (tulis) | VISUAL_OK dan NDT_OK **hanya** lahir dari laporan inspeksi |
| `testpackage` | QAQC | Test Package | Satu departemen dengan qaqc |
| `hse` | HSE | Ringkasan, Log Harian, Permit (PTW), Hazard, TBM, Safe Man-hours | |

Semua role: lapor hazard, tanggapi hazard yang ditugaskan, milestone pribadi.

### 4.2 Alur joint (status resmi)

```
PLANNED → RECEIVED → ISSUED → FITUP_OK → WELDED → VISUAL_OK → NDT_OK → TESTED → REINSTATED
                                           ↑          │ FAIL       │ FAIL
                                           └── REPAIR ←┴────────────┘   (repair ke-2 → CUT_OUT, joint baru)
Joint BOLTED: FITUP_OK → VISUAL_OK → TESTED (tanpa WELDED dan NDT)
```

| Transisi | Siapa | Lewat apa |
|---|---|---|
| PLANNED → RECEIVED → ISSUED | Fabrication (saat ini) | Edit joint. **D-2**: rencananya otomatis dari Receiving/Issuing material |
| ISSUED → FITUP_OK → WELDED, REPAIR → WELDED | Fabrication | Edit joint |
| WELDED → VISUAL_OK → NDT_OK, → REPAIR | QA/QC | **Hanya** lewat laporan inspeksi (VT, RT/UT/PT, PMI) |
| NDT_OK → TESTED | Test Package | **D-3**: seharusnya hanya saat paket PASSED |
| TESTED → REINSTATED | (belum ada) | Belum diimplementasi, lihat Q-6 |

Kode: `jointTransitionMap()` dan `allowedJointTransitions()` di `CrudController.php`. Frontend **wajib** memakai `allowed_transitions` dari API untuk dropdown status. Jangan membuat daftar status sendiri.

### 4.3 Status modul lain (jangan menambah atau mengubah nama tanpa bagian 6)

| Entitas | Status |
|---|---|
| Test package | `DRAFT, READY_FOR_TEST, TEST_IN_PROGRESS, PASSED, FAILED, REINSTATED, CLOSED` (dianggap lulus: `PASSED, REINSTATED, CLOSED`) |
| Inspeksi joint | hasil `PASS / FAIL`; jenis `VISUAL, RT, UT, PT, PMI` |
| Inspeksi material | `ACCEPTED, REJECTED, HOLD` |
| Issuing material | `ISSUED, CANCELLED` |
| Adjustment stok | `PENDING, APPROVED, REJECTED` |
| Permit (PTW) | `PENDING, APPROVED, REJECTED, EXPIRED, CLOSED` (EXPIRED otomatis dari APPROVED yang lewat `valid_to`; ditolak lalu diperbaiki kembali PENDING) |
| Hazard | `OPEN, IN_PROGRESS, RESOLVED, CLOSED, REOPENED` (RESOLVED/CLOSED wajib ada tindakan perbaikan; CLOSED hanya dari RESOLVED lewat verifikasi `hse.approve`; CLOSED tidak bisa dihapus) |

### 4.4 Alur material

`Receiving → Inspeksi material (QA/QC) → Storing (stok masuk) → Issuing ke drawing/spool sesuai BOM → Return / Adjustment (perlu approval)`.
Semua perubahan saldo lewat `app/Services/MaterialFlowService.php` di dalam `DB::transaction` dengan `lockForUpdate`. **Jangan** mengubah `stock_in`/`stock_out`/`balance` di tempat lain.

---

## 5. Konvensi teknis

### Backend
- CRUD generik: `/api/{resource}` → `CrudController` (`index/show/store/update/destroy`). Akses selalu lewat `checkRead()`/`checkWrite()` lalu `scope()`.
- **Field milik server** tidak boleh diterima dari client: `department_id`, `status` awal, `approved_*`, `verified_*`, nomor dokumen (report_no, pkg_no, issue_no, PTW), path file, total harga. Buang field ini di awal `store`/`update`.
- **Nomor dokumen dibuat di server**, di dalam transaksi, dan dijaga unique index. Jangan pernah dibuat di browser.
- Logika baru yang besar **ditaruh di Service baru** (`app/Services/<Modul>Service.php`), bukan ditambahkan ke `CrudController.php` (sudah 4000+ baris dan dipakai semua orang). Di controller cukup memanggil service.
- Setiap data per proyek wajib punya `project_id` dan wajib difilter `project_id` kalau request membawanya.
- Pesan error untuk user: Bahasa Indonesia, tanpa kode permission, nama model, atau SQLSTATE.
- Setiap perbaikan bug **wajib** disertai test di `tests/Feature/`. Test membuat datanya sendiri (project, drawing, joint) dan tidak bergantung pada data seed.

### Acuan visual utama: modul Engineering (role `engineer`)

**Semua UI, desain, dan palet warna mengacu pada modul Engineering.** Kalau modul lain berbeda dengan Engineering, yang benar adalah Engineering.

- Layar acuan: login sebagai engineer, lalu buka Isometric Drawing, Welding Map, BOM, dan BOQ. Kodenya ada di `resources/js/components/EngineeringTab.jsx` dan `resources/js/components/engineering/*`.
- Sebelum membuat atau mengubah layar, **buka layar Engineering yang paling mirip dan tiru strukturnya**:
  - header band navy berisi judul dan konteks project;
  - deretan tile KPI (`pcm-tile`) yang angkanya dari API;
  - card (`pcm-card`);
  - tabel register dengan kolom yang dipadatkan (dua data yang selalu dibaca bersama ditaruh dalam satu sel, ditambah sub-line `pcm-cell-sub`);
  - kolom AKSI selalu terlihat;
  - modal yang bisa ditutup lewat tombol, Esc, dan klik backdrop;
  - chip status (`pcm-chip`).
- Penjelasan alasan tiap keputusan ada di `pcm-backend/DESIGN.md` (bagian 2 sampai 10 dan "Engineering" di bagian 11).

**Palet: pakai token CSS, jangan menulis hex.** Token didefinisikan di `pcm-backend/public/acorn/css/main.css` (`:root`, sekitar baris 537). Tulis `var(--pcm-primary)`, bukan `#1e40af`.

| Token | Nilai | Dipakai untuk |
|---|---|---|
| `--pcm-primary` / `--pcm-primary-dark` | `#1e40af` / `#1e3a8a` | Satu-satunya warna aksen: tombol utama, link, menu aktif |
| `--pcm-primary-soft` / `--pcm-primary-line` | `#f1f5f9` / `#94a3b8` | Latar dan garis aksen lembut |
| `--pcm-navy` sampai `--pcm-navy-deep` | `#0d3b66` sampai `#001e3d` | **Hanya** untuk header band halaman (satu-satunya tempat gradien) |
| `--pcm-ink`, `--pcm-body`, `--pcm-muted` | `#0f172a`, `#1e293b`, `#475569` | Teks: judul, isi, keterangan |
| `--pcm-line`, `--pcm-line-soft` | `#cbd5e1`, `#e2e8f0` | Border dan pemisah |
| `--pcm-surface`, `--pcm-canvas` | `#ffffff`, `#f8fafc` | Card dan latar halaman |
| `--pcm-success` (+ `-soft`, `-line`) | `#15803d` | Status nyata: PASS, ACCEPTED, APPROVED, PASSED, CLOSED |
| `--pcm-warning` (+ `-soft`, `-line`, `-ink`) | `#b45309` | Status nyata: PENDING, HOLD, IN_PROGRESS, REPAIR, READY_FOR_TEST |
| `--pcm-danger` (+ `-soft`, `-line`) | `#b91c1c` | Status nyata: FAIL, REJECTED, FAILED, dan error form |
| (netral, chip abu-abu) | | DRAFT, PLANNED, CANCELLED |

Aturan visual (sama dengan Engineering):
- Warna status hanya untuk status sungguhan, tidak untuk dekorasi.
- **Dilarang:**
  - warna di luar token, misalnya Tailwind `sky`, `rose`, `emerald`, `purple`, `indigo`, `teal`, atau warna Google `#1a73e8` / `#d93025`;
  - gradien selain di header band;
  - glow, neon, atau emoji.
- Radius cuma 3: `--pcm-radius-chip` 6px, `--pcm-radius-control` 8px, `--pcm-radius-card` 12px. Tanpa bentuk pil.
- Bayangan cuma 2: `--pcm-elev-1` (card, tile, toolbar) dan `--pcm-elev-2` (khusus modal). Hover mengubah warna border, bukan bayangan.
- Font:
  - Nunito Sans (`--font`) untuk isi;
  - Montserrat (`--font-heading`) untuk judul dan angka KPI;
  - `--pcm-mono` untuk nomor drawing, line, joint, dan job.
- Ikon: Heroicons outline inline. Jangan mencampur set ikon lain.
- Gerakan: hanya hover/focus dan fade singkat. Dari sisi suasana: tenang, rapat, dan seragam antar modul.
- Kalau butuh komponen atau warna yang belum ada di Engineering atau di token: **jangan mengarang**. Tanyakan ke track P (pemilik `main.css`), lalu tambahkan sebagai token baru.

Catatan: `DESIGN.md` masih menulis `--pcm-primary` = `#1d4ed8`, sedangkan `main.css` memakai `#1e40af`. Yang berlaku adalah nilai di `main.css`. Karena itu selalu pakai `var(...)`, jangan hex.

### Frontend
- Ikuti `pcm-backend/DESIGN.md`. Pakai kelas yang sudah ada: `pcm-card`, `pcm-tile`, `pcm-chip`, `pcm-btn`, `pcm-state`, `pcm-form-section`, `pcm-modal`.
- Pakai helper yang ada, jangan buat ulang:
  - `api` (`api.js`)
  - `can()` (`auth.js`)
  - `formatDateId`, `toDateInput`, `localDate` (`dates.js`)
  - `formatRupiah` (`currency.js`)
  - `downloadCsv` (`csv.js`)
  - `confirmDelete`, `notify` (`confirm.jsx`)
  - `SearchSelect` / `PcmSelect`
  - `ProjectGuard`
- Setiap layar punya 3 state: loading (spinner), kosong (penjelasan dan tombol aksi), error (pesan dari API).
- **Setiap layar mengikuti project yang sedang dipilih.** Kirim `project_id` ke API. Dilarang menulis fallback `project.id === 1`, `jobCode = '2428'`, atau `|| 28`.
- Form baru **kosong**. Dilarang mengisi angka atau kalimat contoh yang bisa tersimpan (budget Rp 20 juta, "APD lengkap").
- Tanggal tampil format Indonesia (`formatDateId`). Tanggal tanpa jam jangan dilewatkan ke `toISOString()`.
- Teks UI: Bahasa Indonesia yang jelas, tanpa em dash, dan tanpa angka yang tidak berasal dari API.
- Menu dan tombol tampil berdasarkan permission (`can('x.write')`). Jangan tampilkan aksi yang pasti ditolak backend.

---

## 6. Kontrak bersama (wajib diumumkan dulu)

Hal-hal di bawah ini dipakai banyak track. **Sebelum mengubahnya, umumkan di grup dan catat di Log Kontrak (bagian 10).**

1. Nama status dan transisi (bagian 4.2 dan 4.3).
2. Kode permission dan matriks role di `AccessCatalog.php`. Hanya track **P** yang mengedit file ini (lihat bagian 8). Track lain mengajukan ke P.
3. Skema tabel yang dipakai lintas modul: `projects`, `joints`, `drawings`, `inspections`, `test_packages`, `material_storings`, `material_issuings`, `bill_of_materials`.
4. Bentuk respons API yang dipakai layar lain (misalnya `/overview`, `/joints`, `allowed_transitions`).
5. `app.jsx` (loader data global dan polling) serta `Sidebar.jsx`. Ubah seminimal mungkin dan beri tahu integrator.

**File panas:** `CrudController.php`, `AccessCatalog.php`, `app.jsx`, `Sidebar.jsx`, `api.js`, `PcmContractTest.php`, `public/acorn/css/main.css`. Edit hanya fungsi milik track-mu, jangan memindahkan atau mengurutkan ulang fungsi, lalu merge `origin/main` sesering mungkin.

---

## 7. Keputusan terbuka (jangan diimplementasi sebelum diisi)

| ID | Pertanyaan | Opsi | Keputusan |
|---|---|---|---|
| D-1 | Project Manager itu "hanya baca" atau juga input? Saat ini PM bisa input BOQ kontrak, budget, progres harian, milestone, approve permit, tutup hazard | a) Read-only murni (cabut izin tulis); b) PM = admin proyek (ubah deskripsi role) | **b** (PM = admin proyek, biarkan izin saat ini, perbarui deskripsi role) |
| D-2 | Status joint RECEIVED/ISSUED otomatis dari material atau manual Fabrication? | a) Otomatis dari Receiving/Issuing; b) Tetap manual | _belum_ |
| D-3 | TESTED hanya lewat paket uji PASSED? Saat ini role Test Package bisa set TESTED langsung | a) Hanya lewat paket PASSED; b) Boleh manual | _belum_ |
| D-4 | Siapa yang mengajukan Permit (PTW)? Saat ini hanya HSE yang membuat | a) Pelaksana (Fabrication dan lain-lain) mengajukan, HSE menyetujui; b) Tetap HSE | **a** (pelaksana mengajukan lewat izin `hse.permit.request`, HSE menyetujui; diputuskan 10 Des) |
| D-5 | Siapa yang mengisi Daily Progress? Saat ini hanya PM | a) Fabrication/lapangan; b) PM | **b** (tetap PM) |
| D-6 | Apakah QA/QC tetap perlu izin `joint.write` (edit semua kolom joint lintas departemen)? | a) Cabut, cukup `joint.view` + inspeksi; b) Tetap | **a** (cabut `joint.write`, cukup `joint.view` + inspeksi) |
| D-7 | Menu Laporan untuk siapa saja? Saat ini hanya PM dan superadmin | a) Tiap kepala departemen melihat bagiannya; b) Tetap | **a** (tiap kepala departemen melihat bagiannya) |
| D-8 | Bagaimana menentukan joint yang wajib NDT (RT/UT/PT)? Sebelumnya server memaksa semua joint las NDT sebelum test package | a) Tetap 100%; b) Persen per line, sampel per welder, progressive sampling B31.3 341.3.4; c) QC menandai manual tanpa persen | **b** (diputuskan user 10 Des; line tanpa pengaturan tetap 100%) |
| D-9 | Siapa yang menyatakan fit-up OK? | a) Tetap Fabrication (QC tercatat sebagai `fitup_inspector`); b) Fabrication mengajukan, QC menyetujui `FITUP_OK` | **b** (diputuskan user 14 Des: QC menyetujui fit-up lewat `POST /joints/{id}/fitup-approval`; Welder & Welding Date baru boleh diisi setelah disetujui) |
| D-10 | PWHT dan hardness masuk scope? | a) Ya; b) Belum, sampai ada spec proyek yang mensyaratkan | _belum_ (usulan b) |
| D-11 | Role `qaqc` boleh membaca Test Package? | a) Ya, baca saja; b) Tidak | **a** (diputuskan user 11 Des; izin `testpackage.view`, tanpa tulis) |

---

## 8. Stage dan pembagian track

> Pembagian di bawah ini **usulan** berdasarkan riwayat commit. Sesuaikan di grup, lalu edit tabel ini.

| Track | Pemilik (branch) | Wilayah | File utama |
|---|---|---|---|
| **J**: Joint & Fabrikasi | `neil` | Status joint, welding map ke joint, Fabrication/Erection UI | `FabricationTab.jsx`, `FieldErectionTab.jsx`, `components/construction/*`; fungsi joint/welding-map di `CrudController` |
| **Q**: QA/QC & Test Package | `bangil` | Inspeksi, repair, test package, readiness | `QaqcTab.jsx`, `TestPackageTab.jsx`, `components/qaqc/*`; fungsi inspection/test-package di `CrudController` |
| **M**: Material & BOM/BOQ | `radit` | Stok, issuing, retur, adjustment, kebutuhan material, BOM/BOQ | `components/material/*`, `Material*Controller`, `MaterialFlowService`, `MaterialRequirementService`, `AutoBomService`, `BoqSyncService` |
| **P**: PM, Laporan, Overview, Akses | `stya` | Overview, S-curve, budget, daily log, milestone, laporan/PDF, `AccessCatalog`, admin | `OverviewTab.jsx`, `ProjectManagerTab.jsx`, `components/pm/*`, `AccessCatalog.php`, `Admin/*`, token desain di `public/acorn/css/main.css` |
| **H**: HSE | `gabby` | Permit, hazard, TBM, man-hours, log | `HseTab.jsx`, `components/hse/*`; fungsi hse di `CrudController` |
| **Integrator** | _isi (usulan: `radit`)_ | Merge semua branch ke `main`, build `app.js`, jalankan test penuh | - |

### Stage 0: Fondasi (1 orang, selesai dulu sebelum track lain jalan)
Pemilik: **integrator**. Target selesai sebelum Stage 1 dimulai.

- [ ] **S0-1** Perbaiki 4 test gagal di `PcmContractTest.php` (`test_engineer_syncs_boq_and_bom_pricing`, `test_track_c_drawing_uniqueness_and_joint_reference`, `test_track_c_testpackage_role_and_project_scope`, `test_track_c_hse_project_scope`). Penyebabnya test bergantung pada data seed (butuh 2 project dan welding map). Buat datanya di dalam test. Target: semua test hijau.
- [ ] **S0-2** Keamanan: `department_id` ikut tersimpan saat update joint, karena bagian joint selesai sebelum baris `unset` di `update()` (`CrudController.php` ~1504 vs ~1555). Pindahkan pembuangan field milik server ke awal `update()` untuk semua resource.
- [ ] **S0-3** `api.js`: retry otomatis hanya untuk GET/HEAD. Sekarang POST/PUT ikut di-retry dan bisa membuat data ganda.
- [ ] **S0-4** Hapus file frontend mati yang masih berisi hardcode 2428: `ReportTab.jsx`, `ScheduleTab.jsx`, `Navbar.jsx` (cek dulu tidak ada yang meng-import).
- [ ] **S0-5** `package.json`: tambahkan catatan atau ubah script `dev` supaya tidak ada yang tak sengaja menjalankan `vite build`.
- [ ] Merge ke `main`, umumkan di grup, lalu semua orang merge `origin/main`.

### Stage 1: Perbaikan paralel per track
Kerjakan sesuai urutan nomor (nomor kecil = prioritas). Tugas yang bertanda **(D-x)** menunggu keputusan di bagian 7.

**Track J (Joint & Fabrikasi)**
- [x] J-1 Joint baru selalu `PLANNED` (sekarang bisa langsung dibuat FITUP_OK/WELDED). Welding map juga membuat joint `PLANNED`.
- [x] J-2 Kunci identitas joint (drawing_no, seq, spool, project, size, welder, WPS) setelah TESTED atau saat ada di paket berstatus `TEST_IN_PROGRESS` ke atas. Edit welding map tidak boleh mengubah joint yang sudah diinspeksi atau diuji.
- [x] J-3 Unique index joints `(project_id, drawing_no, spool_no, seq)` lewat migrasi baru (hati-hati dengan `spool_no` NULL), plus penanganan error duplikat.
- [x] J-4 Default kolom `joints.status` di DB jadi `PLANNED` (S-11).
- [ ] J-5 (D-2) Sambungkan Issuing material ke status joint RECEIVED/ISSUED. Koordinasi dengan track M.
- [x] J-6 Fabrication bisa melihat alasan REPAIR (hasil inspeksi FAIL) di layar joint. Tanpa izin baru: data inspeksi sudah ikut di respons `/joints`.
- [x] J-UI Samakan Construction Shop, Construction Fill, dan Field Erection dengan acuan Engineering (bagian 5).

**Track Q (QA/QC & Test Package)**
- [x] Q-1 Hapus atau koreksi laporan FAIL tidak boleh menaikkan joint yang sudah di-reweld ke VISUAL_OK/NDT_OK (`recomputeJointStatus`). Blokir perubahan FAIL setelah joint keluar dari REPAIR.
- [x] Q-2 Lock baris joint (`lockForUpdate`) saat simpan inspeksi dan saat paket menjadi PASSED.
- [ ] Q-3 (D-3) TESTED hanya lewat paket PASSED. Perbarui test yang sekarang mengizinkan TESTED manual.
- [x] Q-4 Paket FAILED dikunci (atau parameter uji gagal disimpan sebagai riwayat). Dipilih: riwayat di kolom `test_packages.test_attempts`.
- [x] Q-5 Nomor laporan inspeksi dan nomor paket dibuat di server dengan lock, tanpa duplikat.
- [ ] Q-6 REINSTATED: paket menjadi REINSTATED, maka joint-nya juga REINSTATED (tambahkan ke daftar status dan stepper). Koordinasi dengan track P (progress 97%).
- [x] Q-7 Rapikan kode mati di `store()` (S-17). Bagian test package selesai. Duplikasi `json_decode` drawing di `store()` milik Engineering dan belum punya track.
- [x] Q-UI Samakan QA-QC Inspection dan Test Package dengan acuan Engineering (bagian 5). Komponen bersama: `components/qaqc/QcLayout.jsx` (kartu project, pencarian, tombol utama) bisa dipakai track lain.

**Track M (Material & BOM/BOQ)**
- [x] M-1 Batas BOM tidak boleh bisa diakali dengan mengosongkan `bom_id` di issuing yang sudah ISSUED (`MaterialFlowService::updateIssuing`).
- [x] M-2 `drawing_no` dan `target_spool_no` issuing diambil dari BOM di server, bukan dari client.
- [x] M-3 Nomor issuing dibuat di server (sekarang dibuat di browser dan bisa dobel, lalu error 500). `issue_no` tidak bisa diedit.
- [x] M-4 Kebutuhan material: identitas = standard + size + schedule + unit, dan stok dialokasikan per baris, sehingga status SHORTAGE/STOCK_READY tidak saling bertentangan (S-07).
- [x] M-5 BOQ sync juga mengambil welding map yang belum punya `project_id` (lewat project drawing-nya). Department baris BOQ ikut ENG atau drawing, bukan null.
- [x] M-6 Kartu stok: qty bertanda (masuk +, keluar -) untuk semua tipe movement, diurutkan `occurred_at, id`.
- [x] M-7 Total harga BOM/BOQ dihitung di server. Baris APPROVED dikunci.
- [x] M-8 Approve adjustment memakai izin terpisah `stock.adjust.approve` (ajukan ke track P).
- [x] M-9 Frontend berhenti membaca tabel legacy `stock` (Overview "Mutasi Material", export CSV), ganti ke `material_stock_movements` (S-04).
- [x] M-UI Samakan layar Material dengan acuan Engineering. Ganti hex yang ditulis langsung (`#2563eb`, `#f59e0b`, dan lain-lain) dengan token `var(--pcm-*)`.

**Track P (PM, Laporan, Overview, Akses)**
- [x] P-1 Laporan/PDF per project: filter test package, HSE, dan material per `project_id`. Hitungan "TP lulus" memakai `PASSED, REINSTATED, CLOSED`.
- [x] P-2 Hapus semua fallback `!row.project_id && project.id === 1` (sekitar 10 tempat). Backfill `project_id` lewat migrasi kalau perlu.
- [x] P-3 Overview mengirim `project_id` ke `/overview` dan `/joints`. Joint REPAIR tetap terhitung di tahap sebelumnya.
- [x] P-4 Polling 30 detik: lewati siklus kalau siklus sebelumnya belum selesai, berhenti saat tab tersembunyi, dan muat data per project.
- [x] P-5 Form budget dikosongkan. Total budget dihitung di server.
- [x] P-6 Kurva S: rencana dari tanggal dan bobot milestone, periode menyesuaikan durasi proyek (tidak dipotong 24 minggu).
- [x] P-7 Edit milestone tidak menghapus checklist aktivitas (upsert, bukan hapus-buat ulang).
- [x] P-8 Izin tulis tidak boleh ikut melebar karena izin baca lintas departemen (`scope()` untuk update/delete).
- [x] P-9 Keamanan: throttle login per IP, `throttle:api`, token Sanctum dibuat lebih pendek, CORS dibatasi, `.env.example` diset `APP_ENV=production`. Auto login demo dari branch `neil` hanya aktif dengan flag eksplisit.
- [x] P-10 `/overview` butuh `dashboard.view`. Admin tidak bisa mengubah departemen atau email dirinya sendiri. Cek level role dibuat konsisten.
- [x] P-11 (D-1, D-5, D-6, D-7) Terapkan keputusan role di `AccessCatalog.php` dan migrasi permission.
- [x] P-12 Pesan error ramah: locale `id` untuk validasi, sembunyikan kode permission dan nama model (S-10).
- [x] P-UI Samakan PM, Overview, dan Laporan dengan acuan Engineering. Ganti warna Google `#1a73e8`/`#d93025` dan hex lain di `components/pm/*` dengan token. Perbarui `DESIGN.md` bagian 3 supaya nilai `--pcm-primary` sama dengan `main.css`.

**Track H (HSE)**
- [x] H-1 **Bug blocker:** tombol "Tanggapi" hazard tidak bisa disimpan, karena validasi PIC eksternal tetap jalan di mode respond (`HseHazardSection.jsx` `openRespond`/`submit`). Jalankan validasi PIC hanya kalau `mode !== 'respond'`.
- [x] H-2 PIC tidak boleh mengganti foto "sebelum" (`photo_before`) saat menanggapi.
- [x] H-3 Form log HSE tanpa teks contoh bawaan.
- [x] H-4 Aturan permit: approve hanya dari PENDING, tutup hanya dari APPROVED, permit APPROVED/CLOSED tidak bisa dihapus, tombol Edit disembunyikan untuk permit CLOSED.
- [x] H-5 Pelapor non-HSE: sembunyikan pilihan "PIC internal", atau buka daftar PIC minimal.
- [x] H-6 Identitas pelapor hazard diambil dari user login (kecuali anonim).
- [x] H-7 Batas hari pakai WIB: set `APP_TIMEZONE=Asia/Jakarta` atau hitung overdue di server dengan zona yang sama (koordinasi dengan integrator, karena ini setting global).
- [x] H-8 (D-4) Alur pengajuan PTW oleh pelaksana.
- [x] H-UI Samakan semua layar HSE dengan acuan Engineering (bagian 5).

### Stage 2: Integrasi dan uji alur (semua orang)
- [ ] Integrator merge semua branch ke `main`, menjalankan `php artisan test` (wajib hijau) dan `npm run build`, lalu commit `app.js`.
- [ ] Uji alur ujung ke ujung per role pada **satu project baru**:
  1. Superadmin membuat project.
  2. Engineer upload drawing dan welding map.
  3. Material: receiving, lalu QC menginspeksi material, lalu storing, lalu issuing.
  4. Fabrication: fit-up dan las.
  5. QC: visual dan NDT (termasuk satu kasus FAIL, repair, las ulang).
  6. Test Package: PASSED lalu REINSTATED.
  7. HSE: permit dan hazard sampai CLOSED.
  8. PM mencetak laporan.
- [ ] Cek: angka di Overview dan Laporan sama dengan data. Data project lain tidak ikut. Tidak ada teks bahasa Inggris atau error teknis.

### Stage 3: Siap deploy (integrator)
- [ ] `.env` produksi: `APP_ENV=production`, `APP_DEBUG=false`, user DB terbatas (bukan root), demo login mati, akun seed demo diganti password.
- [ ] Migrasi dan `RolePermissionSeeder` di server, `storage:link`, cron scheduler.
- [ ] Backup DB sebelum migrasi produksi.

---

## 9. Definition of Done (setiap tugas)

1. Kode hanya menyentuh wilayah track-mu (atau sudah dikoordinasikan).
2. Ada test Feature yang gagal sebelum diperbaiki dan lulus sesudahnya. `php artisan test` hijau di DB test.
3. `vendor/bin/pint --dirty` bersih. `npm run build` berhasil (tapi `app.js` **tidak** di-commit).
4. UI sudah dicoba di browser dengan login role yang relevan: loading, kosong, dan error tampil benar. Tampilannya konsisten dengan layar Engineering, dan tidak ada hex atau warna baru di luar token.
5. Commit memakai ID tugas, push ke branch sendiri, centang checkbox di file ini (**hanya baris milikmu**).
6. Kalau mengubah kontrak (bagian 6), sudah ada catatan di Log Kontrak.

## 10. Aturan untuk AI agent

- Jangan mengubah file di luar track tanpa izin user. Kalau perlu, tulis usulan dan tanya.
- Jangan mengimplementasi tugas bertanda (D-x) yang keputusannya masih `_belum_`.
- Untuk UI: tiru layar Engineering dan pakai token `var(--pcm-*)`. Jangan mengarang warna, komponen, atau gaya baru.
- Jangan mengubah migrasi lama, `AccessCatalog.php` dan `main.css` (kecuali track P), `public/build/app.js`, atau `.env` orang lain.
- Jangan menjalankan `vite build`, `migrate:fresh`, atau test ke DB `pcm_dashboard`.
- Jangan merge ke `main` atau push ke branch orang lain.
- Kalau menemukan bug di track lain: **jangan diperbaiki**. Catat di bagian 11 dengan nama track pemiliknya.
- Akhiri setiap sesi dengan ringkasan: tugas yang selesai, file yang diubah, test yang ditambah, dan hal yang perlu diketahui track lain.

## 11. Log kontrak dan temuan lintas track

Format: `tanggal | track | perubahan atau temuan | dampak ke track lain`

- 2026-12-09 | - | Dokumen dibuat dari audit 9 Des | -
- 2026-12-09 | J | Skema `joints` (kontrak bagian 6.3): default `status` jadi `PLANNED` (migrasi `2026_12_09_043033`), kolom turunan `spool_key` = `COALESCE(spool_no, '')` dan unique index `joints_identity_unique (project_id, drawing_no, spool_key, seq)` (migrasi `2026_12_09_043034`). Migrasi berhenti dengan daftar duplikat kalau data lama belum rapi. `spool_key` disembunyikan dari JSON. `POST /joints` kini hanya menerima status `PLANNED` (422 untuk status lain). | Integrator: jalankan `php artisan migrate`. Semua track: seed/test yang membuat joint lewat model tetap boleh mengisi status, tapi kombinasi project+drawing+spool+seq harus unik.
- 2026-12-09 | J | J-2: kolom identitas joint (project, drawing, spool, seq, size, welder, WPS) ditolak 422 (field `joint`) kalau joint `TESTED` atau ada di paket `TEST_IN_PROGRESS`/`PASSED`/`REINSTATED`/`CLOSED`. Edit welding map ditolak kalau akan mengubah identitas joint yang sudah punya inspeksi atau terkunci; kolom non-identitas welding map tidak lagi disalin ke joint tersebut. | M (welding map dan BOQ sync dari Engineering), Q (paket uji: status paket menentukan kunci)
- 2026-12-09 | J | Usulan ke P untuk J-6: Fabrication perlu membaca alasan REPAIR (hasil inspeksi FAIL). Usul: beri role `fabrication` izin `inspection.view`, atau setujui `/joints` menyertakan ringkasan inspeksi FAIL terakhir (defect, report_no) tanpa izin baru. J-6 belum dikerjakan sampai P memutuskan. | P
- 2026-12-09 | J | Catatan desain: bagian 5 menyebut header band navy di modul Engineering, tapi layar Engineering di kode memakai judul polos (`h2.h3.fw-bolder`) + `pcm-cell-sub`; `pcm-page-head` hanya dipakai Overview. J-UI mengikuti kode Engineering. Modal Fabrication memakai `construction/jointUi.jsx` (Esc + backdrop) yang isinya mirip `material/useModalDismiss.js` di branch radit; bisa disatukan jadi helper bersama setelah keduanya masuk `main`. | P (pemilik `main.css` dan konvensi UI), M
- 2026-12-09 | J | Temuan di luar track J (tidak diperbaiki): commit `bbf2c96` di `neil` menambahkan tombol auto login demo (`LoginModal.jsx`, `app.blade.php`, `main.css`) yang termasuk wilayah P-9; aktif hanya saat `APP_ENV=local`, belum ada flag eksplisit. | P (P-9)
- 2026-12-09 | J | Permintaan user di luar track J, menyentuh file bersama: (1) `main.css` (milik P) menimpa `.text-secondary` dan `a:hover`/`a:active`/`.btn-link:active` ke `var(--pcm-ink)` karena tema Acorn `light-blue` mewarnai teks `--secondary` cyan `#6cdbef` yang sulit dibaca (contoh: paragraf `ProjectGuard`). Badge `bg-secondary` (latar cyan) tidak diubah. (2) `app.jsx` (file panas): badge footer "MySQL 3306" dan "Sanctum Token" dihapus, copyright jadi `col-12`. | P (pemilik `main.css`, konvensi UI)
- 2026-12-09 | J | Permintaan user di luar track J (wilayah P): Global Dashboard sama untuk semua role. `/overview` mengirim ringkasan lintas departemen ke semua pemegang `dashboard.view` (kunci baru: `joint_groups`, `drawings`, `inspections_total`, `ndt_total`, `stock_moves_total`, `stock_moves_recent`, `test_packages_recent`; kunci lama tetap). Superadmin/PM tetap bisa filter departemen. `OverviewTab.jsx` hanya membaca `/overview`; modul tanpa akses tampil terkunci. CSS baru di `main.css`: `.pcm-quick--locked`, `.pcm-overview__filters`, `.pcm-overview__more`. Test `GlobalDashboardTest`. | P (pemilik Overview dan `main.css`)
- 2026-12-09 | - | Acuan UI, desain, dan palet ditetapkan: modul Engineering, token di `main.css` | Semua track frontend
- 2026-12-09 | M | Usulan ke P (M-8): daftarkan `['stock.adjust.approve', 'material', 'Approve Adjustment Stok', 35]` di `AccessCatalog::permissions()` dan beri ke role yang berwenang menyetujui opname (usulan: kepala gudang/`material` lead, bukan semua staf material). Server sudah siap: selama kode belum terdaftar, approve/reject tetap memakai `stock.write`; begitu terdaftar, hanya pemegang `stock.adjust.approve` yang bisa. Baris `/material-adjustments` membawa `can_approve`. | P: tambah kode + matriks role; jalankan `RolePermissionSeeder`
- 2026-12-09 | M | M-9: `app.jsx` (file panas) satu baris: loader `stockMoves` kini `/material-stock-movements` (endpoint baru, bentuk baris sama dengan data lama + `balance_after`, qty bertanda). Tabel legacy `stock` tidak lagi dibaca frontend; route `/stock` dibiarkan. M-6: migrasi `2026_12_09_034344` membalik tanda qty movement keluar lama. M-7: BOM wajib `component_type`, `size`, `material_spec` saat dibuat. | Integrator: jalankan migrasi; Overview/Laporan (PM) menampilkan tipe ledger (IN/OUT/ADJUSTMENT/...)
- 2026-12-09 | M | M-UI: layar Material tanpa hex/rgba; KPI pakai `pcm-tile`, status pakai `pcm-chip`, tabel register `pcm-table` (kolom Aksi sticky dari CSS yang ada), header konteks project pakai `pcm-page-head`, modal bisa ditutup tombol/Esc/backdrop (hook `material/useModalDismiss.js`). Tidak ada perubahan `main.css`. Catatan untuk P: `.pcm-card .card-body` tidak punya padding karena variabel Bootstrap hanya ada di `.card`; Material memakai utilitas `p-3`, modul lain mungkin perlu aturan global. | P (opsional: aturan padding `.pcm-card > .card-body`)
- 2026-12-09 | M | Adjustment: status baru `CANCELLED` (kolom `cancelled_at`, migrasi `2026_12_09_041438`). Pengaju membatalkan lewat `POST /material-adjustments/{id}/cancel` selama PENDING; pengaju tidak lagi bisa reject pengajuannya sendiri (sebelumnya lolos lewat API dan tercatat sebagai approver). Baris adjustment membawa `can_cancel`. | Integrator: jalankan migrasi; laporan yang menghitung status adjustment perlu mengenal CANCELLED
- 2026-12-09 | M | Temuan untuk P (layout shell, bukan Material): di lebar HP 390px kotak WORKSPACE (JOB/Klien/Switch Project) di header menimpa judul halaman. Semua layar Material sendiri lolos audit 390px dan 1440px (tidak meluber, modal muat, Esc menutup). | P
- 2026-12-09 | Q | Kolom baru `test_packages.test_attempts` (JSON, diisi server saat paket menjadi PASSED/FAILED: attempt, result, test_kind, test_pressure_bar, holding_time_min, schedule_date, joint_ids, recorded_at, recorded_by). Ikut dikembalikan di respons `/api/test-packages`. Jalankan `php artisan migrate`. | P (laporan bisa menampilkan riwayat uji)
- 2026-12-09 | Q | Laporan inspeksi: hasil (PASS/FAIL) hanya bisa dikoreksi pada laporan terakhir joint. Laporan FAIL terkunci setelah joint dilas ulang (repair CLOSED). Error 422 dengan pesan Indonesia. | J (alur las ulang tidak berubah)
- 2026-12-09 | H | H-1 sampai H-7 selesai di `gabby` (`6cff71a`, `efc03fb`, `8e230cb`, `69a7703`, `86fb68d`). H-7 memakai konstanta `HSE_TIMEZONE = 'Asia/Jakarta'` di `CrudController`, timezone global tetap UTC | Integrator: putuskan apakah `config/app.php` ikut diganti ke WIB
- 2026-12-09 | H | H-6: hanya user `hse.write` boleh mengisi `reporter_name` (lapor atas nama pekerja tanpa akun); role lain otomatis memakai akun login | Semua role yang melapor hazard
- 2026-12-09 | P | P-11 (`AccessCatalog` & migrasi `2026_12_09_160000`): D-1(b) deskripsi role PM diperbarui sebagai admin proyek; D-5(b) `progress.write` tetap di PM; D-6(a) `joint.write` dicabut dari `qaqc` (diganti `joint.view`, tetap pakai `inspection.write`); D-7(a) `report.view` diberikan ke `engineer`, `material`, `fabrication`, `qaqc`, `testpackage`, `hse` dengan bagian Laporan sesuai izin baca masing-masing. | Integrator: jalankan migrasi & `RolePermissionSeeder`. Track Q/J: `qaqc` tidak bisa `POST/PUT /api/joints` langsung, perbaikan `REPAIR → WELDED` lewat `fabrication`.
- 2026-12-09 | P | Track P (`P-2` s/d `P-12`, `P-UI`) selesai di branch `stya`. Semua hex inline di `OverviewTab`, `ProjectManagerTab`, dan `pm/*` diganti token `var(--pcm-*)`, `DESIGN.md` diselaraskan ke `#1e40af`/`#1e3a8a`, modal PM memakai `useModalDismiss` (Esc + backdrop), dan `.pcm-card > .card-body` diberi padding standar di `main.css`. | Integrator: jalankan migrasi `2026_12_09_152000` & `2026_12_09_160000`, `RolePermissionSeeder`, serta `npm run build` saat merge. Catatan terbuka untuk keputusan lintas track: `M-8` (`stock.adjust.approve`) dan `J-6` (visibilitas alasan REPAIR di `fabrication`).
- 2026-12-10 | J | `ProjectGuard` (helper bersama) didesain ulang: tampil terkunci (ikon gembok) dengan tombol "Buka & pilih project"; setelah dibuka, dropdown "pilih cepat" diganti daftar project yang bisa diklik (job no, nama, klien) plus pencarian bila lebih dari 6 project; label "Project Guard" dihapus; tombol Project List hanya tampil bila `onOpenProjectList` dikirim (sebelumnya tampil tanpa aksi di Field Erection, Test Package, HSE). Props tidak berubah, tetapi `description` kini diabaikan (layar hanya judul + aksi), jadi teks khusus di `MaterialTab` tidak tampil lagi. Gaya baru di blok `.pcm-guard` pada `main.css`, memakai token `--pcm-*`. | P (pemilik `main.css`), semua track yang memakai `ProjectGuard`
- 2026-12-10 | J | (1) J-6: kolom Repair dan modal joint Construction menampilkan inspeksi FAIL terbaru (jenis, defect, no. laporan, tanggal, inspector, catatan) dari relasi `inspections` yang sudah ada di `/joints`; tanpa izin baru. (2) Master baru di `system_parameters`: `welder`, `wps`, `welding_process`, `qc_inspector`. `PUT/POST /joints` menolak 422 nilai `welder`, `repair_welder`, `wps`, `welding_process`, `fitup_inspector` yang tidak terdaftar aktif; nilai lama yang tidak diubah tetap diterima. Seeder hanya mengisi Proses Las (istilah baku); welder, WPS, inspector diisi superadmin. Label kategori ditambah di `AdminTab.jsx`. (3) Joint dari welding map tidak lagi diisi `method = 'GTAW+SMAW'` (tebakan); kolom `method` tidak dipakai layar mana pun, proses las ada di `welding_process`. (4) Joint baru mengambil `line_no` dari register drawing. (5) `PcmContractTest::test_joint_quality_status_only_comes_from_inspections` kini mendaftarkan welder `W-1` ke master sebelum dipakai. | P (`AdminTab.jsx`, Master Parameter), Q (joint memakai inspector QC dari master; kode defect QA/QC masih daftar tetap di `QaqcTab.jsx`), M/Engineering (`wps_no` welding map masih teks bebas dan disalin apa adanya ke joint), Integrator: jalankan `SystemParameterSeeder`
- 2026-12-10 | J | Joint lapangan baru (`FILL_WELD`, `ASSEMBLY`, `BOLTED`) wajib memilih material dari BOM isometrik: `POST /joints` menerima `bom_a_id` dan `bom_b_id` (tidak disimpan), menolak 422 bila kosong atau baris BOM bukan milik drawing itu, lalu mengisi `item_a/spec_a/item_b/spec_b` dari `component_type`/`material_spec` dan `size_in` dari `size` BOM (teks dari client diabaikan). Joint shop dari welding map tidak berubah. Akses: `bill-of-materials` kini bisa dibaca pemegang `joint.write` (role `fabrication`) lintas departemen, hanya baca; tulis tetap butuh izin Engineering. Form Tambah Joint di Construction Fill dan Field Erection memakai dropdown BOM; simpan nonaktif bila BOM isometrik kosong. `PcmContractTest`: `test_track_c_read_permission_matrix` kini mengharapkan fabrication boleh baca BOM; dua test joint lapangan membuat baris BOM dulu. Catatan jujur: commit J sebelumnya (`8ea719d`, `c22b2db`) menambah gaya di `main.css` tanpa lewat P. | M (BOM dibaca Fabrication; ubah kolom `component_type`, `size`, `material_spec`, `drawing_id` berdampak ke joint lapangan), P (matriks baca di `CrudController::$readPermissions`/`$crossDepartment`, gaya `.pcm-jointbar`/`.pcm-guard` di `main.css` perlu ditinjau)
- 2026-12-10 | J | Label tampilan "Construction" diganti "Fabrication" supaya sama dengan nama role: menu dan judul `Construction Shop` → `Fabrication Shop`, `Construction Fill` → `Fabrication Fill`, `Remarks Konstruksi` → `Remarks Fabrication`, toast reload, judul dan nama file export CSV (`fabrication-shop.csv`, `fabrication-fill.csv`). Hanya teks: id tab/hash (`construction`, `construction_fill`, `construction_project_list`), nama komponen, kolom DB, dan akun demo `construction@pcm.local` tidak berubah. Istilah IFC "Issued for Construction" dan nama aplikasi "Piping Construction Management" dibiarkan. | Integrator (`app.jsx` toast, `Sidebar.jsx` label menu), pemilik `OverviewTab.jsx` (judul kartu menu)
- 2026-12-10 | H (dikerjakan `neil` atas permintaan user, gabby belum aktif sejak 9 Des 13:38) | (1) D-4 (a)/H-8: izin baru `hse.permit.request` di `AccessCatalog.php` (fabrication, qaqc, testpackage, material, hse) via migrasi `2026_12_10_052754`; pemohon membuat/mengubah/menghapus permit miliknya selama PENDING/REJECTED dan menutup setelah disetujui; `hse-permits` dibaca lintas departemen oleh pemohon; `app.jsx` memuat `/hse-permits` untuk pemohon, `Sidebar.jsx` menu Permit memakai `anyOf`. (2) Status permit baru `EXPIRED` (bagian 4.3), command `hse:expire-permits` dijadwalkan tiap 15 menit di `routes/console.php`. (3) Pilihan HSE dari master `system_parameters` kategori `hse_permit_type`, `hse_hazard_category`, `hse_log_kind`, `hse_shift` (diisi migrasi) lewat `GET /hse-options`; server menolak kode di luar master. (4) Kolom baru `hse_logs.is_lti` (migrasi `2026_12_10_052753`); `/hse-summary` menambah blok `lti`. (5) `/hse-pic-options?project_id=` dibatasi anggota project bila ada, ditambah `email`. (6) Aturan hazard: CLOSED hanya dari RESOLVED lewat `hse.approve`, CLOSED tidak bisa dihapus, `hse.hazard.respond` dicek untuk PIC. Logika di `app/Services/HseService.php`, test `HseTrackTest.php`. | P (`AccessCatalog.php`, `Sidebar.jsx`, label kategori `hse_*` ditambah di `AdminTab.jsx`), Integrator (`app.jsx`; jalankan migrasi dan scheduler `php artisan schedule:work`/cron), gabby (Track H: tinjau dan ambil alih)
- 2026-12-10 | H | Temuan di luar HSE yang belum dikerjakan: (a) `app.jsx` `loadData` memuat drawings/joints/inspections/test-packages/scopes/stock untuk semua role tanpa cek izin (403 berulang) dan memuat ulang semua setelah setiap simpan, sehingga limit `throttle:api` 120/menit habis setelah kira-kira 3 muat halaman (429, layar "Belum ada project" palsu); (b) Overview dan laporan PM menghitung KPI HSE hanya dari tabel `hse_logs`, belum dari `/hse-summary`; (c) dua user aktif bernama "Fabrication" (`construction@`, `fabrication@`) di data demo. | Integrator (a), P (b, c)
- 2026-12-10 | H | H-UI: layar HSE memakai header band navy (pola `MaterialTab`, karena layar Engineering sendiri belum punya header band), tile `pcm-tile`, `pcm-card`, `pcm-table` + `pcm-cell-sub`, kolom Aksi selalu ada, modal `pcm-modal` (tombol/Esc/backdrop), ikon Heroicons inline (ikon font `cs-*` dibuang dari HSE), chip RESOLVED jadi warning. Permintaan ke P: (1) varian `pcm-tile__value--danger` (sementara inline `var(--pcm-danger)`); (2) `pcm-tile`, `pcm-chip--*`, `pcm-form-section`, `pcm-th-*` di `main.css` masih hex, belum token; (3) belum ada `pcm-btn` outline-danger. Ke integrator: `HseTab` kini menerima prop `loading`/`error`, `app.jsx` belum meneruskan `dataLoading`/`dataError`. | P, Integrator
- 2026-12-10 | H | Menu baru `hse_project_list` (Project List) di grup HSE Safety, hanya `hse.view`; `app.jsx` merender `HseProjectListSection` (pembungkus `material/ProjectListSection`) dan membuka `hse_summary` setelah memilih project; `Sidebar.jsx` menambah id ke daftar tab dan `DEPARTMENT_MENUS.HSE`. | Integrator (`app.jsx`), P (`Sidebar.jsx`)
- 2026-12-10 | H | Atas permintaan user (berlaku semua modul, supaya seragam): (1) teks samar digelapkan: token `--pcm-muted` `#475569` -> `#334155`; `.pcm-tile__label` dan `.pcm-tile__unit` memakai `var(--pcm-muted)` (sebelumnya `#64748b`/`#94a3b8`); `.text-muted` Acorn (`#afafaf`) dan `.breadcrumb-item` (`#7c7c7c`) dipaksa `var(--pcm-muted)`. (2) Warna terang diturunkan sedikit: sidebar `#1e40af` -> `#1e3a8a`, menu aktif dan kotak Project Workspace `#1d4ed8` -> `#1e40af` (di `main.css` blok sidebar dan inline di `Sidebar.jsx`); link "Switch Project" yang tampil cyan dipaksa putih (`.pcm-switch-project`); border `pcm-chip--warning/success/danger` memakai token `--pcm-*-line` yang lebih lembut. Token `--pcm-primary` tidak diubah. | P (`main.css`, `Sidebar.jsx`), semua track (tampilan teks keterangan dan sidebar berubah)
- 2026-12-10 | H | Atas permintaan user: menu HSE "Ringkasan" (`hse_summary`) dihapus. KPI HSE dipindah ke Global Dashboard supaya terlihat semua departemen: `/overview` kini mengembalikan blok `hse` (hazards, permits, tbm, manhours, lti, overdue_list, expiring_list) lewat `HseService::summary()`, rumus yang sama dengan `/hse-summary`; `OverviewTab` dapat kartu "Keselamatan Kerja (HSE)", tile "Log HSE" diganti Safe Man-hours, pintasan HSE menuju `hse_hazard`. Menu baru `hse_report` (Laporan Periode: rekap per modul + rincian tabel + cetak PDF). Default tab role hse jadi `hse_project_list`. Loader `app.jsx` kini hanya meminta drawings/joints/material-stock-movements/inspections/test-packages bila akun punya izin bacanya (sama dengan `readPermissions`), jadi tidak ada lagi 403 di console untuk role yang tidak berhak. | P (`OverviewTab.jsx`, `Sidebar.jsx`), integrator (`app.jsx` loader), semua role (Global Dashboard)
- 2026-12-10 | H | Kelas tombol baru di `main.css`: `.pcm-btn--edit` (biru lembut, aksi ubah data) dan `.pcm-btn--done` (hijau lembut, aksi menyelesaikan), memakai token `--pcm-primary` dan `--pcm-success-*`. Dipakai di tabel PTW: "Ubah" jadi "Edit", "Tutup" jadi "Done" atas permintaan user. Boleh dipakai modul lain untuk pola yang sama. | P (`main.css`)
- 2026-12-10 | H | Keputusan user (penyempurnaan D-4): permit hanya bisa disetujui/ditolak oleh **anggota departemen HSE yang bukan pembuat permit** (four-eyes). `HseService::permitDecisionBlock()` dipakai di `approveHsePermit`, `rejectHsePermit`, dan update status permit; HSE yang mengubah isi permit buatannya yang sudah APPROVED membuatnya kembali PENDING. PM dan Super Admin **tidak lagi** bisa menyetujui permit (izin `hse.approve` PM tetap dipakai untuk verifikasi hazard). Konsekuensi: butuh minimal 2 akun HSE per project agar permit buatan HSE bisa diputus. Test lama di `PcmContractTest` (PM approve, HSE approve permit sendiri) disesuaikan. | P (PM tidak memutus PTW), integrator (perlu akun HSE kedua di seeder/demo)
- 2026-12-10 | H | Perbaikan hasil uji alur di browser. Berlaku seluruh app: (1) `app.jsx` memasang listener `invalid` global sehingga pesan validasi bawaan browser tampil dalam Bahasa Indonesia ("Kolom ini wajib diisi.", "Pilih salah satu opsi.", "Tanggal tidak boleh sebelum dd/mm/yyyy.", dst.); (2) toast global kini teks putih di atas `--pcm-primary` (sebelumnya teks gelap tertimpa tema Acorn, tidak terbaca); (3) `confirm.jsx` dapat `confirmAction(message, {confirmLabel, tone})` untuk konfirmasi non-hapus (biru/hijau), `confirmDelete` tetap kompatibel. Khusus HSE: Setujui dan Done PTW minta konfirmasi; toast spesifik per aksi; error form tidak lagi dobel di halaman; due date hazard tidak boleh sebelum tanggal temuan (form + server, `assertHazardDueDate`); PIC hazard opsional untuk pelapor non-HSE (HSE tetap wajib). | Integrator (`app.jsx`), semua track (pesan validasi & toast), pemakai `confirm.jsx`
- 2026-12-10 | H | Atas permintaan user: ikon silang (`.btn-close`) semua popup jadi hitam di keadaan diam/hover/fokus (sebelumnya biru muda dari `--primary`/`--alternate` tema Acorn), ring fokus ikut hitam transparan. Semua teks abu dijadikan hitam: variabel tema Acorn `--body`, `--alternate`, `--muted`, `--dark`, `--muted-darker` ditimpa di `html:root[data-color]`; `--pcm-body` jadi #0f172a, `--pcm-muted` jadi #1e293b; warna abu tetap di `.btn-outline-secondary`, `.pcm-tabbar__item`, `.pcm-th-unit`, dll. diganti #0f172a; dua inline `#334155` di Engineering/BOM. Placeholder input sengaja tetap abu (#64748b) supaya beda dengan nilai terisi. | P (`main.css` token), Engineering (`EngineeringTab.jsx`, `BomSection.jsx`), semua role
- 2026-12-10 | H | Atas permintaan user ("tema Acorn jangan disisakan"): seluruh variabel warna `html[data-color=light-blue]` Acorn (--primary #1ea8e7, secondary/tertiary/quaternary cyan-teal, gradient, separator, background, danger/info/warning/success, light/dark, semua -rgb/-darker) ditimpa ke palet PCM di `html:root[data-color]` main.css. Ikon & fokus bawaan Bootstrap ikut diganti: chevron `.form-select` (#343a40), fokus input/select/checkbox (#86b7fe + ring biru #0d6efd), checkbox tercentang, ring fokus `.btn`/`.page-link`, accordion/switch. `.btn-close`: SVG stroke abu #475569 jadi hitam, hover #eef2ff (biru muda) dihapus: hanya ikon hitam tanpa kotak latar/ring di semua keadaan (hover/fokus cukup opacity .65). `.pcm-quick--locked` diberi warna teks (Chrome memberi tombol disabled GrayText). Diverifikasi dengan pemindaian warna terhitung di semua menu + popup akun HSE/Fabrication/Engineering. | P (`main.css` token), semua role
- 2026-12-10 | Q (dikerjakan `neil` atas permintaan user; `bangil` belum aktif sejak 9 Des 16:06) | Analisis scope QA/QC lapangan vs aplikasi di `docs/qaqc/ANALISIS_QAQC.md`. (1) D-8 (b): tabel baru `ndt_extents` (persen NDT per line; tanpa baris = 100%, perilaku lama), kolom baru `joints.ndt_selected` dan `joints.ndt_reason` (`RANDOM`, `PENALTY_1`, `PENALTY_2`, `FULL_LOT`) yang hanya diisi server (tidak ada di `$fillable`), migrasi `2026_12_10_120000`. Logika di `app/Services/NdtSamplingService.php`: lot = line + welder; joint bukan sampel lolos QC setelah VISUAL_OK bila lot diterima (target sampel terpenuhi dan semua sampel NDT_OK); NDT FAIL pada sampel menambah 2 penalti, lalu 2 lagi, lalu seluruh lot; pemeriksaan ulang hasil repair tidak memicu penalti. (2) `assertJointsPassedQc` (gate READY_FOR_TEST dan PASSED) memakai aturan ini; pesan error jadi "belum lolos QC". (3) API baru `GET /api/qc/ndt-plan`, `PUT /api/qc/ndt-extents`, `POST /api/qc/ndt-samples`, `PUT /api/qc/ndt-selection/{id}` (izin `inspection.view`/`inspection.write`). `/joints` menambah `ndt_percent` dan `ndt_required`. (4) Layar QA-QC: Antrian Inspeksi + panduan alur, tab Rencana NDT, tab Rekap Welder, info NDT di kolom Status QC. Test Package menghitung kesiapan "lolos QC" (joint baut VISUAL_OK dan joint bukan sampel ikut dihitung). Test `QcNdtSamplingTest`. Status joint, transisi, dan stepper tidak berubah. | bangil (Track Q: tinjau dan ambil alih), Engineering (persen NDT idealnya dari line list/piping class; sekarang diatur QC di Rencana NDT), P (D-9 s/d D-11 menunggu keputusan; Material Inspection masih di grup Material Control), Integrator: jalankan migrasi `2026_12_10_120000`
- 2026-12-11 | Q/P (dikerjakan `neil` atas permintaan user) | Sidebar QA/QC dirapikan. (1) Menu Fabrication (`construction_project_list`, `construction`, `construction_fill`, `erection`) diberi `ownerPerm: 'joint.write'`: hanya tampil untuk pelaksana Fabrication; PM dan superadmin tetap melihat. Aturan sama dipakai guard tab di `app.jsx` (`passesOwnerScope` diekspor dari `Sidebar.jsx`); link lama yang tidak boleh dibuka kini diarahkan ke tab utama role (`ROLE_DEFAULT_TABS`), bukan ke menu pertama. (2) `arrangeQaqcMenus`: untuk role tanpa `drawing.view`/`stock.view` yang punya `inspection.view`/`testpackage.view` (qaqc, testpackage), grup QA-QC Inspection berisi Project List, QA-QC Inspection, Test Package, Material Inspection; Material Standard dan Diameter & Thickness tampil di grup Referensi. Role lain tidak berubah. (3) D-11 (a): `testpackage.view` untuk `qaqc` (matriks `AccessCatalog.php` + migrasi `2026_12_11_090000`; `install()` tidak memberi izin lama ke role lama, jadi baris diisi langsung). Catatan: API `/test-packages` sejak awal sudah bisa dibaca pemegang `inspection.view`. (4) Detail joint QA-QC: bagian Data Fabrication (fit-up, pengelasan, repair) hanya baca; nilai contoh lama (OK, 3.2 mm, 37.5 derajat, WPS-01) diganti "-". Test `QcNdtSamplingTest::test_qaqc_reads_test_packages_but_cannot_change_them`. | P (`Sidebar.jsx`, `AccessCatalog.php`), integrator (`app.jsx`; jalankan migrasi `2026_12_11_090000`), bangil (Track Q: tinjau)
- 2026-12-11 | Engineering (dikerjakan `neil` atas permintaan user) | Isometric Drawing: tombol CAD/PDF (tabel) dan Open CAD/PDF File (detail drawing) kini membuka preview di modal, bukan mengunduh. Komponen baru `components/engineering/FilePreviewModal.jsx`; berkas diambil lewat `api.fetchFile` (`GET /drawings/{id}/file`, tanpa perubahan backend) lalu ditampilkan sebagai blob: PDF di iframe, JPG/PNG/WebP di `<img>`. Tipe lain (DWG, DXF, XLS, ZIP, HTML, ...) tetap diunduh dengan toast, supaya isinya tidak pernah dijalankan di origin aplikasi. Modal punya tombol Unduh dan Buka di Tab Baru; Esc menutup preview saja (handler Esc Engineering kini `preventDefault()` agar `modalEscape.js` tidak ikut menutup modal di bawahnya). CSP `SecurityHeadersMiddleware` ditambah `frame-src 'self' blob:` (tanpa ini iframe blob diblokir `default-src 'self'`); `test_s13_security_headers_are_present` mengecek direktif ini. | Pemilik S-13/`SecurityHeadersMiddleware` (tinjau `frame-src`), integrator
- 2026-12-11 | Engineering (dikerjakan `neil` atas permintaan user) | Modal detail Isometric Drawing diberi tab Ringkasan / Spool & Joint / Material (BOM) / Revisi & Dokumen. Endpoint baru `GET /api/drawings/{id}/detail` (`CrudController::drawingDetail`) mengumpulkan line service (via `line_no`), welding map (`drawing_id`), joint + inspeksi (via `drawing_no`, joint tanpa project ikut), ringkasan progres (fit-up/las/visual/NDT wajib D-8/uji/repair), BOM, Document Control, dan test package yang memuat joint drawing ini. Tiap bagian memakai `checkRead`/`scope` resource-nya sendiri; tanpa izin nilainya `null` (bukan 403), jadi tidak ada data yang melebar. `checkRead` dipecah menjadi `canRead` (perilaku sama). Kolom baru `drawings.scan_original_name` (migrasi `2026_12_11_053941`) diisi server dari nama berkas upload; input klien diabaikan. Frontend: `components/engineering/DrawingDetailTabs.jsx`, memakai `JointStatusChip`/`RepairChip` dari `construction/jointUi.jsx`. Test `DrawingDetailTest`. Catatan: role `engineer` hanya punya `drawing.view`, jadi progres dan status joint tidak tampil untuknya (PM melihat). | Integrator: jalankan migrasi `2026_12_11_053941`; J (pemakaian `jointUi.jsx`), Q (ringkasan NDT memakai `NdtSamplingService::isRequired`), P (keputusan apakah engineer boleh membaca progres joint)
- 2026-12-11 | Engineering (dikerjakan `neil` atas permintaan user) | Form Tambah/Ubah Drawing mendapat bagian 5 "Joint & Welding" mengikuti form kertas lapangan: per joint Spool + Joint No, Material Item A/B (Item, Spec, Size), Fit Up Date, Welding Joint (otomatis "ke-N dari M"), Type, Method, Welder Stamp, Welding Date. Endpoint `GET/PUT /api/drawings/{id}/joint-sheet` (izin `drawing.write`): satu transaksi, baris tak dikirim dihapus dengan aturan hapus Welding Map, material/identitas ke `welding_maps` lalu `syncWeldingMapToJoint`, sedangkan `fit_date`, `welding_process`, `welder`, `weld_date` ditulis ke `joints` (keputusan user: Engineer boleh mengisi). Welder & method wajib dari Master Parameter (`validateJointMasters`); joint yang sudah diinspeksi/diuji tidak boleh ganti welder (J-2); status joint tidak diubah. Baris baru mengisi `wps_no` kosong (default kolom 'WPS-01' adalah tebakan). `api.js`: error kini membawa `errors` per field. Test `DrawingJointSheetTest`. Line Number di bagian 1 kini hanya baca dan selalu dari master Line Service (Line Service jadi wajib). Welding Joint = Shop/Field (`welding_maps.location`, wajib, sinkron ke `joints.shop_field`/`erection_type`); Type juga wajib (server tidak lagi mengisi BW diam-diam). Component Type di bagian 4 tidak lagi default Pipe. Material A/B joint dipilih dari daftar bagian 4 (+Schedule; "+ Spec Baru" dari bagian 4/joint, `FitupSpecPicker`). Export Excel per isometrik `GET /api/drawings/{id}/excel` — dependency baru `phpoffice/phpspreadsheet` (composer.json/lock berubah, integrator perlu `composer install`). | P (perluasan hak tulis Engineer ke 4 kolom joint; matriks akses), J (kolom pelaksanaan joint kini bisa datang dari Engineering), integrator (`api.js`)
- 2026-12-14 | J/Engineering (dikerjakan `neil` atas permintaan user) | Form Tambah/Ubah Drawing: bagian 4 Material Specification (fitup_specs picker) dibuang; Joint & Welding jadi bagian 4 dengan kolom datar mengikuti form kertas (Item/Spec/Size/Schedule A dan B = dropdown master). `fitup_specs` drawing kini diturunkan dari Material A/B joint saat simpan. Ikon "+" di kartu joint menambah langsung ke Master Material (`POST /material-standards`, `material_group` wajib) dan Master Diameter (`POST /pipe-standards`) dengan izin `drawing.write` yang sudah ada. | Engineering (Master Material/Diameter bertambah dari form iso)
- 2026-12-14 | J + Q (D-9 b, diputuskan user) | Fit-up OK sekarang lewat QA/QC: endpoint baru `POST /api/joints/{id}/fitup-approval` (izin `inspection.write`, joint harus ISSUED + Fit Up Date terisi, inspector dari master `qc_inspector`; APPROVED -> status FITUP_OK, REJECTED -> status tetap + alasan wajib). Migrasi `2026_12_14_100000` menambah `joints.fitup_qc_status`, `joints.fitup_qc_note`. `allowed_transitions` tidak lagi menawarkan ISSUED -> FITUP_OK ke Fabrication. `fitup_inspector`/`fitup_inspection_date` tidak bisa diubah lewat `PUT /joints` (422). Welder & Welding Date ditolak (422) di `PUT /joints`, `POST /joints`, dan joint sheet iso sampai fit-up disetujui (REPAIR dihitung sudah fit-up). QA/QC dapat sub-tab "Persetujuan Fit-up"; checklist Fabrication menampilkan inspector QC hanya-baca. | Integrator: jalankan migrasi. Q: alur fit-up kini milik QC. Fabrication: tidak bisa menyatakan FITUP_OK sendiri.
- 2026-12-14 | J/Engineering | Laporan project per ISO: `GET /api/projects/{id}/iso-report` (JSON) dan `/iso-report/excel` (revisi: tanpa filter server; JSON = ISO dengan joint anaknya; Excel sheet "Laporan ISO" 1 baris/joint + AutoFilter dan sheet "Gambar ISO" berisi gambar ISO dari berkas PDF hal. 1/JPG/PNG — butuh `pdftoppm` (poppler-utils) di server untuk PDF), hak baca = `checkRead('drawings')`. Tombol "Laporan Project" di Isometric Drawing. Kolom Link Excel = `/#engineering?drawing=ID`. `app.jsx` (file panas): hash kini boleh membawa `?drawing=ID`; id diingat di sessionStorage dan dibuka setelah login bila akun punya `drawing.view` (role tanpa menu Engineering tetap ke halaman rumahnya). | Integrator (`app.jsx`), P (catatan: layout 390 px sudah meluber sebelum perubahan ini, sidebar tidak tertutup di mobile)
- 2026-12-14 | Engineering (dikerjakan `neil` atas permintaan user) | Form Tambah/Ubah Drawing: Line Service bisa diketik manual (menggantikan aturan 11 Des "Line Service wajib dari master"). Line No baru + Service Name wajib dikirim dengan `create_line_service=1` di `POST/PUT /api/drawings`; server menambahkannya ke `line_services` (project drawing, departemen drawing) dalam transaksi simpan drawing, tanpa menggandakan Line No yang sudah ada di project, dan butuh izin create `line-services` (`drawing.write`). Kolom lain dilengkapi di menu Line Service. Test `DrawingLineServiceTest`. | Engineering (Master Line Service bertambah dari form iso)
- 2026-12-14 | Engineering (dikerjakan `neil` atas permintaan user) | Form Tambah/Ubah Drawing: Plant Area dan Distribution Target yang diketik manual ikut masuk master Parameter (`system_parameters` kategori `plant_area` / `distribution_target`) saat drawing disimpan, lewat flag `create_plant_area` / `create_distribution_target` di `POST/PUT /api/drawings`. Nama yang sama (abaikan huruf besar/kecil) tidak digandakan; kode dibuat otomatis dari nama, urutan = terakhir + 1. Ini memperluas hak tambah master Parameter (biasanya `project.create`) ke pemegang `drawing.write`, khusus dua kategori ini dan hanya nama. HSE memakai daftar Plant Area yang sama. | P (matriks akses master Parameter), H (daftar Plant Area bisa bertambah dari Engineering)
- 2026-12-14 | Semua track (dikerjakan `neil` atas permintaan user) | Kolom Aksi semua tabel: tombol teks Ubah/Edit/Hapus diganti ikon pensil/tong sampah dari komponen bersama `components/ActionIcons.jsx` (`EditAction`, `DeleteAction`, `ActionGroup`; CSS `.pcm-icon-action*` di `main.css`). Sel Aksi = `text-center text-nowrap pcm-action-cell`, header Aksi rata tengah, `RowActions` HSE memakai kelas yang sama. Perilaku onClick/izin tidak berubah; tombol teks lain (Detail, Dokumen, Password, Tanggapi, Verifikasi, Done, Jadwal) tetap teks. File tersentuh: Admin, Engineering (BOM/BOQ/DocControl/LineService/MaterialStandard/WeldingMap), Fabrication, FieldErection, HSE (Log/Ops/Permit/Hazard/Shared), Material (Receiving/Inspection/Storing/Issuing), PM (BoqContract/BudgetCost/Milestone), QaqcTab, TestPackageTab. | Semua track: saat merge, pakai `EditAction`/`DeleteAction` untuk tombol baris baru
- 2026-12-15 | Engineering (dikerjakan `neil` atas permintaan user) | Form Tambah/Edit Drawing bagian 4: Tambah Joint otomatis memakai spool joint terakhir (atau spool pertama) dan Joint No = nomor terbesar di spool itu + 1 (termasuk joint tersimpan); kolom Joint No read-only; judul kartu `SP-01 J-01` menggantikan `Joint 1`. Hanya frontend (`DrawingJointSheet.jsx`) | -
- 2026-12-15 | Engineering (dikerjakan `neil` atas permintaan user) | Excel Laporan Project dirombak: satu sheet `ISO Report` berbahasa Inggris, nama file `ISO_Report_<job>_<tgl>.xlsx`; kolom Rev/Line Service/Area/Gambar dan sheet gambar dihapus (`DrawingImageRenderer` dihapus); outline 3 tingkat ISO > spool > joint, tiap baris menulis Drawing No/Sheet (`1 of 5`)/Line Number/Spool; Connection `Pipe - Elbow` (field JSON `connection` juga berubah dari `↔`). Kolom PDF = link bertanda tangan 30 hari ke route publik baru `GET /api/drawings/{id}/file/signed` (`signed:relative`, inline hanya pdf/png/jpg/jpeg/webp, jenis lain diunduh) | Semua role yang mengunduh laporan; integrator: route tanpa auth baru
- 2026-12-15 | Engineering + J (dikerjakan `neil` atas permintaan user) | Detail isometrik, form Edit, dan laporan kini membaca joint yang sama: `GET /drawings/{id}/joint-sheet` ikut mengirim joint tanpa welding map (`id` null + `joint_id`); `PUT` menerima `joint_id` (welding map baru menempel ke joint itu, WPS/status dipertahankan, `project_id` kosong diisi) dan `removed_joint_ids` (hanya joint belum dikerjakan yang boleh dihapus; joint yang tidak disebut dibiarkan). `/drawings/{id}/detail` menambah `actual` {spools, joints, dia_inch} untuk Ringkasan. Joint tanpa project diabaikan bila nomor drawing dipakai project lain (detail, form, laporan) | J/Fabrication: joint buatan Fabrication akan mendapat welding map saat drawing-nya disimpan Engineering
- 2026-12-15 | Engineering + Admin (dikerjakan `neil` atas permintaan user) | Estimasi spool/joint dihapus dari form drawing (bagian 3 tinggal CAD/PDF File); Spool di kartu joint diketik (dinormalisasi `3`→`SP-03`, saran dari spool yang dipakai). `PUT /drawings/{id}/joint-sheet` kini menghitung ulang `total_spools`, `total_joints`, `total_dia_inch`, dan `spool_data` drawing dari joint nyata; form tidak lagi mengirim field itu. Welding Map: Spool/Joint No jadi isian bebas (tanpa batas `joints_count`). Material item Flange dan Valve menampilkan Class di samping Schedule (Schedule tetap): master Parameter baru `flange_class` (seed Class 150–2500), kolom baru `welding_maps.mat_a_class`/`mat_b_class`, divalidasi server dan dikosongkan bila item bukan Flange | Semua layar yang membaca `total_joints`/`spool_data`: kini angka aktual
- 2026-12-15 | Engineering (dikerjakan `neil` atas permintaan user) | Nomor joint berlanjut satu drawing, tidak mulai lagi per spool (SP-01 J-01, J-02, SP-02 J-03): form drawing dan Welding Map memberi nomor terbesar di drawing + 1; ganti spool tidak mengubah nomor. Server tetap hanya menolak nomor ganda dalam spool yang sama (data lama per-spool tetap bisa disimpan). Hanya frontend | -
- 2026-12-15 | Q + J + Engineering (dikerjakan `neil` atas permintaan user) | Alur QC baru: QA/QC memeriksa **sebelum las** langsung (tanpa menunggu ISSUED / Fit Up Date) dan **sesudah las** lewat lembar QC per isometrik: `GET/PUT /api/drawings/{id}/qc-sheet` (baca: `inspection.view`, tulis: `inspection.write`, satu transaksi). Sebelum las: Welder Stamp, Welding Type (`joint_type`, ikut ke welding map), Method, Inspector, tanggal, Setujui/Tolak; disetujui = `FITUP_OK` dan tanggal periksa jadi `fit_date`. Sesudah las: Visual lalu NDT RT/**MT** (jenis baru)/PT/UT/PMI dengan nomor laporan otomatis dan inspector bisa dipilih; logika status inspeksi dipindah ke `createJointInspection()` (dipakai juga `POST /inspections`). `welder` dan `welding_process` kini hanya lewat lembar QC: `PUT/POST /joints` menolak perubahan (422), form Engineer tidak lagi menyimpan Fit Up Date/Method/Welder/Welding Date (tampil baca-saja). UI: QA-QC tab baru "Pemeriksaan per ISO" (`QcIsoList`, `QcIsoSheet`), tab Persetujuan Fit-up dan `QcFitupApproval.jsx` dihapus (endpoint `POST /joints/{id}/fitup-approval` tetap ada); Fabrication Shop hanya menampilkan joint yang sudah disetujui QC, Welder/Method/Fit-Up tampil baca-saja; nomor joint lapangan baru berlanjut per drawing; label joint `SP-01 J-03` di QA-QC & Fabrication. CSS baru `.pcm-qc-*` di `main.css`. Test baru `QcSheetTest`; `JointFitupApprovalTest`, `JointTrackTest`, `PcmContractTest::test_joint_quality_status_only_comes_from_inspections`, `DrawingJointSheetTest` disesuaikan | Q (alur & UI QA-QC berubah), J (Fabrication tidak lagi mengisi welder/method/fit-up), P (`main.css`, `ProjectReportSection` NDT_KINDS + MT), integrator: tidak ada migrasi
- 2026-12-17 | Engineering (dikerjakan `neil` atas permintaan user) | (1) Kolom **Sheet** di tabel Isometric Drawing ("1 of 5", format sama dengan Excel; kosong "-"). (2) `CrudController.php` (file panas): total spool/joint/dia-inch drawing kini dihitung ulang dari joint nyata setiap joint atau welding map dibuat, diubah, atau dihapus di luar form isometrik (`syncDrawingTotalsByIds`, `drawingIdsOfJointRecord`, `syncAllDrawingTotals`); hapus joint kini dalam transaksi. Sebelumnya `drawings.total_joints` bisa berisi estimasi lama (contoh lokal: Engineering 131 vs joint nyata 25). (3) Migrasi `2026_12_17_015655` menghitung ulang semua drawing sekali (tidak bisa di-rollback, angka estimasi lama hilang). Test `JointTrackTest::test_drawing_joint_total_follows_real_joints_not_the_old_estimate`. | Integrator: jalankan migrasi `2026_12_17_015655`
- 2026-12-17 | Q (dikerjakan `neil` atas permintaan user) | QA-QC dirombak jadi dua tahap, satu menu sidebar per tahap: **Initial Check** (`qaqc`: Welder Stamp, Welding Type, Welding Method, Date, Setujui/Tolak per joint) dan **Post-Weld Test** (`qaqc_test`: Visual, RT, UT, PT, MT, PMI masing-masing Date & Result, satu joint bisa beberapa jenis). Menu lama **Status Joint** (Catat QC per joint), **Log Laporan (LPG)**, **Rencana NDT**, **Rekap Welder** dihapus; `QcNdtPlan.jsx`, `QcWelderSummary.jsx`, `QcWorkQueue.jsx` dihapus, `QaqcTab.jsx` tinggal dua tahap. Endpoint server (`/inspections`, `/qc-ndt/*`) tidak diubah: persen NDT tersimpan tetap berlaku, tapi tidak bisa diubah dari UI. `PUT /drawings/{id}/qc-sheet`: `rows.*.ndt` kini **list** per jenis (`[{kind,result,date,inspector}]`, kind unik), respons baris menambah `ndt_tests` per jenis; urutan baris = form isometrik Engineering (spool, lalu nomor joint). Laporan Project (JSON + Excel): kolom per jenis RT/UT/PT/MT/PMI (`ndt_{jenis}_result/date/report`, field lama `ndt_kind/ndt_result/ndt_date/ndt_report` dihapus), totals + baris QC (NDT OK, NDT required, fit-up rejected, repair/open). UI: QA-QC wajib pilih project (ProjectGuard), header kartu gaya Engineering, progres langsung berubah setelah simpan (patch dari respons, reload jalan di belakang), Inspector QC otomatis bila master hanya 1, spinner, pagination selalu tampil. `main.css` (milik P): blok `.pcm-qc-iso/-count/-tab/-card/-material/-result` lama dihapus; ditambah `.pcm-qc-sticky`, `.pcm-qc-test-table`, `.pcm-qc-date`, tombol `.pcm-qc-choice__item` tanpa transisi. Test `QcSheetTest` (NDT per jenis, urutan form), `ProjectIsoReportTest`. | P (`main.css`, `Sidebar.jsx`), Integrator (`app.jsx` QAQC_VIEWS; tanpa migrasi baru), bangil (Track Q: tinjau)
- 2026-12-17 | Q (dikerjakan `neil` atas permintaan user) | Menu baru **Welder List** (`qaqc_welders`, izin `inspection.view`, komponen `qaqc/QcWelderList.jsx`): QA/QC melihat welder terdaftar (stamp, keterangan, status) dan bisa mendaftarkan welder baru. `CrudController.php` (file panas): `checkWrite` mengizinkan `inspection.write` **hanya POST** `system-parameters` dengan `category=welder`; ubah/hapus/kategori lain tetap `project.*`. Stamp welder wajib unik (tanpa beda huruf besar/kecil, `validateWelderStampUnique`, berlaku juga untuk admin). `ConstructionChecklist.jsx`: `clearJointMasterCache()` dipanggil setelah simpan di Welder List dan Master Parameter supaya pilihan baru langsung muncul di Initial Check. Test `QcWelderListTest`. | P (`Sidebar.jsx` menu + OPERATIONAL_MENU_IDS + DEPARTMENT_MENUS.QAQC), Integrator (`app.jsx` render `QcWelderList`; tanpa migrasi), bangil (Track Q: tinjau)
- 2026-12-17 | Q (dikerjakan `neil` atas permintaan user) | Menu baru **Inspector List** (`qaqc_inspectors`, izin `inspection.view`): sama dengan Welder List untuk master `qc_inspector`. Kedua menu kini satu komponen `qaqc/QcPeopleList.jsx` (prop `category`; `QcWelderList.jsx` dihapus). `CrudController.php` (file panas): `QC_PEOPLE_CATEGORIES = ['welder','qc_inspector']`; `inspection.write` boleh POST kedua kategori itu saja; nama unik per kategori (`validateQcPeopleUnique`, menggantikan `validateWelderStampUnique`); PHPDoc `storageLocationRules` yang sempat tergeser dikembalikan. Test `QcPeopleListTest` (ganti nama dari `QcWelderListTest`). | P (`Sidebar.jsx`), Integrator (`app.jsx`; tanpa migrasi), bangil (Track Q: tinjau)
- 2026-12-17 | Q (dikerjakan `neil` atas permintaan user) | Menu baru **WPS List** (`qaqc_wps`): QA/QC melihat dan mendaftarkan WPS dengan **form standar** (No. WPS*, Revisi, Proses Las* dari master, No. PQR, Base Metal P-No, Filler AWS, Tebal min/maks mm, Posisi 1G–6G/ALL, Preheat min °C, PWHT). **Migrasi baru `2026_12_17_083747`**: kolom JSON `system_parameters.details` (nullable, bisa rollback). `SystemParameter`: cast `details`, hanya kunci `WPS_DETAIL_KEYS` disimpan, `description` WPS disusun otomatis ("Rev 0 · GTAW · P-No 1") supaya dropdown WPS lain tetap informatif. `CrudController.php` (file panas): `QC_ADDABLE_MASTER_CATEGORIES = welder, qc_inspector, wps`; `validateQcMasterInput` (nama unik per kategori + aturan details WPS; QA/QC wajib details, admin tidak). Ketiga daftar kini satu komponen `qaqc/QcMasterList.jsx` berbasis konfigurasi (`QcPeopleList.jsx` dihapus); `app.jsx` `QC_MASTER_LISTS`. Placeholder memakai gaya instruksi Engineering ("Isi ...", "Pilih ..."), bukan contoh isian. Test `QcMasterListTest` (ganti nama dari `QcPeopleListTest`). | Integrator: jalankan migrasi `2026_12_17_083747`; P (`Sidebar.jsx`); bangil (Track Q: tinjau)
- 2026-12-17 | Q (dikerjakan `neil` atas permintaan user) | Menu baru **Filler List** (`qaqc_fillers`): QA/QC melihat dan menambah filler = Material Standard kategori **Consumable** (sumber yang sama untuk pilihan Filler Material joint dan Material Receiving/Storing/Issuing). Form: Kode Filler*, Spesifikasi AWS*, Material Group* (5 grup sama dengan Engineering), Range Diameter, Keterangan. `CrudController.php` (file panas): `checkWrite` mengizinkan `inspection.write` hanya POST `material-standards` kategori Consumable; ubah/hapus/kategori lain tetap `drawing.write`. `validateFillerInput` (kode unik dengan pesan, spesifikasi & material group wajib) berlaku untuk semua Consumable, termasuk dari Engineering. `fillerPayloadFromQc` memaksa pola filler AWS bawaan (source AWS, rating/class N/A) untuk pembuat tanpa `drawing.write`. `ConstructionChecklist.jsx`: `clearFillerMaterialCache()`. `QcMasterList` kini menerima prop `list` (bukan `category`) dan bisa membaca endpoint lain. Tanpa migrasi. Test `QcMasterListTest::test_qaqc_registers_a_filler_material_for_material_and_joints`. | ENG (pemilik Material Standard: tinjau aturan Consumable), P (`Sidebar.jsx`), bangil (Track Q: tinjau)
- 2026-12-17 | Q + M (dikerjakan `neil` atas permintaan user) | (1) Menu **Test Package** dan **Material Inspection** dihapus dari QA/QC. **Migrasi baru `2026_12_17_085351`**: cabut `testpackage.view`, `material_inspection.view`, `material_inspection.write` dari role `qaqc`; beri `material_inspection.write` ke role `material` (inspeksi material yang membuka stok dari receiving kini dikerjakan Material sendiri). Menggantikan D-11 (a). `AccessCatalog` ikut diubah (grup izin `material_inspection.write` = material). Test diubah: `PcmContractTest` (5 tes inspeksi material memakai akun material; `material_flow` kini memastikan QA/QC ditolak), `QcNdtSamplingTest::test_qaqc_no_longer_has_the_test_package_menu_or_write_access`. (2) Superadmin: Welder/Inspector/WPS/Filler List tampil di menu admin grup **Master QA/QC** (`QC_MASTER_MENU_IDS`), bukan menu operasional lagi (dikeluarkan dari `OPERATIONAL_MENU_IDS` dan `DEPARTMENT_MENUS.QAQC`). (3) Form tambah di keempat daftar kini **popup** (modal, Esc/klik luar menutup, error di dalam popup). | Integrator: jalankan migrasi `2026_12_17_085351`; M (tinjau: inspeksi material kini milik Material); P (`Sidebar.jsx`); pemilik Test Package (tinjau D-11)
- 2026-12-17 | J + Q (dikerjakan `neil` atas permintaan user) | **Fabrication dirombak mengikuti pola Engineering/QA-QC.** Ketiga menu (Shop, Fill, Field Erection) kini satu komponen `construction/FabricationWorkspace.jsx` (mode `shop`/`fill`/`erection`): kartu project putih + angka (Joints, Menunggu QC, Siap Las, Repair, Selesai), **daftar ISO** dengan progres (`FabricationIsoList`, ISO yang belum terdaftar di Engineering tetap tampil bertanda), lalu **daftar joint** dengan filter ISO, Spool, Tahap, pencarian, dan pagination 15 baris (`FabricationJointTable`). Joint belum disetujui Initial Check tampil sebagai "Menunggu QC" tanpa tombol ubah (Shop, Fill, dan Erection sama). Popup kerja `JointWorkModal`: data QA/QC (Welder, Method, **WPS**, Type, Inspector, Fit-up, checklist lama) hanya baca; Fabrication mengisi Tanggal Pengelasan, Filler, Preheat, Interpass, Remarks, dan Repair (Jenis Defect kini hanya baca); tombol **Simpan & Selesai Las** (status WELDED, wajib Tanggal Pengelasan; dari REPAIR wajib Metode + Tanggal Repair) menggantikan dropdown status. `AddFieldJointModal` (pindahan form Tambah Joint). `FabricationTab.jsx`, `FieldErectionTab.jsx`, `ConstructionLayout.jsx` dihapus; `ConstructionChecklist.jsx` dirampingkan (sisa: format, CSV + kolom WPS, master/filler cache, `MasterSelect`); `jointUi.jsx` membuang toolbar/filter lama, `JointModal` menerima `footer`. **WPS pindah ke QA/QC**: kolom WPS di Initial Check (`QcIsoSheet`), `PUT /drawings/{id}/qc-sheet` menerima `rows.*.pre.wps` (opsional, divalidasi master, kunci tidak dikirim = WPS lama tetap), `qcSheetRows` mengirim `wps`. `PUT /joints` tetap menerima `wps` (UI Fabrication saja yang hanya baca). `Sidebar.jsx` (file panas): `arrangeFabricationMenus` (role Fabrication: grup Fabrication lalu Referensi). `app.jsx` (file panas): tiga blok Fabrication memakai `FabricationWorkspace`. Tanpa migrasi. Test `QcSheetTest::test_qc_sets_the_wps_in_initial_check`. | Q (Initial Check bertambah kolom WPS), P (`Sidebar.jsx`, `app.jsx`), integrator: tanpa migrasi
- 2026-12-18 | J (dikerjakan `neil` atas permintaan user) | **Fabrication Shop/Fill/Erection: tabel ringkas + Laporan Project.** `FabricationJointTable` satu baris per joint (Joint, ISO bila Semua ISO, Komponen, Welder, Tahap, Aksi); klik baris membuka panel detail (Joint, Data QA/QC, Pengelasan, Repair). Tombol kembali jadi breadcrumb `Daftar ISO / <ISO>`. Popup `JointWorkModal` dipadatkan (data QA/QC satu baris, 4 isian las satu baris) dan `JointModal` kini `modal-dialog-scrollable`. **Export CSV diganti Laporan Project** (`GET /projects/{id}/iso-report/excel`, sama dengan Engineering dan QA/QC); `ProjectIsoReport`/`ProjectIsoExcelExport` menambah kolom Work Type, Filler, Preheat, Interpass, Fabrication Remarks, Repair Method, Repair Date (ikut tampil di laporan Engineering dan QA/QC). `downloadConstructionCsv`/`constructionExportRows`/`repairStatusOf` dihapus (tak dipakai lagi). Tanpa migrasi. Test `ProjectIsoReportTest::test_fabrication_downloads_report_with_its_welding_data`. | E, Q (kolom baru di Laporan Project)
- 2026-12-18 | J + E (dikerjakan `neil` atas permintaan user, opsi A) | **Nomor drawing boleh sama dalam satu project bila Sheet berbeda.** Migrasi `2026_12_18_044516_allow_same_drawing_number_per_sheet`: `drawings.sheet_key` (kolom turunan, "Sheet 1 of 2" = "1 of 2") + unique `drawings_project_drawing_sheet_unique` (project, drawing_no, sheet_key) menggantikan `drawings_project_drawing_unique`; **`joints.drawing_id`** (FK tanpa aksi hapus, diisi dari project + drawing_no) + kolom turunan `drawing_ref` + unique `joints_identity_sheet_unique` (project, drawing_no, drawing_ref, spool_key, seq) menggantikan `joints_identity_unique`. Server: `assertDrawingUnique` per sheet; `whereJointOfDrawing` memakai `drawing_id` (joint lama tanpa drawing_id hanya diakui bila nomornya dipakai satu sheet); `POST/PUT /joints` menerima `drawing_id` dan menolak nomor bersheet ganda tanpa `drawing_id` (422 `drawing_id`); welding map menyalin `drawing_id` ke joint (`withWeldingMapDrawing`, `jointOfWeldingMap`); `ProjectIsoReport` mencocokkan joint lewat drawing_id. UI: Engineering tidak lagi menambah akhiran `-SHT2` saat membuat sheet 2..N dan saran nomor tanpa `-SHT1`; helper `components/drawingRef.js` (`jointDrawingResolver`, `drawingLabel`) dipakai QA/QC (`QcIsoList`, `QaqcTab`), Fabrication (kunci ISO `d:<id>`), Tambah Joint Fill/Erection (pilih ISO per sheet), Welding Map (grup per sheet, tanpa fallback nama bila ada drawing_id), pilihan drawing BOM dan Material Issuing (label + Sheet). Document Control masih teks bebas nomor drawing (tidak diubah). Test `DrawingSheetTest` (3). | E (form drawing, Welding Map, BOM), M (label Material Issuing), Q (`QcIsoList`), integrator: **migrasi baru, backup DB dulu**
- 2026-12-18 | J (dikerjakan `neil` atas permintaan user) | **Detail joint Fabrication pindah ke popup.** Klik baris joint (Shop/Fill/Erection) membuka `JointWorkModal` berisi bagian JOINT (ISO + Sheet, Komponen, Spec/Size, Type, Line/Jenis Pekerjaan, Tahap), Data QA/QC, Pengelasan, Repair; panel detail di bawah baris dihapus. Joint Menunggu QC atau user tanpa `joint.write` membuka popup yang sama dalam mode baca (tombol Tutup saja). `JointModal` (juga Tambah Joint) kini `modal-xl` 1140px / 92vw, header `h4 py-3 px-4`, body `p-4`, sama dengan popup Engineering. Tanpa migrasi, tanpa perubahan server. | -
- 2026-12-18 | J (dikerjakan `neil` atas permintaan user) | **Detail joint Fabrication mengikuti pola detail isometrik Engineering.** Klik baris membuka `construction/JointDetailModal.jsx` (hanya baca): judul "Joint Specifications: <joint>", tab Ringkasan / Pengelasan / Hasil Test (inspeksi Visual-NDT dari relasi `inspections`) / Repair, kartu `pcm-spec`; tombol footer "Isi Pengelasan" (atau Isi Repair/Isi Pemasangan) membuka `JointWorkModal` yang kini hanya form isian (judul "Isi Pengelasan: <joint>", ringkasan data QA/QC satu baris). Ikon ubah di tabel langsung membuka form. Joint Menunggu QC / tanpa `joint.write`: detail dengan tombol Tutup. `useEscapeToClose` diekspor dari `jointUi.jsx`. Tanpa perubahan server. | -

### Temuan uji alur ujung ke ujung (9 Des 2026, branch `gabby` setelah merge `main`)

Cara uji: agent browser login per role, urutan PM, Engineer, Material, Fabrication, QA/QC, Test Package, pada project baru `UJI01`. Server lokal `php artisan serve` (PHP 8.4, DB `pcm_dashboard`).

> **Untuk agent yang mengerjakan:** kerjakan hanya baris milik track-mu. Reproduksi dulu sebelum memperbaiki. Gejala yang ditandai **(cek server)** bisa jadi bukan bug: `php artisan serve` hanya melayani satu request sekaligus dan aplikasi polling tiap 30 detik. Ulangi di Laragon/Apache atau `PHP_CLI_SERVER_WORKERS=4` sebelum mengubah kode. Setelah selesai, ubah `[ ]` jadi `[x]` dan tulis commit-nya.

| # | Prioritas | Track | Temuan | Bukti / cara reproduksi |
|---|---|---|---|---|
| E-01 | Tinggi | M | [x] (radit: pemegang `stock.write` kini bisa "+ Tambah vendor" dari form Receiving, `POST /api/material-masters/vendors`; penyebab di DB uji: seeder `SystemParameterSeeder` belum dijalankan) Material Receiving tidak bisa disimpan: dropdown Vendor kosong dan role material tidak bisa membuat vendor. Storing, Inspeksi material, dan Issuing jadi tidak bisa diuji | Login `material`, Receiving, `GET /api/material-masters/vendors` → `[]` |
| E-02 | Tinggi | J (welding map ada di Engineering, koordinasi dengan pemilik `EngineeringTab`) | [x] (radit: form memilih nomor joint bebas pertama, nomor terpakai ditandai "sudah ada"; cek duplikat di server sudah dari J) Welding Map tidak bisa menambah joint kedua pada drawing yang sama: dropdown Joint No selalu kembali ke `J-01` saat blur atau ganti spool. Simpan → 422 duplikat dengan pesan salah "Referensi data tidak valid atau masih digunakan oleh data lain", dan UI tidak menampilkan error (stuck "Saving...") | Login `engineer`, drawing baru, tambah joint J-01, lalu tambah joint kedua |
| E-03 | Tinggi | P | [x] (radit: tidak tereproduksi di Laragon/php -S, API < 1 dtk; kemungkinan `php artisan serve` satu proses. Project List Material kini memuat sendiri) Project List kosong ("Belum ada proyek" / "Loading project list") untuk PM, Engineer, Material, padahal `GET /api/projects` 200 berisi project. **(cek server)** | Login `manager`, menu Project List |
| E-04 | Tinggi | P | [x] (radit: tidak tereproduksi, API < 1 dtk; lihat catatan server di bawah) Modal simpan stuck "Menyimpan..." dan list tidak refresh walau API 201: Budget, Daily Progress, buat Project. Milestone tidak pernah dapat response. Risiko simpan ganda. **(cek server)** | Login `manager`, tambah budget/daily progress/milestone |
| E-05 | Tinggi | P (P-9, Stage 3) | [x] (radit: 403 kini memakai label izin, tanpa kode, exception, atau trace; `APP_DEBUG=false` tetap wajib di produksi) Response error 403 memuat `exception`, path file `vendor\...`, dan kode izin (`stock.view`, `material_inspection.view`). Pastikan `APP_DEBUG=false` di produksi dan pesan 403 tanpa kode izin (P-12) | Login `engineer`, `GET /api/stock` |
| E-06 | Sedang | P | [x] (radit: tidak tereproduksi, logout 200 dalam 0,3 dtk) Logout tidak berfungsi: `POST /api/logout` menggantung, UI tetap login. **(cek server)** | Klik LOGOUT |
| E-07 | Sedang | P | [x] (radit: tidak tereproduksi, `project-milestones` 200 dalam 0,3 dtk) Halaman Project Milestone tidak selesai memuat (semua tab "Memuat...", Baseline 0). **(cek server)** | Login `manager`, Milestone |
| E-08 | Sedang | J / Q | [x] (radit: kode sudah menutup modal lalu muat ulang; terasa macet karena muat ulang penuh di server satu proses) List tidak refresh setelah simpan: status joint (Fabrication), daftar QC, detail test package (modal stuck "Memproses...", badge lama) | Ubah status joint, lalu lihat tabel |
| E-09 | Sedang | Q | [x] (radit: KPI QA/QC dihitung dari joint dan laporan project terpilih) KPI QA/QC "Visual QC Passed 25" padahal project UJI01 hanya punya 1 laporan visual; KPI tidak difilter `project_id` | Login `qaqc`, pilih UJI01 |
| E-10 | Sedang | Q | [x] (radit: sudah benar setelah merge Q; tes kini memeriksa `status` di response) `PUT` test package `status=PASSED` dibalas `status: "TESTED"`; label UI benar setelah reload, kontrak API tidak konsisten (bagian 4.3) | Login `testpackage`, paket TEST_IN_PROGRESS → PASSED |
| E-11 | Sedang | J (D-2) | [ ] Joint bisa naik ke RECEIVED tanpa ada Material Receiving. Tunggu keputusan D-2 | Login `construction`, joint PLANNED → RECEIVED |
| E-12 | Sedang | Q | [x] (radit: pratinjau nomor memakai project milik joint, job_no lalu code, sama dengan server) Nomor laporan di form QC tampil `QC-JOB-...` tetapi yang tersimpan `QC-UJI01-...`; nomor dibuat server, form jangan menampilkan nomor tebakan (Q-5) | Login `qaqc`, buat inspeksi |
| E-13 | Rendah | Q | [x] (radit: tekanan uji wajib sebelum READY_FOR_TEST di server; tombol Siap Uji/Mulai Uji nonaktif dengan alasan) Tekanan uji test package boleh kosong (tersimpan null). Tombol "Siap Uji" aktif walau syarat blind belum terpenuhi (server menolak dengan pesan benar) | Buat paket tanpa tekanan |
| E-14 | Rendah | P | [x] (radit: angka contoh budget dikosongkan; template jadwal milestone per role dibiarkan karena fitur) Form budget terisi contoh (BUD-01, 10jt/5jt/5jt, total 20jt); form milestone terisi contoh (M-01, 30 hari, "Briefing pagi..."). Sama dengan P-5 | Tambah budget / milestone |
| E-15 | Rendah | Q | [x] (radit: inspector default = nama akun login, bukan "QC Inspector"; form test package hanya Hydro/60 menit/hari ini) Form QC (report no, inspector "QA/QC") dan test package (pekerjaan contoh) terisi teks bawaan | Buka form baru |
| E-16 | Rendah | P | [x] (radit: dicek di kode, penyebut = jumlah paket project terpilih (`scopedTestPackages`) setelah P-1) Laporan menampilkan "Test Package Hydrotest 0 / 1" saat belum ada paket; cek asal penyebut | Login `manager`, Laporan, project UJI01 |
| E-17 | Rendah | Engineering (pemilik `EngineeringTab`, belum ada di tabel track) | [x] (radit: tombol, judul modal, pesan, placeholder Engineering diterjemahkan; istilah teknis piping tetap) Teks Inggris di Engineering: "Add Drawing", "Save Drawing", "Cancel", "Update Drawing", "No drawings in this project folder yet", "Loading Welding Map data...", "Add New Joint Mapping", "Save Joint Mapping", "Back to Project List Directory", "Add BOQ Item", "Export MTO (CSV)" | Login `engineer` |
| E-18 | Rendah | M | [x] (radit: berat dihitung dari panjang pipa welding map; joint tanpa panjang tampil "- (panjang pipa belum diisi)") BOQ menampilkan berat 0.0 kg untuk Flange CS 1"; kemungkinan berat master kosong | Engineer, BOQ, Sync from Welding Map |
| E-19 | Rendah | P | [x] (radit: ikon tutup memakai font ikon Acorn, tampil normal di uji; `user_id` milestone diambil dari akun yang dipilih, bukan hardcode) Ikon tutup modal Budget tampil sebagai kotak (glyph hilang). Payload milestone mengirim `user_id = 1`, cek apakah hardcode | Modal Budget |

Belum teruji: Storing, Inspeksi material, Issuing (terblokir E-01); FAIL → REPAIR (terblokir E-02); alur HSE tidak termasuk uji ini.
> **Catatan server uji (radit, 9 Des):** di Windows, `php artisan serve` hanya melayani satu permintaan sekaligus (`PHP_CLI_SERVER_WORKERS` tidak didukung di Windows). Aplikasi memuat banyak data paralel saat login dan setelah simpan, sehingga tampak macet (E-03, E-04, E-06, E-07, E-08). Untuk uji alur pakai Apache/Nginx Laragon (virtual host ke `pcm-backend/public`).
