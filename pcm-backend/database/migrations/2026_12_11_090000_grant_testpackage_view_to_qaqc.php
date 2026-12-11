<?php

use App\Support\AccessCatalog;
use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

return new class extends Migration
{
    /**
     * D-11 (a): role qaqc boleh membaca Test Package (tanpa izin tulis).
     * AccessCatalog::install() hanya memberi role lama izin yang kodenya baru,
     * sedangkan testpackage.view sudah ada, jadi baris izin diisi langsung.
     */
    public function up(): void
    {
        AccessCatalog::install();

        $roleId = DB::table('roles')->where('code', 'qaqc')->value('id');
        $permissionId = DB::table('permissions')->where('code', 'testpackage.view')->value('id');

        if ($roleId && $permissionId) {
            DB::table('permission_role')->insertOrIgnore([
                'role_id' => $roleId,
                'permission_id' => $permissionId,
            ]);
        }
    }

    public function down(): void
    {
        $roleId = DB::table('roles')->where('code', 'qaqc')->value('id');
        $permissionId = DB::table('permissions')->where('code', 'testpackage.view')->value('id');

        if ($roleId && $permissionId) {
            DB::table('permission_role')
                ->where('role_id', $roleId)
                ->where('permission_id', $permissionId)
                ->delete();
        }
    }
};
