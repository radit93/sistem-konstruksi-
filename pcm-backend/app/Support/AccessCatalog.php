<?php

namespace App\Support;

use Illuminate\Support\Facades\DB;

/**
 * Single source of truth for the access model.
 *
 * Both the migrations (which must satisfy the users.role foreign key) and the
 * RolePermissionSeeder call install(). Everything here is idempotent, so running
 * it twice changes nothing: changes made from the admin screens are kept, and a
 * role only receives permissions that did not exist before the run.
 *
 * Rule: a role gets nothing unless a row in permission_role says so. The only
 * bypass is superadmin, handled explicitly in AppServiceProvider::boot().
 */
class AccessCatalog
{
    public const SUPERADMIN = 'superadmin';

    public static function departments(): array
    {
        return [
            ['code' => 'PMO',  'name' => 'Project Management', 'sort' => 10],
            ['code' => 'ENG',  'name' => 'Engineering',        'sort' => 20],
            ['code' => 'MAT',  'name' => 'Material Control',   'sort' => 30],
            ['code' => 'CONS', 'name' => 'Fabrication',        'sort' => 40],
            ['code' => 'QAQC', 'name' => 'Quality Control',    'sort' => 50],
            ['code' => 'HSE',  'name' => 'Health, Safety, Environment', 'sort' => 60],
        ];
    }

    public static function roles(): array
    {
        return [
            ['code' => 'superadmin',      'name' => 'Super Admin',      'level' => 100, 'description' => 'Mengatur seluruh sistem dan semua departemen'],
            ['code' => 'project_manager', 'name' => 'Project Manager',  'level' => 80,  'description' => 'Admin proyek: mengawasi semua project dan mengelola BOQ, budget, progres, milestone, dan persetujuan HSE'],
            ['code' => 'engineer',        'name' => 'Engineer',         'level' => 60,  'description' => 'Register isometrik dan folder proyek'],
            ['code' => 'material',        'name' => 'Material Control', 'level' => 50,  'description' => 'Stok pipa, heat number, mutasi gudang'],
            ['code' => 'fabrication',     'name' => 'Fabrication',      'level' => 50,  'description' => 'Fit-up, pengelasan, dan erection'],
            ['code' => 'qaqc',            'name' => 'QA/QC',            'level' => 50,  'description' => 'Inspeksi visual dan NDT'],
            ['code' => 'testpackage',     'name' => 'Test Package',     'level' => 50,  'description' => 'Hydrotest dan blinds'],
            ['code' => 'hse',             'name' => 'HSE',              'level' => 50,  'description' => 'Log keselamatan kerja'],
        ];
    }

    /**
     * [code, group_name, label, sort]
     */
    public static function permissions(): array
    {
        return [
            // Modul operasional
            ['dashboard.view',    'dashboard',    'Lihat Global Dashboard',        10],

            ['drawing.view',      'engineering',  'Lihat Engineering Drawing',      20],
            ['drawing.write',     'engineering',  'Ubah Engineering Drawing',       21],

            ['stock.view',        'material',     'Lihat Material Control',         30],
            ['stock.write',       'material',     'Ubah Material Control',          31],
            ['material_inspection.view',  'material', 'Lihat Inspeksi Material',       32],
            ['material_inspection.write', 'material', 'Ubah Inspeksi Material',        33],
            ['stock.opening',     'material',     'Input Stok Awal (Opening)',      34],

            ['joint.view',        'fabrication', 'Lihat Joint',                    40],
            ['joint.write',       'fabrication', 'Ubah Joint',                     41],
            ['joint.cross',       'fabrication', 'Joint lintas departemen',        42],

            ['inspection.view',   'qaqc',         'Lihat QA-QC Inspection',         50],
            ['inspection.write',  'qaqc',         'Ubah QA-QC Inspection',          51],

            ['testpackage.view',  'testpackage',  'Lihat Test Package',             60],
            ['testpackage.write', 'testpackage',  'Ubah Test Package',              61],

            ['hse.view',          'hse',          'Lihat HSE Safety',               70],
            ['hse.write',         'hse',          'Ubah HSE Safety',                71],
            ['hse.approve',       'hse',          'Setujui Permit & Verifikasi Hazard', 72],
            ['hse.hazard.report', 'hse',          'Laporkan Hazard Lapangan',       73],
            ['hse.hazard.respond', 'hse',          'Tanggapi Hazard yang Ditugaskan', 74],
            ['hse.permit.request', 'hse',          'Ajukan Permit to Work (PTW)',    75],

            ['scope.view',        'schedule',     'Lihat BOQ dan S-Curve',          80],
            ['scope.write',       'schedule',     'Ubah BOQ kontrak',               81],
            ['progress.write',    'schedule',     'Input progres harian',           82],
            ['milestone.view',    'schedule',     'Lihat Milestone & Jadwal Kerja', 83],
            ['milestone.write',   'schedule',     'Input Milestone Pribadi',        84],

            ['report.view',       'report',       'Lihat Laporan Terpadu',          90],

            // Administrasi sistem
            ['project.view',      'project',      'Lihat layar Project (admin)',  100],
            ['project.create',    'project',      'Buat Project',                  101],
            ['project.update',    'project',      'Ubah Project',                  102],
            ['project.delete',    'project',      'Hapus Project',                 103],

            ['user.view',         'users',        'Lihat User',                    110],
            ['user.create',       'users',        'Buat User',                     111],
            ['user.update',       'users',        'Ubah User',                     112],
            ['user.delete',       'users',        'Hapus User',                    113],
            ['user.reset-password', 'users',      'Reset Password User',           114],

            ['role.view',         'role',         'Lihat Role',                    120],
            ['role.create',       'role',         'Buat Role',                     121],
            ['role.update',       'role',         'Ubah Role',                     122],
            ['role.delete',       'role',         'Hapus Role',                    123],
            ['role.assign',       'role',         'Tetapkan Role ke User',         124],

            ['access.view',       'access',       'Lihat Hak Akses',               130],
            ['access.update',     'access',       'Ubah Hak Akses',                131],

            ['department.view',   'department',   'Lihat Department',              140],
            ['department.create', 'department',   'Buat Department',               141],
            ['department.update', 'department',   'Ubah Department',               142],
            ['department.delete', 'department',   'Hapus Department',              143],
        ];
    }

    /**
     * role code => permission codes. superadmin is intentionally absent: it
     * bypasses permission checks entirely and the UI renders its column locked.
     */
    public static function matrix(): array
    {
        $readAdmin = ['project.view', 'user.view', 'role.view', 'access.view'];

        return [
            // Pengawas: lihat semua project, semua departemen, dan semua role (hanya baca),
            // plus menulis kontrak/BOQ, budget, milestone, S-Curve, dan progres harian di modul PMO.
            'project_manager' => array_merge($readAdmin, [
                'dashboard.view',
                'scope.view', 'scope.write', 'progress.write', 'report.view',
                'milestone.view', 'milestone.write',
                'drawing.view', 'stock.view', 'material_inspection.view',
                'joint.view', 'inspection.view', 'testpackage.view', 'hse.view',
                'hse.approve', 'hse.hazard.report',
            ]),

            // Engineer membuka folder proyek dan mengunggah drawing.
            'engineer' => [
                'dashboard.view',
                'drawing.view', 'drawing.write',
                'milestone.view', 'milestone.write',
                'report.view',
                'hse.hazard.report', 'hse.hazard.respond',
            ],

            'material' => [
                'dashboard.view',
                'stock.view', 'stock.write',
                // 2026-12-17: inspeksi material dikerjakan Material sendiri (dulu QA/QC).
                'material_inspection.view', 'material_inspection.write',
                'milestone.view', 'milestone.write',
                'report.view',
                'hse.hazard.report', 'hse.hazard.respond',
                // D-4 (a): pelaksana mengajukan PTW, HSE menyetujui.
                'hse.permit.request',
            ],

            'fabrication' => [
                'dashboard.view',
                'joint.view', 'joint.write',
                'milestone.view', 'milestone.write',
                'report.view',
                'hse.hazard.report', 'hse.hazard.respond',
                // D-4 (a): pelaksana mengajukan PTW, HSE menyetujui.
                'hse.permit.request',
            ],

            'qaqc' => [
                'dashboard.view',
                'joint.view', 'joint.cross',
                'inspection.view', 'inspection.write',
                // 2026-12-17: menu Test Package dan Material Inspection dihapus dari QA/QC
                // (menggantikan D-11 (a)); inspeksi material pindah ke role Material.
                'milestone.view', 'milestone.write',
                'report.view',
                'hse.hazard.report', 'hse.hazard.respond',
                // D-4 (a): pelaksana mengajukan PTW, HSE menyetujui.
                'hse.permit.request',
            ],

            'testpackage' => [
                'dashboard.view',
                'joint.view', 'joint.cross',
                'testpackage.view', 'testpackage.write',
                // Paket uji disusun dari joint milik Construction dan diverifikasi
                // lewat laporan QC. Tanpa dua izin ini role Test Package hanya
                // melihat paket kosong dan tidak bisa menilai kesiapan.
                'inspection.view',
                'milestone.view', 'milestone.write',
                'report.view',
                'hse.hazard.report', 'hse.hazard.respond',
                // D-4 (a): pelaksana mengajukan PTW, HSE menyetujui.
                'hse.permit.request',
            ],

            'hse' => [
                'dashboard.view',
                'hse.view', 'hse.write', 'hse.approve',
                'hse.hazard.report', 'hse.hazard.respond', 'hse.permit.request',
                'milestone.view', 'milestone.write',
                'report.view',
            ],
        ];
    }

    /** role => department, used to backfill existing users. */
    public static function roleDepartment(): array
    {
        return [
            'project_manager' => 'PMO',
            'engineer' => 'ENG',
            'material' => 'MAT',
            'fabrication' => 'CONS',
            'qaqc' => 'QAQC',
            'testpackage' => 'QAQC',
            'hse' => 'HSE',
        ];
    }

    public static function install(): void
    {
        $now = now();

        $existingRoles = DB::table('roles')->pluck('id', 'code');
        $existingPermissions = DB::table('permissions')->pluck('id', 'code');

        foreach (self::departments() as $d) {
            DB::table('departments')->insertOrIgnore([
                'code' => $d['code'],
                'name' => $d['name'],
                'sort' => $d['sort'],
                'is_active' => true,
                'created_at' => $now,
                'updated_at' => $now,
            ]);
        }

        foreach (self::roles() as $r) {
            DB::table('roles')->insertOrIgnore([
                'code' => $r['code'],
                'name' => $r['name'],
                'level' => $r['level'],
                'description' => $r['description'],
                'is_system' => true,
                'created_at' => $now,
                'updated_at' => $now,
            ]);
        }

        foreach (self::permissions() as [$code, $group, $label, $sort]) {
            DB::table('permissions')->updateOrInsert(
                ['code' => $code],
                ['group_name' => $group, 'label' => $label, 'sort' => $sort]
            );
        }

        $roleIds = DB::table('roles')->pluck('id', 'code');
        $permIds = DB::table('permissions')->pluck('id', 'code');

        foreach (self::matrix() as $roleCode => $codes) {
            $roleId = $roleIds[$roleCode] ?? null;
            if (! $roleId) {
                continue;
            }

            // Role yang belum punya izin sama sekali mendapat matriks penuh;
            // selebihnya hanya izin yang baru diperkenalkan versi ini.
            $isNewRole = ! isset($existingRoles[$roleCode])
                || DB::table('permission_role')->where('role_id', $roleId)->doesntExist();

            foreach (array_unique($codes) as $code) {
                if (isset($permIds[$code]) && ($isNewRole || ! isset($existingPermissions[$code]))) {
                    DB::table('permission_role')->insertOrIgnore([
                        'role_id' => $roleId,
                        'permission_id' => $permIds[$code],
                    ]);
                }
            }
        }
    }
}
