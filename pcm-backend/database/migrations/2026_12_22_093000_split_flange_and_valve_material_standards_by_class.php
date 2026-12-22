<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        if (! Schema::hasTable('material_standards')) {
            return;
        }

        $rows = DB::table('material_standards')
            ->where(function ($q) {
                $q->whereRaw('LOWER(category) LIKE ?', ['%flange%'])
                    ->orWhereRaw('LOWER(category) LIKE ?', ['%valve%']);
            })
            ->where('class', 'like', '%/%')
            ->orderBy('id')
            ->get();

        foreach ($rows as $row) {
            preg_match_all('/\b(\d+)\b/', (string) $row->class, $matches);
            $numbers = array_values(array_unique($matches[1] ?? []));
            if (count($numbers) < 2) {
                continue;
            }

            $baseCode = trim((string) $row->code);
            // Preserve the existing row ID (and all FKs) for the first class (e.g. Class 150).
            $first = array_shift($numbers);
            $firstCode = $this->uniqueCode($baseCode, $first, $row->id);
            DB::table('material_standards')
                ->where('id', $row->id)
                ->update([
                    'code' => $firstCode,
                    'class' => "Class {$first}",
                    'rating' => "{$first}#",
                    'rating_class' => "Class {$first}#",
                    'updated_at' => now(),
                ]);

            // Insert separate rows for each remaining class (e.g. Class 300).
            foreach ($numbers as $num) {
                $exists = DB::table('material_standards')
                    ->where('category', $row->category)
                    ->where('specification', $row->specification)
                    ->where('class', "Class {$num}")
                    ->exists();
                if ($exists) {
                    continue;
                }

                $insert = (array) $row;
                unset($insert['id']);
                $insert['code'] = $this->uniqueCode($baseCode, $num, null);
                $insert['class'] = "Class {$num}";
                $insert['rating'] = "{$num}#";
                $insert['rating_class'] = "Class {$num}#";
                $insert['created_at'] = now();
                $insert['updated_at'] = now();

                DB::table('material_standards')->insert($insert);
            }
        }
    }

    public function down(): void
    {
        // Intentional no-op: newly split rows may be referenced by BOM/drawing records.
    }

    private function uniqueCode(string $baseCode, string $classNum, ?int $ignoreId): string
    {
        $suffix = "-{$classNum}";
        $candidate = str_ends_with($baseCode, $suffix) ? $baseCode : $baseCode.$suffix;
        $code = $candidate;
        $n = 2;
        while (DB::table('material_standards')
            ->where('code', $code)
            ->when($ignoreId !== null, fn ($q) => $q->where('id', '!=', $ignoreId))
            ->exists()) {
            $code = "{$candidate}-{$n}";
            $n++;
        }

        return $code;
    }
};
