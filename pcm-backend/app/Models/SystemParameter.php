<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;

class SystemParameter extends Model
{
    /**
     * Isian form standar WPS yang disimpan di kolom details.
     *
     * @var list<string>
     */
    public const WPS_DETAIL_KEYS = [
        'revision', 'process', 'pqr_no', 'p_no', 'filler',
        'thickness_min', 'thickness_max', 'position', 'preheat_min_c', 'pwht',
    ];

    /** @var list<string> */
    public const WPS_POSITIONS = ['1G', '2G', '3G', '4G', '5G', '6G', 'ALL'];

    protected $fillable = [
        'category',
        'code',
        'name',
        'description',
        'details',
        'sort_order',
        'is_active',
    ];

    protected $casts = [
        'is_active' => 'boolean',
        'sort_order' => 'integer',
        'details' => 'array',
    ];

    protected static function booted(): void
    {
        static::saving(function (SystemParameter $parameter): void {
            if ($parameter->category !== 'wps' || ! is_array($parameter->details)) {
                return;
            }

            // Hanya kunci form WPS yang disimpan; keterangan disusun otomatis
            // supaya dropdown WPS di layar lain tetap informatif.
            $details = array_intersect_key($parameter->details, array_flip(self::WPS_DETAIL_KEYS));
            $parameter->details = $details;
            $parameter->description = self::wpsSummary($details) ?: $parameter->description;
        });
    }

    /**
     * Ringkasan WPS untuk kolom description, mis. "Rev 0 · GTAW + SMAW · P-No 1".
     *
     * @param  array<string, mixed>  $details
     */
    public static function wpsSummary(array $details): string
    {
        $parts = array_filter([
            filled($details['revision'] ?? null) ? 'Rev '.$details['revision'] : null,
            $details['process'] ?? null,
            filled($details['p_no'] ?? null) ? 'P-No '.$details['p_no'] : null,
        ], fn ($part) => filled($part));

        return mb_substr(implode(' · ', $parts), 0, 255);
    }
}
