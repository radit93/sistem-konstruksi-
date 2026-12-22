<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

return new class extends Migration
{
    public function up(): void
    {
        DB::table('material_standards')
            ->where('category', 'Elbow Long Radius')
            ->update(['category' => 'Elbow LR']);

        DB::table('material_standards')
            ->where('category', 'Elbow Short Radius')
            ->update(['category' => 'Elbow SR']);
    }

    public function down(): void
    {
        DB::table('material_standards')
            ->where('category', 'Elbow LR')
            ->update(['category' => 'Elbow Long Radius']);

        DB::table('material_standards')
            ->where('category', 'Elbow SR')
            ->update(['category' => 'Elbow Short Radius']);
    }
};
