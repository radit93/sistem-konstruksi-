<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

/**
 * Data teknis tambahan per master, dipakai form standar WPS (revisi, proses,
 * PQR, P-No, filler, range tebal, posisi, preheat, PWHT). Kategori lain kosong.
 */
return new class extends Migration
{
    public function up(): void
    {
        Schema::table('system_parameters', function (Blueprint $table) {
            $table->json('details')->nullable()->after('description');
        });
    }

    public function down(): void
    {
        Schema::table('system_parameters', function (Blueprint $table) {
            $table->dropColumn('details');
        });
    }
};
