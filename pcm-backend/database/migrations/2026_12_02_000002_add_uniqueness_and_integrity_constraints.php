<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        $this->dedupeDrawings();
        $this->dedupeBillOfMaterials();

        Schema::table('drawings', function (Blueprint $table) {
            $table->unique(['project_id', 'drawing_no'], 'drawings_project_drawing_unique');
        });

        Schema::table('bill_of_materials', function (Blueprint $table) {
            $table->unique(['drawing_id', 'item_no'], 'bill_of_materials_drawing_item_unique');
        });

        Schema::table('inspections', function (Blueprint $table) {
            $table->unique('report_no', 'inspections_report_no_unique');
        });
    }

    public function down(): void
    {
        Schema::table('inspections', function (Blueprint $table) {
            $table->dropUnique('inspections_report_no_unique');
        });

        // MariaDB memakai unique composite sebagai index penopang FK, sehingga
        // index FK tunggal yang semula ada dibuat ulang sebelum unique dilepas.
        Schema::table('bill_of_materials', function (Blueprint $table) {
            $table->index('drawing_id', 'bill_of_materials_drawing_id_foreign');
        });

        Schema::table('bill_of_materials', function (Blueprint $table) {
            $table->dropUnique('bill_of_materials_drawing_item_unique');
        });

        Schema::table('drawings', function (Blueprint $table) {
            $table->index('project_id', 'drawings_project_id_foreign');
        });

        Schema::table('drawings', function (Blueprint $table) {
            $table->dropUnique('drawings_project_drawing_unique');
        });
    }

    private function dedupeDrawings(): void
    {
        $duplicates = DB::table('drawings')
            ->select('project_id', 'drawing_no', DB::raw('MIN(id) as keep_id'))
            ->whereNotNull('project_id')
            ->groupBy('project_id', 'drawing_no')
            ->havingRaw('COUNT(*) > 1')
            ->get();

        foreach ($duplicates as $duplicate) {
            $discardIds = DB::table('drawings')
                ->where('project_id', $duplicate->project_id)
                ->where('drawing_no', $duplicate->drawing_no)
                ->where('id', '<>', $duplicate->keep_id)
                ->pluck('id');

            foreach (['bill_of_materials', 'engineering_boqs', 'document_controls', 'material_issuings', 'welding_maps'] as $table) {
                if (Schema::hasTable($table) && Schema::hasColumn($table, 'drawing_id')) {
                    DB::table($table)->whereIn('drawing_id', $discardIds)->update(['drawing_id' => $duplicate->keep_id]);
                }
            }

            DB::table('drawings')->whereIn('id', $discardIds)->delete();
        }
    }

    private function dedupeBillOfMaterials(): void
    {
        $duplicates = DB::table('bill_of_materials')
            ->select('drawing_id', 'item_no', DB::raw('COUNT(*) as total'))
            ->whereNotNull('drawing_id')
            ->groupBy('drawing_id', 'item_no')
            ->havingRaw('COUNT(*) > 1')
            ->get();

        foreach ($duplicates as $duplicate) {
            $rows = DB::table('bill_of_materials')
                ->where('drawing_id', $duplicate->drawing_id)
                ->where('item_no', $duplicate->item_no)
                ->orderByDesc('qty')
                ->orderBy('id')
                ->get();

            $keep = $rows->first();
            $nextItemNo = (int) DB::table('bill_of_materials')
                ->where('drawing_id', $duplicate->drawing_id)
                ->pluck('item_no')
                ->map(fn ($itemNo): int => (int) $itemNo)
                ->max();

            foreach ($rows->slice(1) as $row) {
                // Pipa 2" dan 4", atau spool berbeda, adalah kebutuhan terpisah
                // walau nomor itemnya sama; hanya salinan persis yang dihapus.
                $sameComponent = collect([
                    'component_type', 'material_standard_id', 'spool_no', 'size', 'rating_sch',
                    'material_spec', 'description', 'unit',
                ])->every(fn (string $field): bool => (string) $row->{$field} === (string) $keep->{$field})
                    && DB::table('material_issuings')->where('bom_id', $row->id)->doesntExist();

                if ($sameComponent) {
                    DB::table('bill_of_materials')->where('id', $row->id)->delete();

                    continue;
                }

                $nextItemNo++;
                DB::table('bill_of_materials')->where('id', $row->id)->update([
                    'item_no' => (string) $nextItemNo,
                ]);
            }
        }
    }
};
