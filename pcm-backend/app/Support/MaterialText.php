<?php

namespace App\Support;

use App\Models\PipeSchedule;

/**
 * Normalisasi teks satuan dan ukuran material, supaya BOM Engineering ('buah',
 * '4"') bisa dicocokkan dengan lot gudang ('pcs', '4').
 */
class MaterialText
{
    public static function unit(?string $unit): string
    {
        $value = self::clean($unit);

        return match ($value) {
            'pcs', 'pc', 'buah', 'bh', 'ea', 'each', 'piece', 'pieces' => 'pcs',
            'm', 'mtr', 'meter', 'meters', 'metre' => 'meter',
            'kg', 'kgs', 'kilogram', 'kilograms', 'kilo' => 'kg',
            'set', 'sets' => 'set',
            'box', 'boxes' => 'box',
            'drum', 'drums' => 'drum',
            default => $value,
        };
    }

    /**
     * Daftar ukuran yang disebut dalam teks: '4", 4"' menjadi ['4'].
     *
     * @return array<int, string>
     */
    public static function sizes(?string $size): array
    {
        $parts = preg_split('/[,;&]|\s\/\s/', (string) $size) ?: [];

        return array_values(array_unique(array_filter(
            array_map(self::normalizeSize(...), $parts),
            fn (string $part): bool => $part !== ''
        )));
    }

    /**
     * Ukuran BOM boleh berupa daftar ('2", 4"') atau rentang ('2"-8"'); lot
     * cocok bila ukurannya termasuk di dalamnya.
     */
    public static function sizeMatches(?string $required, ?string $actual): bool
    {
        $requiredSizes = self::sizes($required);
        $actualSizes = self::sizes($actual);

        if ($requiredSizes === [] || $actualSizes === [] || array_intersect($requiredSizes, $actualSizes) !== []) {
            return true;
        }

        foreach ($requiredSizes as $range) {
            if (! preg_match('/^([\d .\/]+)-([\d .\/]+)$/', $range, $matches)) {
                continue;
            }

            $from = self::inches($matches[1]);
            $to = self::inches($matches[2]);

            foreach ($actualSizes as $candidate) {
                $value = self::inches($candidate);
                if ($from !== null && $to !== null && $value !== null && $value >= $from && $value <= $to) {
                    return true;
                }
            }
        }

        return false;
    }

    /**
     * Gabungkan daftar ukuran tanpa duplikat dan muat pada kolom BOM. Daftar
     * yang terlalu panjang diringkas menjadi rentang terkecil sampai terbesar.
     */
    public static function bomSize(?string $size, int $maxLength = 32): string
    {
        $raw = trim((string) $size);
        $sizes = self::sizes($raw);

        if (count($sizes) <= 1 && ! preg_match('/[,;&]/', $raw)) {
            return mb_substr($raw, 0, $maxLength);
        }

        $joined = implode(', ', array_map(fn (string $value): string => $value.'"', $sizes));

        if (mb_strlen($joined) <= $maxLength) {
            return $joined;
        }

        usort($sizes, fn (string $a, string $b): int => (self::inches($a) ?? 0) <=> (self::inches($b) ?? 0));

        return mb_substr($sizes[0].'"-'.end($sizes).'"', 0, $maxLength);
    }

    /**
     * Schedule/rating dalam bentuk baku: 'Sch 40', 'SCH40', dan '40' menjadi '40';
     * 'Sch STD' menjadi 'std'.
     */
    public static function schedule(?string $schedule): string
    {
        $value = str_replace(' ', '', self::clean($schedule));

        return (string) preg_replace('/^(sch\.?|schedule)/', '', $value);
    }

    private static function normalizeSize(string $size): string
    {
        $value = self::clean(str_replace(['”', '“', '″', "''", '"'], '', $size));
        $value = trim((string) preg_replace('/\b(inch|inches|in|nps)\b/', '', $value));
        $value = (string) preg_replace('/(\d)\s*-\s*(\d+\/\d+)/', '$1 $2', $value);
        $value = (string) preg_replace('/\s*([x-])\s*/', '$1', $value);

        // 1.5 dan 1 1/2 adalah ukuran yang sama.
        if (preg_match('/^\d+\.\d+$/', $value)) {
            return PipeSchedule::normalizeSize($value) ?? $value;
        }

        return $value;
    }

    private static function inches(string $size): ?float
    {
        if (! preg_match('/^(?:(\d+(?:\.\d+)?)(?:\s+|$))?(?:(\d+)\/(\d+))?$/', trim($size), $matches)) {
            return null;
        }

        $whole = (float) ($matches[1] ?? 0);
        $fraction = ! empty($matches[3]) ? (float) $matches[2] / (float) $matches[3] : 0.0;

        return $whole + $fraction > 0 ? $whole + $fraction : null;
    }

    private static function clean(?string $value): string
    {
        return mb_strtolower(trim((string) preg_replace('/\s+/', ' ', (string) $value)));
    }
}
