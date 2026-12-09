<?php

use App\Support\AccessCatalog;
use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

return new class extends Migration
{
    public function up(): void
    {
        AccessCatalog::install();

        // D-1 (b): PM = admin proyek, perbarui deskripsi role.
        DB::table('roles')
            ->where('code', 'project_manager')
            ->update([
                'description' => 'Admin proyek: mengawasi semua project dan mengelola BOQ, budget, progres, milestone, dan persetujuan HSE',
                'updated_at' => now(),
            ]);

        $permIds = DB::table('permissions')->pluck('id', 'code');
        $roleIds = DB::table('roles')->pluck('id', 'code');

        // D-6 (a): cabut joint.write dari QA/QC, cukup joint.view + inspeksi.
        if (isset($roleIds['qaqc'], $permIds['joint.write'], $permIds['joint.view'])) {
            DB::table('permission_role')
                ->where('role_id', $roleIds['qaqc'])
                ->where('permission_id', $permIds['joint.write'])
                ->delete();

            DB::table('permission_role')->insertOrIgnore([
                'role_id' => $roleIds['qaqc'],
                'permission_id' => $permIds['joint.view'],
            ]);
        }

        // D-7 (a): menu Laporan dibuka untuk kepala departemen operasional.
        if (isset($permIds['report.view'])) {
            foreach (['engineer', 'material', 'fabrication', 'qaqc', 'testpackage', 'hse'] as $code) {
                if (isset($roleIds[$code])) {
                    DB::table('permission_role')->insertOrIgnore([
                        'role_id' => $roleIds[$code],
                        'permission_id' => $permIds['report.view'],
                    ]);
                }
            }
        }
    }

    public function down(): void
    {
        DB::table('roles')
            ->where('code', 'project_manager')
            ->update([
                'description' => 'Mengawasi job. Lihat semua project dan role, hanya baca',
                'updated_at' => now(),
            ]);

        $permIds = DB::table('permissions')->pluck('id', 'code');
        $roleIds = DB::table('roles')->pluck('id', 'code');

        if (isset($roleIds['qaqc'], $permIds['joint.write'], $permIds['joint.view'])) {
            DB::table('permission_role')
                ->where('role_id', $roleIds['qaqc'])
                ->where('permission_id', $permIds['joint.view'])
                ->delete();

            DB::table('permission_role')->insertOrIgnore([
                'role_id' => $roleIds['qaqc'],
                'permission_id' => $permIds['joint.write'],
            ]);
        }

        if (isset($permIds['report.view'])) {
            $deptRoleIds = collect(['engineer', 'material', 'fabrication', 'qaqc', 'testpackage', 'hse'])
                ->map(fn (string $code) => $roleIds[$code] ?? null)
                ->filter()
                ->values()
                ->all();

            if ($deptRoleIds !== []) {
                DB::table('permission_role')
                    ->whereIn('role_id', $deptRoleIds)
                    ->where('permission_id', $permIds['report.view'])
                    ->delete();
            }
        }
    }
};
