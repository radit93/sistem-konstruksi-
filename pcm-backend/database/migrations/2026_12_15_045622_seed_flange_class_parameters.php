<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

/**
 * Master Class flange (ASME B16.5) untuk form isometrik: Material yang item-nya Flange
 * memilih Class dari master ini, menggantikan Schedule. Nilai yang sudah ada tidak ditimpa.
 */
return new class extends Migration
{
    private const CLASSES = ['150', '300', '600', '900', '1500', '2500'];

    public function up(): void
    {
        $now = now();
        foreach (self::CLASSES as $index => $class) {
            $exists = DB::table('system_parameters')
                ->where('category', 'flange_class')
                ->where(fn ($query) => $query->where('code', "CL{$class}")->orWhere('name', "Class {$class}"))
                ->exists();
            if ($exists) {
                continue;
            }
            DB::table('system_parameters')->insert([
                'category' => 'flange_class',
                'code' => "CL{$class}",
                'name' => "Class {$class}",
                'description' => 'ASME B16.5',
                'sort_order' => ($index + 1) * 10,
                'is_active' => true,
                'created_at' => $now,
                'updated_at' => $now,
            ]);
        }
    }

    public function down(): void
    {
        DB::table('system_parameters')
            ->where('category', 'flange_class')
            ->whereIn('code', array_map(fn (string $class) => "CL{$class}", self::CLASSES))
            ->delete();
    }
};
