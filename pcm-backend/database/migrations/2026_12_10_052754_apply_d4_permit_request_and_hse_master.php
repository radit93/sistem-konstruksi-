<?php

use App\Services\HseService;
use App\Support\AccessCatalog;
use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

return new class extends Migration
{
    /**
     * D-4 (a): izin hse.permit.request untuk pelaksana, dan daftar pilihan HSE
     * dipindah ke master system_parameters supaya bisa diubah admin.
     */
    public function up(): void
    {
        AccessCatalog::install();

        $now = now();
        foreach (HseService::MASTER_CATEGORIES as $key => $category) {
            if (DB::table('system_parameters')->where('category', $category)->exists()) {
                continue;
            }

            $sort = 0;
            foreach (HseService::DEFAULTS[$key] as $code => $name) {
                DB::table('system_parameters')->insert([
                    'category' => $category,
                    'code' => $code,
                    'name' => $name,
                    'sort_order' => $sort++,
                    'is_active' => true,
                    'created_at' => $now,
                    'updated_at' => $now,
                ]);
            }
        }
    }

    public function down(): void
    {
        DB::table('system_parameters')
            ->whereIn('category', array_values(HseService::MASTER_CATEGORIES))
            ->delete();

        $permissionId = DB::table('permissions')->where('code', 'hse.permit.request')->value('id');
        if ($permissionId) {
            DB::table('permission_role')->where('permission_id', $permissionId)->delete();
            DB::table('permissions')->where('id', $permissionId)->delete();
        }
    }
};
