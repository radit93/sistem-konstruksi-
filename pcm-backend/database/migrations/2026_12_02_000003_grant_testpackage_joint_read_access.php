<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

return new class extends Migration
{
    /**
     * Role Test Package perlu membaca joint lintas departemen untuk menghitung
     * kesiapan hydrotest, tanpa mendapat hak tulis joint penuh.
     */
    public function up(): void
    {
        $roleId = DB::table('roles')->where('code', 'testpackage')->value('id');

        if (! $roleId) {
            return;
        }

        foreach (['joint.view', 'joint.cross'] as $code) {
            $permissionId = DB::table('permissions')->where('code', $code)->value('id');

            if ($permissionId) {
                DB::table('permission_role')->insertOrIgnore([
                    'role_id' => $roleId,
                    'permission_id' => $permissionId,
                ]);
            }
        }
    }

    public function down(): void
    {
        $roleId = DB::table('roles')->where('code', 'testpackage')->value('id');

        if (! $roleId) {
            return;
        }

        $permissionIds = DB::table('permissions')
            ->whereIn('code', ['joint.view', 'joint.cross'])
            ->pluck('id');

        DB::table('permission_role')
            ->where('role_id', $roleId)
            ->whereIn('permission_id', $permissionIds)
            ->delete();
    }
};
