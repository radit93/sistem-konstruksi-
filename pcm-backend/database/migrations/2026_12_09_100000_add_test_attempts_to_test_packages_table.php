<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    /**
     * Riwayat percobaan uji tekan per paket. Paket FAILED boleh diuji ulang
     * dengan parameter baru; tanpa riwayat ini parameter uji yang gagal hilang.
     */
    public function up(): void
    {
        Schema::table('test_packages', function (Blueprint $table) {
            $table->json('test_attempts')->nullable()->after('reinstated');
        });
    }

    public function down(): void
    {
        Schema::table('test_packages', function (Blueprint $table) {
            $table->dropColumn('test_attempts');
        });
    }
};
