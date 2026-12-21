<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::table('drawings', function (Blueprint $table) {
            $table->json('material_items')->nullable();
        });
        Schema::table('projects', function (Blueprint $table) {
            $table->json('engineering_rates')->nullable();
        });
        Schema::table('welding_maps', function (Blueprint $table) {
            $table->string('mat_a_key', 64)->nullable();
            $table->string('mat_b_key', 64)->nullable();
        });
        Schema::table('bill_of_materials', function (Blueprint $table) {
            $table->string('iso_material_key', 64)->nullable();
            $table->boolean('needs_review')->default(false);
            $table->unique(['drawing_id', 'iso_material_key']);
        });
        Schema::table('engineering_boqs', function (Blueprint $table) {
            $table->boolean('needs_review')->default(false);
        });
    }

    public function down(): void
    {
        Schema::table('engineering_boqs', fn (Blueprint $table) => $table->dropColumn('needs_review'));
        Schema::table('bill_of_materials', function (Blueprint $table) {
            $table->dropUnique(['drawing_id', 'iso_material_key']);
            $table->dropColumn(['iso_material_key', 'needs_review']);
        });
        Schema::table('welding_maps', fn (Blueprint $table) => $table->dropColumn(['mat_a_key', 'mat_b_key']));
        Schema::table('projects', fn (Blueprint $table) => $table->dropColumn('engineering_rates'));
        Schema::table('drawings', fn (Blueprint $table) => $table->dropColumn('material_items'));
    }
};
