<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    /**
     * Pengaju boleh membatalkan adjustment yang masih PENDING. Pembatalan
     * dicatat terpisah dari approve/reject (status CANCELLED + waktu batal),
     * sehingga kolom approved_by tetap hanya berisi pemutus selain pengaju.
     */
    public function up(): void
    {
        Schema::table('material_adjustments', function (Blueprint $table) {
            $table->timestamp('cancelled_at')->nullable()->after('approved_at');
        });
    }

    public function down(): void
    {
        Schema::table('material_adjustments', function (Blueprint $table) {
            $table->dropColumn('cancelled_at');
        });
    }
};
