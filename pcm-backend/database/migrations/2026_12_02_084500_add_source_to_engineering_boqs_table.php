<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    /**
     * Tandai asal baris BOQ supaya sinkron dari Welding Map hanya mengganti
     * baris buatannya sendiri, bukan item yang diketik Engineering.
     */
    public function up(): void
    {
        if (! Schema::hasColumn('engineering_boqs', 'source')) {
            Schema::table('engineering_boqs', function (Blueprint $table) {
                $table->string('source', 16)->default('MANUAL')->after('status');
            });
        }

        // Sinkron versi lama selalu menulis APPROVED tanpa ada yang menyetujui,
        // jadi statusnya dikembalikan ke estimasi agar bisa disinkron ulang.
        DB::table('engineering_boqs')
            ->where(function ($query) {
                $query->where(fn ($shop) => $shop
                    ->where('item_code', 'BOQ-ENG-FAB-01')
                    ->where('work_scope', 'like', 'Workshop Spool Fabrication (%'))
                    ->orWhere(fn ($field) => $field
                        ->where('item_code', 'BOQ-ENG-ERE-01')
                        ->where('work_scope', 'like', 'Field Installation & Erection (%'));
            })
            ->update(['source' => 'AUTO', 'status' => 'ESTIMATED']);
    }

    public function down(): void
    {
        Schema::table('engineering_boqs', function (Blueprint $table) {
            $table->dropColumn('source');
        });
    }
};
