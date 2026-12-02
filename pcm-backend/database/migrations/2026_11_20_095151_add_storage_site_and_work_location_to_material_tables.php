<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Collection;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;
use Illuminate\Support\Str;

/**
 * Lokasi simpan (Workshop Sendiri / Sub Con / In Site) menjadi level di atas
 * jenis penyimpanan Open Yard / Warehouse, dan receiving mencatat lokasi
 * pengerjaan (plant area). Master pilihannya disimpan di system_parameters
 * agar bisa dikelola dari menu Admin > Master Parameter.
 */
return new class extends Migration
{
    public function up(): void
    {
        Schema::table('material_receivings', function (Blueprint $table) {
            $table->string('storage_site', 32)->default('WORKSHOP')->after('storage_type');
            $table->string('work_location', 128)->nullable()->after('storage_location');
        });

        Schema::table('material_storings', function (Blueprint $table) {
            $table->string('storage_site', 32)->default('WORKSHOP')->after('storage_type');
        });

        $sites = [
            ['code' => 'WORKSHOP', 'name' => 'Workshop Sendiri', 'sort_order' => 1],
            ['code' => 'SUBCON', 'name' => 'Sub Con', 'sort_order' => 2],
            ['code' => 'IN_SITE', 'name' => 'In Site', 'sort_order' => 3],
        ];
        foreach ($sites as $site) {
            $this->upsertParameter('storage_site', $site['code'], $site['name'], $site['sort_order']);
        }

        $areas = [
            'WORKSHOP' => [
                'Laydown Yard Bay 01', 'Laydown Yard Bay 02', 'Warehouse Rack A',
                'Warehouse Rack B', 'Warehouse Bay C', 'Warehouse Bin D/E',
            ],
            'SUBCON' => ['Gudang Sub Con', 'Laydown Sub Con'],
            'IN_SITE' => ['Laydown Area Site', 'Gudang Site'],
        ];
        foreach ($areas as $site => $names) {
            foreach (array_values($names) as $index => $name) {
                $this->upsertParameter("storage_area_{$site}", null, $name, $index + 1);
            }
        }

        // Nilai lama yang sudah dipakai transaksi tetap bisa dipilih di dropdown.
        $legacyAreas = DB::table('material_receivings')->pluck('storage_location')
            ->merge(DB::table('material_storings')->pluck('location_detail'));
        $this->upsertNames('storage_area_WORKSHOP', $legacyAreas);
        $this->upsertNames('material_vendor', DB::table('material_receivings')->pluck('vendor'));

        $packings = ['Bundle', 'Loose', 'Crate', 'Pallet', 'Box', 'Drum'];
        foreach ($packings as $index => $name) {
            $this->upsertParameter('packing_type', null, $name, $index + 1);
        }
        $this->upsertNames('packing_type', DB::table('material_receivings')->pluck('packing_type'));
    }

    public function down(): void
    {
        DB::table('system_parameters')
            ->whereIn('category', [
                'storage_site', 'storage_area_WORKSHOP', 'storage_area_SUBCON',
                'storage_area_IN_SITE', 'packing_type', 'material_vendor',
            ])
            ->delete();

        Schema::table('material_storings', function (Blueprint $table) {
            $table->dropColumn('storage_site');
        });

        Schema::table('material_receivings', function (Blueprint $table) {
            $table->dropColumn(['storage_site', 'work_location']);
        });
    }

    private function upsertParameter(string $category, ?string $code, string $name, int $sortOrder): void
    {
        DB::table('system_parameters')->updateOrInsert(
            ['category' => $category, 'name' => $name],
            [
                'code' => $code ?? Str::limit(Str::upper(Str::slug($name, '_')), 64, ''),
                'sort_order' => $sortOrder,
                'is_active' => true,
                'created_at' => now(),
                'updated_at' => now(),
            ],
        );
    }

    /**
     * @param  Collection<int, string|null>  $names
     */
    private function upsertNames(string $category, $names): void
    {
        $existing = DB::table('system_parameters')->where('category', $category)->count();

        $names->filter(fn ($name): bool => is_string($name) && trim($name) !== '')
            ->map(fn (string $name): string => Str::limit(trim($name), 128, ''))
            ->unique()
            ->values()
            ->each(function (string $name, int $index) use ($category, $existing): void {
                if (! DB::table('system_parameters')->where('category', $category)->where('name', $name)->exists()) {
                    $this->upsertParameter($category, null, $name, $existing + $index + 1);
                }
            });
    }
};
