<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

/**
 * Material Flange punya Class (master flange_class) di samping Schedule.
 */
return new class extends Migration
{
    public function up(): void
    {
        Schema::table('welding_maps', function (Blueprint $table) {
            if (! Schema::hasColumn('welding_maps', 'mat_a_class')) {
                $table->string('mat_a_class', 32)->nullable()->after('mat_a_sch');
            }
            if (! Schema::hasColumn('welding_maps', 'mat_b_class')) {
                $table->string('mat_b_class', 32)->nullable()->after('mat_b_sch');
            }
        });
    }

    public function down(): void
    {
        Schema::table('welding_maps', function (Blueprint $table) {
            $table->dropColumn(['mat_a_class', 'mat_b_class']);
        });
    }
};
