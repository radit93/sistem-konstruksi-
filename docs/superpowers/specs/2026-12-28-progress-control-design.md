# Desain Perubahan Role Project Manager menjadi Progress Control

Tanggal: 2026-12-28
Status: Disetujui user

## 1. Tujuan & Alasan
Mengubah peran `Project Manager` (`PMO`) menjadi **Progress Control** yang berfokus penuh pada pemantauan progres nyata dan pengendalian seluruh pekerjaan lintas departemen (Engineering, Material, Fabrication, QA/QC, Test Package, HSE) dalam bentuk **grafik interaktif**, bersifat **read-only** terhadap data operasional maupun baseline input departemen lain.

## 2. Keputusan Arsitektur

1. **Identitas Role & Database:**
   - Kode `roles.code = 'project_manager'` dan `departments.code = 'PMO'` dipertahankan agar akun existing (`manager@pcm.local` dan akun produksi) serta foreign key tidak putus.
   - Nama tampilan diubah menjadi **`Progress Control`** pada `roles.name`, `departments.name`, deskripsi role, sidebar, header, dan cetakan laporan.
2. **Model Hak Akses (Read-Only Monitoring):**
   - `project_manager` diberi izin baca lintas departemen: `dashboard.view`, `scope.view`, `milestone.view`, `report.view`, `drawing.view`, `stock.view`, `material_inspection.view`, `joint.view`, `inspection.view`, `testpackage.view`, `hse.view`, `project.view`.
   - Izin tulis dan admin (`scope.write`, `progress.write`, `milestone.write`, `hse.approve`, `hse.hazard.report`, `user.view`, `role.view`, `access.view`) dicabut melalui migrasi baru.
3. **Susunan Menu Sidebar:**
   - Menu default role `project_manager` diarahkan ke `pm_charts` (**Dashboard Grafik**).
   - Sidebar role `project_manager` diringkas ke grup **Progress Control** (Global Dashboard, Dashboard Grafik, Project List, Kurva S & Milestone, Log Progres, Budget vs Actual, Milestone Pekerja, Laporan Project), tanpa duplikasi menu operasional per departemen dan tanpa menu Admin.
4. **Visualisasi Grafik (`SVG Custom`):**
   - Menggunakan komponen SVG interaktif internal (`PcmCharts.jsx`) dengan token `--pcm-*` dari `DESIGN.md` agar bundle `public/build/app.js` tetap ringan untuk cPanel dan seragam dengan `SCurveSection.jsx`.
   - Backend `ProgressControlService` menyuplai data agregasi `overview.charts` per project/semua project: pipeline joint Shop/Field, tren harian Fit-Up/Welding/Visual/NDT, progres Engineering/Material/Fabrication/QA-QC/Test Package/HSE, dan breakdown per Plant Area.
