# Analisis Scope QA/QC: Lapangan vs PCM Dashboard

Disusun: 2026-12-10 (branch `neil`, setelah merge `origin/main` 87ebdc1).
Tujuan: menyamakan pemahaman tim tentang kerja QA/QC piping, membandingkannya dengan
yang sudah ada di aplikasi, lalu menyepakati apa yang dikerjakan dan oleh track mana.

Status 2026-12-11: D-8 (b) dan D-11 (a) diputuskan user. Fase 1, Fase 2, dan Fase 3
(sidebar QA/QC) sudah dikerjakan di branch `neil` (lihat bagian 9). D-9 dan D-10 masih
menunggu keputusan tim di STAGE.md bagian 7.

---

## 1. Ringkasan untuk yang terburu-buru

1. Inti alur QC di aplikasi sudah benar: VT dan NDT dari laporan inspeksi menggerakkan
   status joint (`WELDED → VISUAL_OK → NDT_OK`, FAIL → `REPAIR`).
2. **Celah kritis:** server mewajibkan *setiap* joint las punya laporan RT/UT/PT PASS
   sebelum boleh masuk test package. Di lapangan NDT biasanya acak (contoh ASME B31.3
   Normal Fluid Service: minimal 5% per welder). Akibatnya joint yang tidak terpilih NDT
   tidak akan pernah bisa diuji tekan. Ini memblokir proyek nyata.
3. QC tidak punya "daftar tugas hari ini" (antrian inspeksi). Layar sekarang berupa tabel
   joint umum dan tabel laporan, sehingga terasa membingungkan.
4. Beberapa tahap yang di lapangan milik QC belum ada atau dipegang role lain: fit-up
   (diisi Fabrication), PWHT/hardness (tidak ada), kinerja welder (tidak ada),
   punch list berkategori (hanya angka).

---

## 2. Cara kerja QA/QC piping di lapangan

Semua kerja QC berpatokan pada **ITP (Inspection & Test Plan)**: tabel tahap pekerjaan,
masing-masing diberi kode:

| Kode | Arti |
|---|---|
| **H** Hold | Pekerjaan berhenti sampai QC (dan/atau client) menyetujui |
| **W** Witness | QC diundang menyaksikan; kalau tidak hadir, pekerjaan boleh lanjut |
| **M** Monitor | QC memantau sampling |
| **R** Review | QC hanya memeriksa dokumen |

### 2.1 Urutan tahap

| # | Tahap | Yang diperiksa QC | Kode umum | Dokumen keluaran |
|---|---|---|---|---|
| 1 | Material receiving | Heat no, MTC, marking, dimensi, PMI (alloy) | H/R | Material Inspection Report, NCR bila ditolak |
| 2 | Persiapan las | WPS/PQR disetujui, welder lulus WQT dan continuity aktif | R | Welder list, WPS register |
| 3 | Fit-up | Root gap, bevel, alignment/hi-lo, tack weld, preheat | W/H | Fit-up report |
| 4 | Visual las (VT) | Undercut, porosity, reinforcement, spatter | W | VT report |
| 5 | NDT | RT/UT (volumetrik), PT/MT (permukaan), sesuai persentase spec | W | NDT request, NDT report |
| 6 | PWHT + hardness | Grafik siklus, soak time, uji kekerasan (bila disyaratkan) | **H** | PWHT chart, hardness report |
| 7 | Test package | Line walk, punch list, test limit, tekanan, durasi, blind | **H** | Test package, test report |
| 8 | Reinstatement | Blind dilepas, vent/drain ditutup, gasket permanen | H | Reinstatement checklist |
| 9 | Close-out | Punch list tuntas, dossier QC (MDR) untuk client | R | MDR / final dossier |

### 2.2 Aturan NDT yang penting (ASME B31.3 para. 341)

| Kategori fluida (B31.3) | Pemeriksaan minimal |
|---|---|
| Category D (tekanan/suhu rendah, tidak berbahaya) | Visual saja |
| Normal Fluid Service | Visual + **5% random** RT/UT butt weld |
| Severe Cyclic Conditions | **100%** RT/UT |

- Sampel harus mewakili **hasil kerja setiap welder**. Banyak client mensyaratkan 5% per
  welder (lebih ketat dari kode).
- **Progressive sampling (341.3.4):** bila sampel ditemukan cacat, periksa **2 joint
  tambahan** dari welder yang sama dan jenis las yang sama. Bila salah satunya cacat lagi,
  periksa 2 lagi per cacat; bila masih cacat, **seluruh lot** welder itu diperiksa 100%.
- Joint hasil repair wajib diperiksa ulang dengan metode yang sama.
- Persentase sebenarnya mengikuti **spesifikasi client/proyek** (sering 10% atau 100%
  untuk service tertentu). Edisi kode yang berlaku harus dicek di kontrak.

### 2.3 Fitur software sejenis (pembanding)

Software weld tracking komersial (Hexagon Smart WQMS, TWI Welding Coordinator,
Fluor Weld-Console) umumnya punya:

1. Weld log: joint terhubung ke drawing, material/heat, welder, WPS, dan semua inspeksi.
2. Validasi welder dan WPS saat input (welder tidak berkualifikasi ditolak).
3. Welder continuity: masa berlaku diperpanjang tiap mengelas, alert bila tidak aktif.
4. **NDT selection otomatis** per persentase dan per welder, plus NDT request.
5. **Reject rate per welder** dan penalti progressive sampling.
6. Penugasan PWHT otomatis berdasarkan material/ketebalan.
7. Laporan untuk dossier.

---

## 3. Kondisi aplikasi saat ini (fakta dari kode)

### 3.1 Role dan izin `qaqc` (`app/Support/AccessCatalog.php`)

`dashboard.view`, `joint.view`, `joint.cross`, `inspection.view`, `inspection.write`,
`material_inspection.view`, `material_inspection.write`, `milestone.*`, `report.view`,
`hse.hazard.report`, `hse.hazard.respond`, `hse.permit.request`.

Tidak punya: `joint.write` (dicabut D-6), `testpackage.view`.

### 3.2 Menu (`Sidebar.jsx`)

| Menu | Grup | Bisa dibuka `qaqc`? |
|---|---|---|
| Project List | QA-QC Inspection | Ya |
| QA-QC Inspection | QA-QC Inspection | Ya |
| Test Package | QA-QC Inspection | **Tidak** (perlu `testpackage.view`) |
| Material Inspection | **Material Control** | Ya |
| Material Standard, Master Pipe, Laporan | lain-lain | Ya (baca) |

### 3.3 Data

| Tabel | Kolom relevan |
|---|---|
| `inspections` | `joint_id, kind (VISUAL/RT/UT/PT/PMI), result (PASS/FAIL), report_no, insp_date, inspector, defect_type, remarks, photo_path, repair_cycle` |
| `joints` | `welder, wps, welding_process, fitup_* (alignment, root_gap, bevel, hi_low, tack_weld, inspector, inspection_date), preheat, interpass_temperature, repair_*, repair_cycle, status` |
| `test_packages` | `pkg_no, test_kind, test_pressure_bar, holding_time_min, punch_list_open (angka), blinds_installed, reinstated, test_attempts (json), status` |
| `material_inspections` | `report_no, visual_check, dimension_check, mtc_check, result (ACCEPTED/REJECTED/HOLD), ncr_no` |
| `line_services` | `piping_class, fluid_code, design_press/temp, test_medium, test_press` (**tidak ada** persentase NDT atau syarat PWHT) |

### 3.4 Aturan server

- Laporan VT hanya untuk joint `WELDED` (baut: `FITUP_OK`), NDT hanya untuk `VISUAL_OK`/`NDT_OK`
  (`CrudController::store`, blok `inspections`).
- PASS VT → `VISUAL_OK`; PASS RT/UT/PT → `NDT_OK`; FAIL apa pun → `REPAIR` (`markJointForRepair`).
- Hapus/koreksi FAIL dijaga `assertInspectionResultCorrectable` dan `recomputeJointStatus` (Q-1).
- Test package `READY_FOR_TEST` butuh: semua joint lolos QC (`assertJointsPassedQc`:
  **joint las wajib punya RT/UT/PT PASS**), punch list 0, blind terpasang, tekanan uji > 0.
- Nomor laporan dibuat server: `QC-{JOB}-{ISO}-J{seq}-{VT|RT|UT|PT|PMI}-{nn}`.
- Fit-up diisi oleh Fabrication (`ConstructionChecklist.jsx`); `fitup_inspector` dipilih
  dari master `qc_inspector` (J, 10 Des).

---

## 4. Perbandingan lapangan vs aplikasi

Legenda: ✅ ada dan sesuai, ⚠️ ada sebagian, ❌ belum ada.

| # | Kebutuhan lapangan | Status | Catatan | Track pemilik |
|---|---|---|---|---|
| 1 | Material inspection (MTC, visual, dimensi, NCR) | ✅ | Menu ada di grup Material Control | Q/M, menu P |
| 2 | Welder dan WPS terdaftar saat input joint | ⚠️ | Dicek ke master (J). Belum ada masa berlaku kualifikasi/continuity | J, master P |
| 3 | Fit-up sebagai titik inspeksi QC | ⚠️ | Data fit-up ada, tapi diisi Fabrication dan langsung `FITUP_OK` | J/Q, **keputusan D-9** |
| 4 | VT dengan PASS/FAIL dan repair | ✅ | | Q |
| 5 | NDT RT/UT/PT/PMI dengan repair cycle | ✅ | | Q |
| 6 | **Persentase NDT (random 5%/10%/100%)** | ❌ | Server memaksa 100%. Joint tanpa NDT tidak bisa diuji tekan | Q + Engineering, **keputusan D-8** |
| 7 | Progressive sampling setelah reject | ❌ | | Q, ikut D-8 |
| 8 | Reject rate per welder | ❌ | Datanya sudah ada (inspeksi + `joints.welder`) | Q |
| 9 | Antrian kerja QC (menunggu VT / NDT / reweld) | ❌ | Bisa dihitung dari status joint yang sudah ada | Q |
| 10 | Kode defect dari master | ⚠️ | Daftar tetap di `QaqcTab.jsx` | Q, label master P |
| 11 | PWHT + hardness | ❌ | | **Keputusan D-10** |
| 12 | Test package: readiness, attempts, blind | ✅ | | Q |
| 13 | QC ikut melihat/menyetujui test package | ❌ | `qaqc` tidak punya `testpackage.view` | P, **keputusan D-11** |
| 14 | Punch list berkategori (A/B) | ⚠️ | Hanya angka `punch_list_open` | Q, nanti |
| 15 | Reinstatement joint | ❌ | Sudah tercatat sebagai Q-6 | Q |
| 16 | TESTED hanya dari paket PASSED | ⚠️ | Sudah tercatat sebagai D-3/Q-3 | Q |
| 17 | NCR untuk joint, dossier/MDR | ❌ | | Nanti |

---

## 5. Penyebab layar QA/QC terasa membingungkan

1. **Tidak ada titik mulai kerja.** QC membuka tabel semua joint, lalu harus mencari sendiri
   joint mana yang perlu diperiksa. Di lapangan QC bekerja dari antrian/NDT request.
2. **Menu tersebar.** Material Inspection ada di grup Material Control, padahal pekerjaan QC.
3. **Menu yang tidak bisa dibuka.** Test Package tampil di grup QA-QC tapi khusus role
   `testpackage`.
4. **Aturan NDT tidak cocok dengan lapangan** (bagian 4 no. 6), sehingga KPI "NDT OK"
   dan readiness test package terlihat "macet" walau pekerjaan sesuai spec.
5. **Fit-up tidak tampil di QC**, padahal di ITP biasanya titik witness/hold QC.

---

## 6. Usulan keputusan baru (isi di STAGE.md bagian 7)

| ID | Pertanyaan | Opsi | Rekomendasi |
|---|---|---|---|
| **D-8** | Bagaimana menentukan joint yang wajib NDT? | a) Tetap 100% semua joint las; b) Persentase per line, QC memilih sampel per welder, joint tidak terpilih cukup VT; c) QC menandai manual per joint tanpa persentase | **b**, diputuskan user 10 Des. Default 100% supaya data lama tidak berubah perilaku |
| **D-9** | Siapa yang menyatakan fit-up OK? | a) Tetap Fabrication (QC hanya tercatat sebagai `fitup_inspector`); b) Fabrication mengajukan, QC menyetujui `FITUP_OK` | **a** dulu (tidak mengubah alur), b bila client mensyaratkan hold point fit-up |
| **D-10** | PWHT dan hardness masuk scope? | a) Ya; b) Belum (tidak ada proyek yang mensyaratkan) | **b** sampai ada spec proyek |
| **D-11** | Role `qaqc` boleh membaca Test Package? | a) Ya, baca saja; b) Tidak | **a** |

---

## 7. Rencana eksekusi bertahap

Setiap fase berdiri sendiri, punya test, dan tidak merusak data lama.

### Fase 1: Kejelasan layar QC (tanpa keputusan baru, tanpa ubah skema)

| ID | Tugas | File | Track |
|---|---|---|---|
| QC-1 | Panel **Antrian Inspeksi** di atas layar QA-QC Inspection: Menunggu VT (WELDED / baut FITUP_OK), Menunggu NDT (VISUAL_OK), Repair (menunggu las ulang), Re-inspeksi (sudah dilas ulang setelah repair). Klik kartu = filter tabel joint | `QaqcTab.jsx`, `components/qaqc/*` | Q |
| QC-2 | **Rekap Welder**: jumlah joint, joint diperiksa, FAIL, reject rate per welder untuk project terpilih | `components/qaqc/*` | Q |
| QC-3 | Panduan singkat alur QC di layar (langkah 1-2-3, sesuai status resmi) | `QaqcTab.jsx` | Q |

Data semua sudah ada di `/joints` (relasi `inspections` ikut). Tidak ada endpoint baru.

### Fase 2: NDT sesuai spec (butuh D-8 = b)

| ID | Tugas | Dampak kontrak |
|---|---|---|
| QC-4 | Persen NDT per line. **Diimplementasi sebagai tabel baru `ndt_extents`** (bukan kolom `line_services`) supaya tidak mengubah tabel Engineering | Tabel baru |
| QC-5 | Kolom `joints.ndt_selected` (bool, default false) dan `joints.ndt_reason` (`RANDOM`, `PENALTY_1`, `PENALTY_2`, `FULL_LOT`). "Wajib NDT" dihitung: line 100%, atau dipilih, atau sudah punya laporan RT/UT/PT | Skema `joints` (bagian 6) |
| QC-6 | Endpoint pilih sampel NDT per welder sesuai persentase line; QC bisa ubah pilihan manual | API baru |
| QC-7 | Joint las `ndt_required = false` dianggap lolos QC setelah `VISUAL_OK` (`assertJointsPassedQc`, transisi `VISUAL_OK → TESTED`) | Status/transisi (bagian 4.2) |
| QC-8 | FAIL NDT pada sampel RANDOM: sistem menandai 2 joint lain welder yang sama sebagai `PENALTY` (progressive sampling) | Aturan baru |

### Fase 3: Menu dan izin (track P)

| ID | Tugas |
|---|---|
| QC-9 | Material Inspection tampil di grup QA-QC untuk role `qaqc` |
| QC-10 | (D-11) `testpackage.view` untuk `qaqc` |

### Fase 4: Nanti, sesuai kebutuhan proyek

Kode defect dari master, punch list berkategori, PWHT/hardness (D-10), kualifikasi welder
dan continuity, NCR joint, dossier.

---

## 8. Checklist sebelum eksekusi

- [ ] Pemilik track Q (`bangil`) meninjau hasil Fase 1/2 (dikerjakan `neil` atas permintaan user).
- [x] D-8 (b) dan D-11 (a) diisi di STAGE.md. D-9 dan D-10 masih `_belum_`.
- [ ] Kalau ada ITP/spec proyek nyata: cocokkan persentase NDT, hold point fit-up, PWHT.
- [x] Test berjalan di DB `pcm_dashboard_test` (`DB_PORT=3307`), bukan `pcm_dashboard`.
- [x] `app.js` tidak di-commit.

---

## 9. Status implementasi (2026-12-10, branch `neil`)

Commit: `635b389` (backend D-8) dan `c7dca0f` (layar QA-QC).

| ID | Status | Catatan |
|---|---|---|
| QC-1 Antrian Inspeksi | Selesai | Kartu Menunggu VT, Menunggu NDT, Repair, Lolos QC. Klik kartu = filter tabel joint |
| QC-2 Rekap Welder | Selesai | Tab baru. Reject rate NDT = joint pernah FAIL RT/UT/PT dibagi joint diperiksa RT/UT/PT |
| QC-3 Panduan alur | Selesai | Tombol "Lihat alur QC" di atas antrian |
| QC-4 Persen NDT per line | Selesai | Tabel `ndt_extents`, diatur QC di tab Rencana NDT (100/20/10/5/0%) |
| QC-5 Flag sampel | Selesai | `joints.ndt_selected`, `joints.ndt_reason`, hanya diisi server |
| QC-6 Pilih sampel | Selesai | Otomatis per lot (tersebar merata, bisa diulang) atau manual per joint |
| QC-7 Gate test package | Selesai | Joint bukan sampel lolos setelah VISUAL_OK bila lot diterima. Transisi status joint tidak berubah: paket PASSED tetap menjadikan TESTED |
| QC-8 Progressive sampling | Selesai | FAIL sampel acak: +2 (PENALTY_1). FAIL penalti 1: +2 (PENALTY_2). FAIL penalti 2: seluruh lot (FULL_LOT). Re-exam hasil repair tidak memicu penalti |
| QC-9 Material Inspection di grup QA/QC | Selesai (11 Des) | Sidebar role qaqc: grup QA-QC Inspection berisi Project List, QA-QC Inspection, Test Package, Material Inspection; referensi di grup Referensi |
| QC-10 Test Package untuk QA/QC (D-11 a) | Selesai (11 Des) | `testpackage.view`, mode baca |
| Sidebar tanpa grup Fabrication | Selesai (11 Des) | Menu Fabrication hanya untuk pemegang `joint.write` (PM/superadmin tetap). Data Fabrication dibaca QC di detail joint (fit-up, pengelasan, repair). Link lama `#construction` diarahkan ke QA-QC Inspection |

### Cara pakai untuk QC

1. Buka QA-QC Inspection, pilih project. Mulai dari kartu **Antrian Inspeksi**.
2. Tab **Rencana NDT**: atur persen NDT tiap line sesuai spec/ITP, klik **Simpan persen**,
   lalu **Pilih sampel otomatis**. Line yang tidak diatur tetap 100%.
3. Catat VT untuk joint di "Menunggu Visual", lalu RT/UT/PT untuk joint di "Menunggu NDT".
4. Bila sampel FAIL, sistem otomatis menambah sampel penalti dari welder yang sama.
   Lihat statusnya di Rencana NDT (kolom Status Lot).
5. Joint bukan sampel ikut "Lolos QC" setelah semua sampel lot welder-nya lolos NDT,
   lalu bisa masuk test package.

### Batasan yang disengaja

- Semua joint las (bukan baut) masuk populasi NDT yang sama. Belum dibedakan butt weld
  vs socket/fillet (biasanya PT/MT, bukan RT).
- Lot = line + welder. Belum dipisah per WPS/ukuran/periode.
- Koreksi laporan FAIL menjadi PASS tidak membatalkan sampel penalti yang sudah dipilih
  (sampel tambahan tetap aman, hanya lebih ketat).
- Persen NDT diatur QC. Idealnya mengikuti line list/piping class dari Engineering.

### Verifikasi

- `tests/Feature/QcNdtSamplingTest.php`: 4 test, 62 assertion. Suite penuh: 128 lulus,
  4 gagal (S0-1, sudah gagal sebelum perubahan ini).
- Uji browser (login QA/QC dan Test Package, 1440px dan 390px): antrian, Rencana NDT
  (ubah persen, pilih sampel otomatis), Rekap Welder, tombol sampel, tanpa error console.

---

## 10. Sumber

- What Is ITP? (projectmaterials.com): https://www.blog.projectmaterials.com/quick-answers/epc/what-is-itp/
- Progressive Weld Sampling for ASME Piping: https://uploads-ssl.webflow.com/6005ddde9a96c42cb7dbbdce/60130a59d863a76c1bd5e607_Progressive%20Weld%20Sampling%20for%20ASME%20Piping%20and%20Vessels.pdf
- Random radiography (The Fabricator): https://www.thefabricator.com/article/testingmeasuring/random-radiography
- B31.3 5% random RT (Eng-Tips): https://www.eng-tips.com/threads/b31-3-rt-requirement-5-random-for-girth-welds.261307
- Hexagon Smart WQMS: https://bynder.hexagon.com/m/3277f5da6db0fa59/original/Hexagon_PPM_Smart_WQMS_Solution_Sheet_A4_2018.pdf
- TWI Welding Coordinator: https://www.twi-global.com/media-and-events/insights/managing-production-welding-documentation-with-welding-coordinator
- Fluor Weld-Console: https://www.fluor.com/services-and-expertise/innovation-and-expertise/technologies-and-processes/weld-console
- Saudi Aramco SAIC-A-2006 (reinstatement): https://es.scribd.com/document/343490840/SAIC-A-2006-Rev-6
- Piping Walkdown Checklist: https://elk-bugle-6b5g.squarespace.com/qualitycontrol/piping-walkdown-checklist

Catatan: sebagian sumber adalah blog praktisi dan halaman vendor. Angka persentase NDT
dan letak hold point wajib dicocokkan dengan spec/ITP proyek yang berlaku.
