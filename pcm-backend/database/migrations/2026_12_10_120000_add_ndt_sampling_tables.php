<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

/**
 * D-8 (b): persentase NDT per line dan sampel NDT per welder.
 *
 * - ndt_extents: persen pemeriksaan RT/UT/PT per line dalam satu project.
 *   Line tanpa baris di sini dianggap 100% (perilaku lama tidak berubah).
 * - joints.ndt_selected: joint dipilih sebagai sampel NDT (acak, penalti
 *   progressive sampling, atau seluruh lot). Diisi server, bukan dari form.
 * - joints.ndt_reason: alasan pemilihan (RANDOM, PENALTY_1, PENALTY_2, FULL_LOT).
 */
return new class extends Migration
{
    public function up(): void
    {
        Schema::create('ndt_extents', function (Blueprint $table) {
            $table->id();
            $table->foreignId('project_id')->constrained()->cascadeOnDelete();
            $table->string('line_no', 128);
            $table->unsignedTinyInteger('percent');
            $table->foreignId('updated_by')->nullable()->constrained('users')->nullOnDelete();
            $table->timestamps();

            $table->unique(['project_id', 'line_no'], 'ndt_extents_project_line_unique');
        });

        Schema::table('joints', function (Blueprint $table) {
            $table->boolean('ndt_selected')->default(false)->after('repair_cycle');
            $table->string('ndt_reason', 16)->nullable()->after('ndt_selected');
        });
    }

    public function down(): void
    {
        Schema::table('joints', function (Blueprint $table) {
            $table->dropColumn(['ndt_selected', 'ndt_reason']);
        });

        Schema::dropIfExists('ndt_extents');
    }
};
