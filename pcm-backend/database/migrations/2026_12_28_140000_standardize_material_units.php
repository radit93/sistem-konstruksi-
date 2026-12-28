<?php

use App\Support\MaterialText;
use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

/**
 * Menyeragamkan master satuan material (`system_parameters` category `material_unit`)
 * dan seluruh kolom `unit` transaksi/BOM ke satu kode kanonik huruf kecil
 * (`meter`, `pcs`, `kg`, `set`, `box`, `drum`), menghilangkan duplikasi seperti
 * `pcs` vs `pieces`/`Pieces`/`buah`.
 */
return new class extends Migration
{
    public function up(): void
    {
        $canonicalUnits = [
            'meter' => ['name' => 'Meter', 'sort_order' => 1],
            'pcs' => ['name' => 'Pieces', 'sort_order' => 2],
            'kg' => ['name' => 'Kilogram', 'sort_order' => 3],
            'set' => ['name' => 'Set', 'sort_order' => 4],
            'box' => ['name' => 'Box', 'sort_order' => 5],
            'drum' => ['name' => 'Drum', 'sort_order' => 6],
        ];

        DB::transaction(function () use ($canonicalUnits) {
            if (Schema::hasTable('system_parameters')) {
                $existing = DB::table('system_parameters')
                    ->where('category', 'material_unit')
                    ->orderBy('id')
                    ->get();

                $keptByCode = [];
                $deleteIds = [];

                foreach ($existing as $row) {
                    $normalizedCode = MaterialText::unit((string) ($row->code ?: $row->name));
                    $normalizedName = MaterialText::unit((string) $row->name);
                    $target = array_key_exists($normalizedCode, $canonicalUnits)
                        ? $normalizedCode
                        : (array_key_exists($normalizedName, $canonicalUnits) ? $normalizedName : trim((string) $row->code));

                    if ($target === '') {
                        $deleteIds[] = $row->id;

                        continue;
                    }

                    if (isset($keptByCode[$target])) {
                        $deleteIds[] = $row->id;

                        continue;
                    }

                    $keptByCode[$target] = $row->id;
                    $meta = $canonicalUnits[$target] ?? null;

                    DB::table('system_parameters')
                        ->where('id', $row->id)
                        ->update([
                            'code' => $target,
                            'name' => $meta['name'] ?? $row->name,
                            'sort_order' => $meta['sort_order'] ?? $row->sort_order,
                            'is_active' => true,
                            'updated_at' => now(),
                        ]);
                }

                if ($deleteIds !== []) {
                    DB::table('system_parameters')->whereIn('id', $deleteIds)->delete();
                }

                foreach ($canonicalUnits as $code => $meta) {
                    if (isset($keptByCode[$code])) {
                        continue;
                    }

                    DB::table('system_parameters')->insert([
                        'category' => 'material_unit',
                        'code' => $code,
                        'name' => $meta['name'],
                        'sort_order' => $meta['sort_order'],
                        'is_active' => true,
                        'created_at' => now(),
                        'updated_at' => now(),
                    ]);
                }
            }

            $tablesWithUnit = [
                'bill_of_materials',
                'piping_class_templates',
                'material_receivings',
                'material_storings',
                'material_issuings',
                'material_returns',
                'material_movements',
                'stock_items',
                'stock_moves',
            ];

            foreach ($tablesWithUnit as $table) {
                if (! Schema::hasTable($table) || ! Schema::hasColumn($table, 'unit')) {
                    continue;
                }

                DB::table($table)
                    ->whereNotNull('unit')
                    ->where('unit', '!=', '')
                    ->orderBy('id')
                    ->chunkById(500, function ($rows) use ($table) {
                        foreach ($rows as $row) {
                            $normalized = MaterialText::unit((string) $row->unit);
                            if ($normalized !== '' && $normalized !== (string) $row->unit) {
                                DB::table($table)
                                    ->where('id', $row->id)
                                    ->update(['unit' => $normalized]);
                            }
                        }
                    });
            }
        });
    }

    public function down(): void
    {
        // Normalisasi data bersifat korektif dan idempotent.
    }
};
