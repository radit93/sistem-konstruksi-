<?php

use App\Http\Controllers\CrudController;
use Illuminate\Database\Migrations\Migration;

/**
 * Estimasi spool/joint/dia-inch sudah dihapus (2026-12-15), tetapi drawing yang form
 * isometriknya belum disimpan ulang masih membawa angka estimasi lama (mis. header
 * Engineering 131 joint padahal joint nyata 35). Hitung ulang dari joint nyata.
 */
return new class extends Migration
{
    public function up(): void
    {
        app(CrudController::class)->syncAllDrawingTotals();
    }

    /** Angka estimasi lama tidak disimpan, jadi tidak bisa dikembalikan. */
    public function down(): void {}
};
