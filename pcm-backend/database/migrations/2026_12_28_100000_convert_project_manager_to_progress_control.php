<?php

use App\Support\AccessCatalog;
use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

/**
 * Mengubah peran Project Manager (PMO) menjadi Progress Control:
 * pemantauan menyeluruh progres lintas departemen dalam model grafik (read-only).
 * Kode `project_manager` dan `PMO` tetap dipertahankan demi kompatibilitas akun.
 */
return new class extends Migration
{
    /** @var list<string> */
    private const REVOKED_PERMISSIONS = [
        'scope.write',
        'progress.write',
        'milestone.write',
        'hse.approve',
        'hse.hazard.report',
        'user.view',
        'role.view',
        'access.view',
    ];

    /** @var list<string> */
    private const GRANTED_PERMISSIONS = [
        'dashboard.view',
        'project.view',
        'scope.view',
        'milestone.view',
        'report.view',
        'drawing.view',
        'stock.view',
        'material_inspection.view',
        'joint.view',
        'inspection.view',
        'testpackage.view',
        'hse.view',
    ];

    public function up(): void
    {
        AccessCatalog::install();

        DB::table('departments')
            ->where('code', 'PMO')
            ->update(['name' => 'Progress Control', 'updated_at' => now()]);

        DB::table('roles')
            ->where('code', 'project_manager')
            ->update([
                'name' => 'Progress Control',
                'description' => 'Pemantau seluruh progres proyek dan pengendalian pekerjaan lintas departemen berbasis grafik (read-only)',
                'updated_at' => now(),
            ]);

        DB::table('users')
            ->where('email', 'manager@pcm.local')
            ->where('name', 'Project Manager')
            ->update(['name' => 'Progress Control', 'updated_at' => now()]);

        $this->forEachGrant('project_manager', self::REVOKED_PERMISSIONS, fn (array $row) => DB::table('permission_role')->where($row)->delete());
        $this->forEachGrant('project_manager', self::GRANTED_PERMISSIONS, fn (array $row) => DB::table('permission_role')->insertOrIgnore($row));
    }

    public function down(): void
    {
        DB::table('departments')
            ->where('code', 'PMO')
            ->update(['name' => 'Project Management', 'updated_at' => now()]);

        DB::table('roles')
            ->where('code', 'project_manager')
            ->update([
                'name' => 'Project Manager',
                'description' => 'Admin proyek: mengawasi semua project dan mengelola BOQ, budget, progres, milestone, dan persetujuan HSE',
                'updated_at' => now(),
            ]);

        DB::table('users')
            ->where('email', 'manager@pcm.local')
            ->where('name', 'Progress Control')
            ->update(['name' => 'Project Manager', 'updated_at' => now()]);

        $this->forEachGrant('project_manager', self::REVOKED_PERMISSIONS, fn (array $row) => DB::table('permission_role')->insertOrIgnore($row));
    }

    /**
     * @param  list<string>  $permissionCodes
     * @param  Closure(array{role_id: int, permission_id: int}): mixed  $apply
     */
    private function forEachGrant(string $roleCode, array $permissionCodes, Closure $apply): void
    {
        $roleId = DB::table('roles')->where('code', $roleCode)->value('id');

        if (! $roleId) {
            return;
        }

        DB::table('permissions')->whereIn('code', $permissionCodes)->pluck('id')
            ->each(fn ($permissionId) => $apply(['role_id' => $roleId, 'permission_id' => $permissionId]));
    }
};
