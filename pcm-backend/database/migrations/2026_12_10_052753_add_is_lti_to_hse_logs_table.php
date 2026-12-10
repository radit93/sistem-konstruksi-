<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    /**
     * Insiden yang menyebabkan hari kerja hilang (Lost Time Injury) mereset
     * hitungan safe man-hours.
     */
    public function up(): void
    {
        Schema::table('hse_logs', function (Blueprint $table) {
            $table->boolean('is_lti')->default(false)->after('severity');
        });
    }

    public function down(): void
    {
        Schema::table('hse_logs', function (Blueprint $table) {
            $table->dropColumn('is_lti');
        });
    }
};
