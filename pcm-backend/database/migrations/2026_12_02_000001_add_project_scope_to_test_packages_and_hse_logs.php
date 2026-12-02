<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        if (! Schema::hasColumn('test_packages', 'project_id')) {
            Schema::table('test_packages', function (Blueprint $table) {
                $table->foreignId('project_id')->nullable()->after('id')->constrained('projects')->nullOnDelete();
            });
        }

        if (! Schema::hasColumn('hse_logs', 'project_id')) {
            Schema::table('hse_logs', function (Blueprint $table) {
                $table->foreignId('project_id')->nullable()->after('id')->constrained('projects')->nullOnDelete();
            });
        }

        // Backfill paket uji lama dari job_no yang tercantum di pkg_no, lalu line drawing.
        $projects = DB::table('projects')->select('id', 'job_no')->whereNotNull('job_no')->get();

        foreach (DB::table('test_packages')->whereNull('project_id')->get() as $package) {
            $projectId = null;

            foreach ($projects as $project) {
                if ($project->job_no !== '' && str_contains((string) $package->pkg_no, (string) $project->job_no)) {
                    $projectId = $project->id;
                    break;
                }
            }

            if (! $projectId && $package->line_no) {
                $projectId = DB::table('drawings')
                    ->where('line_no', $package->line_no)
                    ->whereNotNull('project_id')
                    ->value('project_id');
            }

            if ($projectId) {
                DB::table('test_packages')->where('id', $package->id)->update(['project_id' => $projectId]);
            }
        }

        // Log HSE lama tidak menyimpan relasi project. Baris legacy dibiarkan
        // NULL agar tidak salah project; API mewajibkan project_id untuk data baru.

        $duplicates = DB::table('test_packages')
            ->select('project_id', 'pkg_no', DB::raw('MIN(id) as keep_id'))
            ->whereNotNull('project_id')
            ->groupBy('project_id', 'pkg_no')
            ->havingRaw('COUNT(*) > 1')
            ->get();

        foreach ($duplicates as $duplicate) {
            DB::table('test_packages')
                ->where('project_id', $duplicate->project_id)
                ->where('pkg_no', $duplicate->pkg_no)
                ->where('id', '<>', $duplicate->keep_id)
                ->delete();
        }

        Schema::table('test_packages', function (Blueprint $table) {
            $table->unique(['project_id', 'pkg_no'], 'test_packages_project_pkg_unique');
        });
    }

    public function down(): void
    {
        // Unique (project_id, pkg_no) adalah satu-satunya index penopang FK
        // project_id, jadi FK dilepas sebelum unique dihapus.
        Schema::table('test_packages', function (Blueprint $table) {
            $table->dropForeign(['project_id']);
        });

        Schema::table('test_packages', function (Blueprint $table) {
            $table->dropUnique('test_packages_project_pkg_unique');
            $table->dropColumn('project_id');
        });

        Schema::table('hse_logs', function (Blueprint $table) {
            $table->dropConstrainedForeignId('project_id');
        });
    }
};
