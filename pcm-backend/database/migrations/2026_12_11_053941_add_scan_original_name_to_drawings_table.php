<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    /**
     * Nama asli berkas CAD/PDF yang diunggah. Berkas disimpan dengan nama UUID,
     * jadi tanpa kolom ini layar hanya bisa menampilkan nama acak.
     */
    public function up(): void
    {
        Schema::table('drawings', function (Blueprint $table) {
            $table->string('scan_original_name')->nullable()->after('scan_path');
        });
    }

    public function down(): void
    {
        Schema::table('drawings', function (Blueprint $table) {
            $table->dropColumn('scan_original_name');
        });
    }
};
