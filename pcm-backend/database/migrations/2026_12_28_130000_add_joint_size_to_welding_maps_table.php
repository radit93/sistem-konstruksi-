<?php

use App\Models\WeldingMap;
use App\Services\TdiCalculator;
use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

/**
 * Menambahkan kolom joint_size pada welding_maps untuk menyimpan ukuran NPS tunggal
 * yang dipilih secara eksplisit pada joint (terutama saat material memiliki 2+ ukuran
 * seperti Tee Reducer, Reducer, atau Weldolet), lalu mengisi baris lama dari dia_inch.
 */
return new class extends Migration
{
    public function up(): void
    {
        if (! Schema::hasColumn('welding_maps', 'joint_size')) {
            Schema::table('welding_maps', function (Blueprint $table) {
                $table->string('joint_size', 32)->nullable()->after('size');
            });
        }

        $calc = app(TdiCalculator::class);
        $formatInch = static function (float $val): string {
            $rounded = round($val, 2);
            $fractions = [0.13 => '1/8"', 0.25 => '1/4"', 0.38 => '3/8"', 0.5 => '1/2"', 0.75 => '3/4"'];
            foreach ($fractions as $dec => $label) {
                if (abs($rounded - $dec) < 0.02) {
                    return $label;
                }
            }
            $whole = (int) floor($rounded);
            $rem = round($rounded - $whole, 2);
            foreach ($fractions as $dec => $label) {
                if ($whole > 0 && abs($rem - $dec) < 0.02) {
                    return $whole.'-'.$label;
                }
            }

            return rtrim(rtrim(number_format($rounded, 2, '.', ''), '0'), '.').'"';
        };

        DB::transaction(function () use ($calc, $formatInch) {
            WeldingMap::query()->orderBy('id')->chunkById(200, function ($maps) use ($calc, $formatInch) {
                foreach ($maps as $map) {
                    if (trim((string) $map->joint_size) !== '') {
                        continue;
                    }
                    $di = (float) ($map->dia_inch ?? 0);
                    if ($di <= 0) {
                        continue;
                    }

                    $options = $calc->extractJointNpsOptions([
                        'mat_a_size' => $map->mat_a_size,
                        'mat_b_size' => $map->mat_b_size,
                        'size' => $map->size,
                    ]);

                    $matched = null;
                    foreach ($options as $opt) {
                        $inch = $calc->parseInch($opt);
                        if ($inch !== null && abs($inch - $di) <= 0.02) {
                            $matched = $opt;
                            break;
                        }
                    }

                    $jointSize = $matched ?: $formatInch($di);
                    $map->forceFill([
                        'joint_size' => $jointSize,
                        'size' => $jointSize,
                    ])->save();
                }
            });
        });
    }

    public function down(): void
    {
        if (Schema::hasColumn('welding_maps', 'joint_size')) {
            Schema::table('welding_maps', function (Blueprint $table) {
                $table->dropColumn('joint_size');
            });
        }
    }
};
