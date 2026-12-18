<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    /**
     * Nomor drawing boleh sama dalam satu project bila sheet-nya berbeda
     * (mis. "2026-M-2836" Sheet 1 of 2 dan Sheet 2 of 2).
     *
     * - drawings.sheet_key: sheet ringkas ("1 of 2"), kolom turunan supaya
     *   "Sheet 1 of 2" dan "1 of 2" dianggap sama dan NULL tidak lolos unique.
     * - joints.drawing_id: joint menunjuk drawing lewat ID, karena nomor drawing
     *   saja tidak lagi cukup. drawing_ref = COALESCE(drawing_id, 0) masuk ke
     *   unique identitas joint supaya SP-01 J-01 boleh ada di tiap sheet.
     */
    public function up(): void
    {
        Schema::table('drawings', function (Blueprint $table) {
            $table->string('sheet_key', 64)
                ->storedAs("TRIM(REPLACE(LOWER(COALESCE(`sheet`, '')), 'sheet', ''))")
                ->after('sheet');
        });
        Schema::table('drawings', function (Blueprint $table) {
            $table->unique(['project_id', 'drawing_no', 'sheet_key'], 'drawings_project_drawing_sheet_unique');
        });
        Schema::table('drawings', function (Blueprint $table) {
            $table->dropUnique('drawings_project_drawing_unique');
        });

        Schema::table('joints', function (Blueprint $table) {
            // Tanpa ON DELETE SET NULL: MariaDB melarang kolom turunan dari kolom FK beraksi.
            // Drawing yang masih punya joint memang tidak boleh dihapus (assertDrawingDeletable).
            $table->foreignId('drawing_id')->nullable()->after('project_id')->constrained('drawings');
        });

        // Joint project: drawing dengan nomor yang sama di project yang sama (saat ini pasti satu).
        DB::statement('UPDATE joints j JOIN drawings d ON d.project_id = j.project_id AND d.drawing_no = j.drawing_no SET j.drawing_id = d.id WHERE j.drawing_id IS NULL');
        // Joint lama tanpa project: hanya bila nomornya dipakai tepat satu drawing.
        DB::statement('UPDATE joints j JOIN (SELECT drawing_no, MIN(id) AS id FROM drawings GROUP BY drawing_no HAVING COUNT(*) = 1) d ON d.drawing_no = j.drawing_no SET j.drawing_id = d.id WHERE j.drawing_id IS NULL AND j.project_id IS NULL');

        Schema::table('joints', function (Blueprint $table) {
            $table->unsignedBigInteger('drawing_ref')->storedAs('COALESCE(`drawing_id`, 0)')->after('drawing_no');
        });
        Schema::table('joints', function (Blueprint $table) {
            $table->unique(['project_id', 'drawing_no', 'drawing_ref', 'spool_key', 'seq'], 'joints_identity_sheet_unique');
        });
        Schema::table('joints', function (Blueprint $table) {
            $table->dropUnique('joints_identity_unique');
        });
    }

    public function down(): void
    {
        Schema::table('joints', function (Blueprint $table) {
            $table->unique(['project_id', 'drawing_no', 'spool_key', 'seq'], 'joints_identity_unique');
        });
        Schema::table('joints', function (Blueprint $table) {
            $table->dropUnique('joints_identity_sheet_unique');
            $table->dropColumn('drawing_ref');
            $table->dropConstrainedForeignId('drawing_id');
        });

        Schema::table('drawings', function (Blueprint $table) {
            $table->unique(['project_id', 'drawing_no'], 'drawings_project_drawing_unique');
        });
        Schema::table('drawings', function (Blueprint $table) {
            $table->dropUnique('drawings_project_drawing_sheet_unique');
            $table->dropColumn('sheet_key');
        });
    }
};
