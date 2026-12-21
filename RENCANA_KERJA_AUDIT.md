# Rencana Kerja Perbaikan Audit PCM Dashboard

**Basis:** `AUDIT_HASIL_LENGKAP.md` (commit `95c20e5`)
**Tujuan:** membagi 36 temuan menjadi 3 track paralel yang tidak saling bentrok, dengan 1 integrator.
**Asumsi:** 3 teman sebagai pelaksana + kamu sebagai integrator/reviewer. Jika ada 4 pelaksana, Track C dipecah menjadi C1/C2 (lihat §7).

---

## 1. Mulai dari mana?

**Jangan mulai dari daftar P2 (`§6`).** Mulai dari:

1. `AUDIT_HASIL_LENGKAP.md` **§4 Temuan Kritis (P0)** — K-01 sampai K-06.
2. Lanjut ke **§5 Temuan Tinggi (P1)** — urutan prioritas: T-03, T-10, T-04, T-02, T-01, T-06, T-07, T-08, T-09, T-11, T-12, T-13, T-05.
3. P2 (`§6`) dikerjakan setelah P0/P1 stabil, kecuali S-13 (security headers) yang bisa ikut Track A.

**Urutan eksekusi global:**

| Urutan | Finding | Alasan |
|---|---|---|
| 1 | K-03, K-02 | Cepat, tidak menyentuh `CrudController` utama, langsung menutup risiko eksternal |
| 2 | K-01 | Menyentuh `CrudController` bagian upload; selesaikan lebih dulu agar Track C bisa mengambil alih file |
| 3 | K-04, T-05, T-09, T-11, T-13 | Integritas stok; mayoritas di `MaterialFlowService`, paralel aman |
| 4 | K-06, T-03, T-10, T-04 | Fondasi data: unique constraint, validasi, gate inspeksi, BOM |
| 5 | T-02, T-01, T-08, T-12, T-06 | Alur QA/Test Package dan otorisasi |
| 6 | K-05, T-07, S-01, S-02, S-07 | Sisa material + UX receiving |
| 7 | P2 lainnya | Polish, format, pagination, overview |

---

## 2. Pembagian 3 track

### Track A — Security & Platform

**Fokus:** menutup attack surface dan konfigurasi produksi.
**Estimasi:** 3–4 hari kerja.

| Task | Finding | File utama | Estimasi | Dependency |
|---|---|---|---|---|
| A1 | K-03 login throttle | `routes/api.php`, `AuthController.php`, `bootstrap/app.php` | 0,5 hari | — |
| A2 | K-02 debug & error handler | `.env.example`, `bootstrap/app.php`, `CrudController.php` | 0,5–1 hari | — |
| A3 | K-01 upload validation + private storage | `CrudController.php` (upload), `config/filesystems.php`, controller serving file | 1–2 hari | A2 selesai |
| A4 | S-13 security headers | middleware baru, `bootstrap/app.php` | 0,5 hari | — |
| A5 | S-15 file privat + signed URL | bersama A3 | 0,5 hari | A3 |
| A6 | S-14 token httpOnly (opsional) | `api.js`, auth flow | 1 hari | A3 |

**Definition of done Track A:**
- Upload `.html`/`.php` ditolak `422`.
- File drawing tidak bisa diakses tanpa auth.
- Login gagal 6× → `429`.
- `APP_DEBUG=false` di contoh produksi; error API tidak memuat SQL/stack trace.
- Ada test: upload rejection, throttle, error rendering.

---

### Track B — Material & Stock Integrity

**Fokus:** ledger stok, retur, adjustment, issuing, BOM.
**Estimasi:** 7–9 hari kerja.

| Task | Finding | File utama | Estimasi | Dependency |
|---|---|---|---|---|
| B1 | K-04 cancel issuing + retur | `MaterialFlowService.php` (`createReturn`, `cancelIssuing`), migrasi ledger | 2–3 hari | — |
| B2 | T-05 adjustment ledger + self-approval | `MaterialFlowService.php` (`requestAdjustment`, `approveAdjustment`), migrasi | 1–2 hari | B1 (ledger) |
| B3 | T-09 fallback stok per department | `MaterialFlowService.php` (`resolveStockForIssuing`) | 0,5 hari | — |
| B4 | T-11 batas BOM + kecocokan lot | `MaterialFlowService.php` (`createIssuing`, `updateIssuing`) | 1–2 hari | — |
| B5 | T-13 retur/adjustment lintas dept | `MaterialInventoryController.php`, `MaterialFlowService.php` | 0,5–1 hari | B1 |
| B6 | K-05 gate stok manual | `CrudController.php` (kecil), `AccessCatalog.php` | 0,5 hari | Koordinasi Track C |
| B7 | S-01/S-02 edit inspeksi & signed movement | `CrudController.php` (kecil), `MaterialFlowService.php` | 0,5–1 hari | B1 |
| B8 | T-07 form receiving | `MaterialReceivingSection.jsx` | 1 hari | — |
| B9 | S-07 kebutuhan material | `MaterialRequirementService.php` | 1 hari | B4 |

**Definition of done Track B:**
- Cancel issuing menolak jika ada retur, atau membalik semua retur; tidak ada stok > fisik.
- Retur hanya untuk issuing `ISSUED`.
- Adjustment punya jejak `stock_in/out` dan tidak bisa self-approve.
- Issuing tidak bisa melebihi sisa BOM; lot harus cocok.
- Ada test: cancel+return, over-BOM, cross-department, adjustment.

---

### Track C — Engineering, QA, Test Package

**Fokus:** drawing/joint/BOM, gate QA, test package, otorisasi baca.
**Estimasi:** 8–10 hari kerja.

| Task | Finding | File utama | Estimasi | Dependency |
|---|---|---|---|---|
| C1 | K-06 unique drawing + joint valid | migrasi, `CrudController.php` (`normalizeJointPayload`), `Drawing` model | 1 hari | A3 merge (agar `CrudController` bebas) |
| C2 | T-03 gate inspeksi minimal `WELDED` | `CrudController.php` (`store` inspections) | 0,5 hari | C1 |
| C3 | T-10 validasi & unique index | `CrudController.php`, FormRequest, migrasi | 1–2 hari | C1 |
| C4 | T-04 BOM duplicate | `AutoBomService.php`, `BomGenerationController.php`, migrasi | 1–2 hari | C3 (unique) |
| C5 | T-02 role Test Package + readiness | `AccessCatalog.php`, `TestPackageTab.jsx` | 1 hari | — |
| C6 | T-01 transisi status UI/backend | `FieldErectionTab.jsx`, `FabricationTab.jsx`, `CrudController.php` | 1 hari | C2 |
| C7 | T-08 nomor QC | `QaqcTab.jsx`, `CrudController.php` | 0,5 hari | C3 |
| C8 | T-12 otorisasi baca | `CrudController.php` (`checkRead`), `AccessCatalog.php` | 1 hari | C5 |
| C9 | T-06 `project_id` HSE/TP | migrasi, model, `CrudController.php`, `HseTab.jsx`, `TestPackageTab.jsx` | 1–2 hari | C5 |
| C10 | S-04/S-05 overview | `CrudController.php` (`overview`) | 1 hari | — |
| C11 | S-06/S-11/S-12 | UI + `Joint` model/service | 0,5–1 hari | C1 |

**Definition of done Track C:**
- Drawing duplikat ditolak; joint tanpa drawing/project valid ditolak.
- Inspeksi `PLANNED` ditolak; hanya joint `WELDED` yang bisa diinspeksi.
- Test Package bisa melihat joint dan menandai `TESTED`.
- Dropdown status hanya berisi transisi valid.
- HSE/TP punya `project_id` dan filter berfungsi.
- Ada test per aturan.

---

## 3. File ownership (kunci agar tidak konflik)

| File / area | Owner | Aturan |
|---|---|---|
| `app/Http/Controllers/CrudController.php` | **Track C** | Track A hanya PR upload (A3); Track B hanya PR kecil K-05/S-01 setelah C1 merge |
| `app/Services/MaterialFlowService.php` | **Track B** | Eksklusif |
| `app/Http/Controllers/MaterialInventoryController.php` | **Track B** | Eksklusif |
| `app/Support/AccessCatalog.php` | **Track C** | Track B mengajukan perubahan permission lewat PR terpisah |
| `routes/api.php` | **Track A** dulu | Setelah K-03 merge, Track C boleh menambah route |
| `bootstrap/app.php` | **Track A** | Eksklusif |
| `MaterialReceivingSection.jsx` | **Track B** | — |
| `QaqcTab.jsx`, `TestPackageTab.jsx`, `FieldErectionTab.jsx`, `FabricationTab.jsx`, `HseTab.jsx`, `OverviewTab.jsx` | **Track C** | — |
| `app.jsx`, `Sidebar.jsx`, `Navbar.jsx` | **Integrator** | P2 |
| `database/migrations/*` | masing-masing | Satu migrasi per concern, timestamp unik, jangan edit migrasi lama |
| `tests/Feature/*` | masing-masing | Satu test file per track, nama jelas |

**Aturan migrasi:**
- Gunakan prefix timestamp berbeda: Track A `2026_12_03_10...`, Track B `2026_12_03_11...`, Track C `2026_12_03_12...`.
- Jangan pernah mengubah migrasi yang sudah ada di branch lain.
- Sebelum merge, jalankan `php artisan migrate:fresh --seed` di DB test terpisah.

---

## 4. Strategi branch & merge

**Branch:**
- `fix/security-k03-k02` (Track A, PR kecil)
- `fix/security-upload` (Track A, K-01)
- `fix/material-cancel-return` (Track B)
- `fix/material-issuing` (Track B)
- `fix/engineering-drawing-joint` (Track C)
- `fix/qa-testpackage` (Track C)

**Urutan merge yang disarankan:**

1. **Track A — K-03 + K-02** (hari 1–2). Tidak menyentuh `CrudController` utama.
2. **Track A — K-01** (hari 2–3). Selesaikan bagian upload di `CrudController`; setelah merge, file diserahkan ke Track C.
3. **Track B — K-04 + T-05 + T-09 + T-11 + T-13** (hari 2–5). Bisa merge paralel karena tidak menyentuh `CrudController`.
4. **Track C — C1/C2/C3** (hari 3–5). Rebase di atas `CrudController` yang sudah bersih dari perubahan A.
5. **Track B — K-05/S-01** dan **Track C — C4..C11** (minggu 2).
6. **Integrator — P2** setelah semua P0/P1 hijau.

**Aturan PR:**
- Satu PR = satu finding atau satu cluster erat (maks. ~400 baris diff).
- Jangan campur P0 dan P2 dalam satu PR.
- Setiap PR wajib menyertakan: langkah reproduksi sebelum, hasil sesudah, dan test baru.
- Review wajib oleh integrator; minimal 1 reviewer lain untuk perubahan `MaterialFlowService`.

---

## 5. Sprint pertama (5 hari)

| Hari | Track A | Track B | Track C | Integrator |
|---|---|---|---|---|
| 1 | Setup branch, K-03 | Baca §4, setup branch, mulai K-04 | Baca §4, setup branch, mulai C5/T-02 + C7/T-08 (tidak sentuh `CrudController`) | Baseline test, siapkan DB test, review PR |
| 2 | K-02 + test | K-04 lanjut | C1 migration unique + C2 | Merge K-03/K-02, cek migrasi |
| 3 | K-01 upload | K-04 selesai + test | C1 controller + C3 validasi | Merge K-01, serahkan `CrudController` ke C |
| 4 | S-13 headers | T-05 + T-09 | C3 lanjut + C4 BOM | Review, jalankan full test |
| 5 | Buffer + test | T-11 + T-13 | C6/T-01 + C8/T-12 | Merge, demo, update status di `AUDIT_HASIL_LENGKAP.md` |

**Target akhir minggu 1:** K-01, K-02, K-03, K-04, K-05, K-06, T-03, T-05, T-09, T-10, T-11, T-13 selesai atau PR siap review.

---

## 6. Definition of done & checklist review

Setiap finding dianggap selesai jika:

- [ ] Root cause diperbaiki, bukan gejala.
- [ ] Ada regression test yang gagal sebelum dan lulus sesudah.
- [ ] `php artisan test --compact` hijau (minimal test terkait).
- [ ] `vendor/bin/pint --dirty --format agent` untuk file PHP.
- [ ] `npm run build` untuk perubahan frontend.
- [ ] Tidak ada perubahan file di luar scope.
- [ ] Migrasi reversible (`php artisan migrate:rollback` di DB test).
- [ ] Status di `AUDIT_HASIL_LENGKAP.md` diubah dari `OPEN` → `FIXED` + commit hash.
- [ ] Bukti sebelum/sesudah ditempel di PR.

**Checklist review khusus:**
- Apakah cancel issuing tetap bekerja untuk issuing tanpa retur?
- Apakah user biasa (bukan superadmin) masih bisa melakukan tugasnya?
- Apakah error baru tetap ramah (tidak SQLSTATE)?
- Apakah data lama tetap terbaca setelah migrasi/backfill?

---

## 7. Jika ada 4 pelaksana

Pecah Track C menjadi:

- **C1 — Engineering Core:** K-06, T-04, T-10, T-12, S-11/S-12.
- **C2 — QA/Test Package/UI:** T-01, T-02, T-03, T-06, T-08, S-04/S-05, S-06.

Integrator tetap memegang merge, migrasi, dan P2.

---

## 8. Risiko utama

| Risiko | Mitigasi |
|---|---|
| Konflik `CrudController.php` | A3 merge lebih dulu; C1 baru mulai setelahnya; PR kecil dan sering rebase |
| Migrasi bentrok | Timestamp unik per track; larang edit migrasi lama |
| Perbaikan stok merusak data lama | Backfill + test dengan data existing; migrasi reversible |
| Test suite hanya 33 test | Setiap PR wajib tambah test; integrator menolak PR tanpa test |
| Perubahan perilaku disengaja | Diskusikan di PR; update test dan dokumentasi |
| Frontend bundle conflict | Rebuild `public/build/app.js` setelah merge; jangan merge file build manual |

---

## 9. Artefak acuan

- `AUDIT_HASIL_LENGKAP.md` — daftar 36 temuan + bukti.
- `/tmp/opencode/e2e_audit.py` — reproduksi dataset end-to-end.
- `/tmp/opencode/probes.py`, `/tmp/opencode/probes2.py` — probe keamanan/integritas.
- `/tmp/opencode/stya_probe.py` — re-audit setelah merge `origin/stya`.
- `/tmp/opencode/pcm_audit_backup.sql` — backup DB.
