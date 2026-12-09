<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;

class PipeSchedule extends Model
{
    protected $fillable = [
        'nominal_size',
        'nps_mm',
        'od_mm',
        'schedule',
        'wall_mm',
        'weight_kg_m',
    ];

    /**
     * Ambil ukuran nominal dari teks bebas dengan format master:
     * '4"', '4 inch', '4"-8"' -> '4'; '3/4"' -> '3/4'; '1-1/2"', '1.5' -> '1 1/2'.
     */
    public static function normalizeSize(?string $size): ?string
    {
        $size = trim((string) $size);

        if (preg_match('/^(\d+)[\s-]+(\d+\/\d+)/', $size, $matches)) {
            return $matches[1].' '.$matches[2];
        }

        if (preg_match('/^\d+\/\d+/', $size, $matches)) {
            return $matches[0];
        }

        if (preg_match('/^(\d+)\.(\d+)/', $size, $matches)) {
            $whole = (int) $matches[1];
            $fraction = [
                '125' => '1/8', '25' => '1/4', '375' => '3/8', '5' => '1/2', '75' => '3/4',
            ][rtrim($matches[2], '0')] ?? null;

            return trim(($whole > 0 ? $whole : '').' '.$fraction) ?: null;
        }

        return preg_match('/^\d+/', $size, $matches) ? $matches[0] : null;
    }

    /**
     * Normalkan schedule: 'SCH40', 'Sch. 40', '40' -> 'Sch 40'; STD/XS/XXS tetap.
     */
    public static function normalizeSchedule(?string $schedule): ?string
    {
        $value = strtoupper(trim((string) $schedule));

        if ($value === '') {
            return null;
        }

        if (preg_match('/^(?:SCH\.?\s*)?(\d{2,3})$/', $value, $matches)) {
            return 'Sch '.$matches[1];
        }

        if (in_array($value, ['STD', 'XS', 'XXS'], true)) {
            return $value;
        }

        return null;
    }

    public static function lookup(?string $size, ?string $schedule): ?self
    {
        $size = self::normalizeSize($size);
        $schedule = self::normalizeSchedule($schedule);

        if (! $size || ! $schedule) {
            return null;
        }

        return self::query()
            ->where('nominal_size', $size)
            ->where('schedule', $schedule)
            ->first();
    }

    /**
     * Lengkapi data BOM pipa dengan OD, wall thickness, dan berat dari master.
     *
     * @param  array<string, mixed>  $data
     * @return array<string, mixed>
     */
    public static function enrichBom(array $data): array
    {
        $component = strtolower((string) ($data['component_type'] ?? ''));

        if (! str_contains($component, 'pipe')) {
            return $data;
        }

        $schedule = self::lookup(
            $data['size'] ?? null,
            $data['rating_sch'] ?? ($data['schedule_rating'] ?? null)
        );

        if (! $schedule) {
            return $data;
        }

        $data['od_mm'] = $schedule->od_mm;
        $data['wall_mm'] = $schedule->wall_mm;
        $data['weight_kg'] = round(((float) ($data['qty'] ?? 0)) * (float) $schedule->weight_kg_m, 2);

        return $data;
    }
}
