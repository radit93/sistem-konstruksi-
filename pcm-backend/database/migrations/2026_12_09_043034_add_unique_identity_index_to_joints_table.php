<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    /**
     * Satu joint per (project, drawing, spool, seq). spool_no boleh kosong,
     * dan unique index MySQL menganggap NULL selalu berbeda, jadi kuncinya
     * memakai kolom turunan spool_key = COALESCE(spool_no, '').
     */
    public function up(): void
    {
        $duplicates = DB::table('joints')
            ->selectRaw("project_id, drawing_no, COALESCE(spool_no, '') AS spool, seq, COUNT(*) AS total")
            ->whereNotNull('project_id')
            ->whereNotNull('seq')
            ->groupByRaw("project_id, drawing_no, COALESCE(spool_no, ''), seq")
            ->havingRaw('COUNT(*) > 1')
            ->limit(10)
            ->get();

        if ($duplicates->isNotEmpty()) {
            $list = $duplicates
                ->map(fn ($row): string => "project {$row->project_id} / {$row->drawing_no} / spool '{$row->spool}' / seq {$row->seq} ({$row->total}x)")
                ->implode('; ');

            throw new RuntimeException("Joint duplikat harus dirapikan sebelum unique index dibuat: {$list}");
        }

        Schema::table('joints', function (Blueprint $table) {
            $table->string('spool_key')->storedAs("COALESCE(`spool_no`, '')")->after('spool_no');
            $table->unique(['project_id', 'drawing_no', 'spool_key', 'seq'], 'joints_identity_unique');
        });
    }

    public function down(): void
    {
        Schema::table('joints', function (Blueprint $table) {
            $table->dropUnique('joints_identity_unique');
            $table->dropColumn('spool_key');
        });
    }
};
