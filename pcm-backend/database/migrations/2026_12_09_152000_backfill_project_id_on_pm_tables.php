<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        // 1. Backfill engineering_boqs & bill_of_materials from their drawing's project_id first.
        foreach (['engineering_boqs', 'bill_of_materials'] as $table) {
            if (! Schema::hasTable($table) || ! Schema::hasColumn($table, 'project_id') || ! Schema::hasColumn($table, 'drawing_id')) {
                continue;
            }

            $rows = DB::table($table)
                ->whereNull('project_id')
                ->whereNotNull('drawing_id')
                ->select('id', 'drawing_id')
                ->get();

            foreach ($rows as $row) {
                $drawingProjectId = DB::table('drawings')->where('id', $row->drawing_id)->value('project_id');
                if ($drawingProjectId) {
                    DB::table($table)->where('id', $row->id)->update(['project_id' => $drawingProjectId]);
                }
            }
        }

        // 2. Backfill legacy PM rows created before multi-project support.
        // Only backfill if there is at least one project; use the earliest project.
        $defaultProjectId = Schema::hasTable('projects')
            ? DB::table('projects')->orderBy('id')->value('id')
            : null;

        if (! $defaultProjectId) {
            return;
        }

        foreach (['scopes', 'daily_progress', 'budget_items', 'project_milestones', 'engineering_boqs', 'bill_of_materials'] as $table) {
            if (Schema::hasTable($table) && Schema::hasColumn($table, 'project_id')) {
                DB::table($table)
                    ->whereNull('project_id')
                    ->update(['project_id' => $defaultProjectId]);
            }
        }
    }

    public function down(): void
    {
        // Data backfill only; do not erase project associations on rollback.
    }
};
