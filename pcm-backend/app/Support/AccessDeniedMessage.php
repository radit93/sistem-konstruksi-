<?php

namespace App\Support;

use App\Models\Permission;
use Throwable;

/**
 * Pesan 403 untuk pengguna: kode izin (misalnya stock.view) diganti label
 * yang dikenal pengguna (misalnya "Lihat Material Control"), supaya kode
 * internal tidak bocor ke layar (P-12, E-05).
 */
class AccessDeniedMessage
{
    private const CODE_PATTERN = '/\b[a-z][a-z_]*(?:\.[a-z_]+)+\b/';

    public static function friendly(string $message): string
    {
        if (! preg_match(self::CODE_PATTERN, $message, $firstMatch)) {
            return $message;
        }

        preg_match_all(self::CODE_PATTERN, $message, $matches);
        $codes = array_values(array_unique($matches[0]));
        if ($codes === []) {
            return $message;
        }

        try {
            $labels = Permission::query()->whereIn('code', $codes)->pluck('label', 'code')->all();
        } catch (Throwable) {
            $labels = [];
        }

        return (string) preg_replace_callback(
            self::CODE_PATTERN,
            fn (array $match): string => isset($labels[$match[0]]) ? '"'.$labels[$match[0]].'"' : 'izin terkait',
            $message
        );
    }
}
