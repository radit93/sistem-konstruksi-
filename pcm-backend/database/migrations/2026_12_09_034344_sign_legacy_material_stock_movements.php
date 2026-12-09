<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

return new class extends Migration
{
    /**
     * Movement lama mencatat qty keluar sebagai angka positif. Sejak M-6 qty
     * bertanda sesuai pengaruhnya pada saldo (masuk +, keluar -), jadi baris
     * keluar yang lama dibalik tandanya:
     * - OUT (issuing);
     * - REVERSAL dari inspeksi (stok ditarik karena tidak lolos QC);
     * - OPENING kedua per lot (stok keluar pada saldo awal).
     */
    public function up(): void
    {
        $this->flip('qty > 0');
    }

    public function down(): void
    {
        $this->flip('qty < 0');
    }

    private function flip(string $condition): void
    {
        DB::table('material_stock_movements')
            ->where('type', 'OUT')
            ->whereRaw($condition)
            ->update(['qty' => DB::raw('-qty')]);

        DB::table('material_stock_movements')
            ->where('type', 'REVERSAL')
            ->where('reference_type', 'inspection')
            ->whereRaw($condition)
            ->update(['qty' => DB::raw('-qty')]);

        $firstOpeningIds = DB::table('material_stock_movements')
            ->where('type', 'OPENING')
            ->groupBy('material_storing_id')
            ->selectRaw('MIN(id) as id')
            ->pluck('id');

        DB::table('material_stock_movements')
            ->where('type', 'OPENING')
            ->whereNotIn('id', $firstOpeningIds)
            ->whereRaw($condition)
            ->update(['qty' => DB::raw('-qty')]);
    }
};
