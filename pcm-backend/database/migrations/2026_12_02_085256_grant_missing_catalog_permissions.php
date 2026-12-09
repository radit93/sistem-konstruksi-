<?php

use App\Support\AccessCatalog;
use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

return new class extends Migration
{
    /**
     * Matriks akses pernah bertambah tanpa migrasi, jadi database lama
     * kekurangan izin (misalnya inspection.view untuk Test Package). Dilengkapi
     * sekali di sini; setelah ini perubahan dari layar admin tidak ditimpa.
     */
    public function up(): void
    {
        AccessCatalog::install();

        $roleIds = DB::table('roles')->pluck('id', 'code');
        $permissionIds = DB::table('permissions')->pluck('id', 'code');

        foreach (AccessCatalog::matrix() as $roleCode => $codes) {
            foreach (array_unique($codes) as $code) {
                DB::table('permission_role')->insertOrIgnore([
                    'role_id' => $roleIds[$roleCode],
                    'permission_id' => $permissionIds[$code],
                ]);
            }
        }
    }

    public function down(): void
    {
        // Pemberian izin tidak dibatalkan: tidak bisa dibedakan dari izin yang
        // sudah ada sebelumnya.
    }
};
