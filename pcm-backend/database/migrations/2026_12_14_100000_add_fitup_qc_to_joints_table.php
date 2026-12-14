<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

/**
 * D-9 (b): Fabrication mengajukan fit-up, QA/QC menyetujui atau menolak.
 * Hasil keputusan QC disimpan di joint; status FITUP_OK hanya lahir dari persetujuan.
 */
return new class extends Migration
{
    public function up(): void
    {
        Schema::table('joints', function (Blueprint $table) {
            $table->string('fitup_qc_status', 16)->nullable()->after('fitup_inspection_date');
            $table->string('fitup_qc_note', 255)->nullable()->after('fitup_qc_status');
        });
    }

    public function down(): void
    {
        Schema::table('joints', function (Blueprint $table) {
            $table->dropColumn(['fitup_qc_status', 'fitup_qc_note']);
        });
    }
};
