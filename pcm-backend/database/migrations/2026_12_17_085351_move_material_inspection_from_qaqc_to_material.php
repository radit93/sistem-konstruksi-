<?php

use App\Support\AccessCatalog;
use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

/**
 * Keputusan user 2026-12-17: menu Test Package dan Material Inspection dihapus
 * dari QA/QC. Inspeksi material (yang membuka stok dari receiving) pindah ke
 * role Material supaya alur receiving -> stok tetap jalan. Menggantikan D-11 (a).
 * AccessCatalog::install() tidak mencabut izin lama, jadi baris diubah langsung.
 */
return new class extends Migration
{
    /** @var list<string> */
    private const REVOKED_FROM_QAQC = ['testpackage.view', 'material_inspection.view', 'material_inspection.write'];

    public function up(): void
    {
        AccessCatalog::install();

        $this->forEachGrant('qaqc', self::REVOKED_FROM_QAQC, fn (array $row) => DB::table('permission_role')->where($row)->delete());
        $this->forEachGrant('material', ['material_inspection.write'], fn (array $row) => DB::table('permission_role')->insertOrIgnore($row));
    }

    public function down(): void
    {
        $this->forEachGrant('material', ['material_inspection.write'], fn (array $row) => DB::table('permission_role')->where($row)->delete());
        $this->forEachGrant('qaqc', self::REVOKED_FROM_QAQC, fn (array $row) => DB::table('permission_role')->insertOrIgnore($row));
        DB::table('permissions')->where('code', 'material_inspection.write')->update(['group_name' => 'qaqc']);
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
