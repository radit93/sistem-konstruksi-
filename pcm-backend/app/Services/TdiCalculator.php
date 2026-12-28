<?php

namespace App\Services;

use Illuminate\Support\Collection;

/**
 * Perhitungan TDI / Dia-Inch per kategori/spec material berdasarkan jumlah ujung las nyata.
 *
 * Catatan penting:
 * - Nilai dari kalkulator ini adalah ESTIMASI KOMPONEN (dari BOM / material Isometric).
 * - JANGAN dijumlahkan langsung ke welding_maps.dia_inch (DI aktual per joint las),
 *   karena akan menyebabkan double-counting saat kedua ujung Elbow/Reducer/Tee dicatat sebagai joint.
 */
class TdiCalculator
{
    /**
     * Ubah satu string ukuran seperti 4", 1/2", atau 1-1/2" menjadi angka inci desimal.
     */
    public function parseInch(?string $size): ?float
    {
        $clean = trim(str_replace(['"', '”', '″', "'", 'inch', 'in'], '', strtolower((string) $size)));
        if ($clean === '') {
            return null;
        }
        if (preg_match('/^(\d+)[-\s]+(\d+)\/(\d+)$/', $clean, $m) && (int) $m[3] > 0) {
            return (int) $m[1] + ((int) $m[2] / (int) $m[3]);
        }
        if (preg_match('/^(\d+)\/(\d+)$/', $clean, $m) && (int) $m[2] > 0) {
            return (int) $m[1] / (int) $m[2];
        }
        if (is_numeric($clean)) {
            return (float) $clean;
        }

        return null;
    }

    /**
     * Pecah ukuran tunggal atau gabungan (mis. 6" x 4", 2-1/2" x 1-1/2") menjadi daftar inci.
     *
     * @return list<float>
     */
    public function parseSizes(?string $size): array
    {
        $text = trim((string) $size);
        if ($text === '') {
            return [];
        }
        $parts = preg_split('/\s*[x×]\s*/iu', $text) ?: [$text];
        $sizes = [];
        foreach ($parts as $part) {
            $inch = $this->parseInch($part);
            if ($inch !== null && $inch > 0) {
                $sizes[] = $inch;
            }
        }

        return $sizes;
    }

    /**
     * Tentukan aturan TDI untuk satu jenis material berdasarkan kategori/nama/schedule.
     *
     * @return array{key: string, label: string, formula: string, welded_ends: int, is_non_welded: bool}
     */
    public function ruleFor(?string $category, ?string $componentType = null, ?string $schedule = null): array
    {
        $text = strtolower(trim(($category ?? '').' '.($componentType ?? '')));
        $sch = strtolower(trim((string) $schedule));

        if ($text === '') {
            return $this->rule('unknown', 'Belum diketahui', 'Periksa kategori', 0, false);
        }

        if (preg_match('/\b(gasket|fastener|bolt|nut|stud|washer|consumable|electrode|wire|rod)\b/', $text)) {
            return $this->rule('non_welded', 'Non-welded / Habis Pakai', '0 DI', 0, true);
        }

        if (str_contains($text, 'pipe') || str_contains($text, 'pipa')) {
            return $this->rule('pipe', 'Pipe', 'Per joint las', 0, false);
        }

        if (str_contains($text, 'tee reducer') || str_contains($text, 'reducing tee') || str_contains($text, 'teered')) {
            return $this->rule('tee_reducer', 'Tee Reducer', '(2 × Run) + Branch', 3, false);
        }

        if (str_contains($text, 'tee')) {
            return $this->rule('tee', 'Tee (Equal)', '3 × NPS', 3, false);
        }

        if (str_contains($text, 'reducer')) {
            return $this->rule('reducer', 'Reducer (Conc / Ecc)', 'Large + Small', 2, false);
        }

        if (str_contains($text, 'elbow') || str_contains($text, 'bend')) {
            return $this->rule('elbow', 'Elbow (LR / SR)', '2 × NPS', 2, false);
        }

        if (str_contains($text, 'flange') && ! str_contains($text, 'valve')) {
            return $this->rule('flange', 'Flange (WN / SO / SW)', '1 × NPS', 1, false);
        }

        if (str_contains($text, 'valve')) {
            $isWelded = (bool) preg_match('/\b(bw|sw|butt\s*weld|socket\s*weld|welded)\b/', $sch.' '.$text);
            $isFlanged = (bool) preg_match('/\b(flanged|rf|ff|rtj)\b/', $sch.' '.$text);
            if ($isWelded && ! $isFlanged) {
                return $this->rule('valve_welded', 'Valve (BW / SW)', '2 × NPS', 2, false);
            }

            return $this->rule('valve_flanged', 'Valve (Flanged)', '0 DI (pada flange)', 0, true);
        }

        if (preg_match('/\b(weldolet|sockolet|threadolet|elbolet|olet|branch\s*olet)\b/', $text)) {
            return $this->rule('weldolet', 'Weldolet / Branch-olet', '1 × Branch NPS', 1, false);
        }

        if (preg_match('/\b(coupling|union)\b/', $text)) {
            return $this->rule('fitting_coupling', 'Coupling / Union', '2 × NPS', 2, false);
        }

        if (preg_match('/\b(cap|stub\s*end)\b/', $text)) {
            return $this->rule('fitting_cap', 'Cap / Stub End', '1 × NPS', 1, false);
        }

        if (str_contains($text, 'fitting')) {
            return $this->rule('fitting', 'Fitting (umum)', '1 × NPS (cek tipe)', 1, false);
        }

        return $this->rule('unknown', 'Lainnya', 'Periksa jenis ujung las', 0, false);
    }

    /**
     * Hitung TDI untuk satu item material/BOM.
     *
     * @param  array<string, mixed>  $item
     * @return array{rule_key: string, rule_label: string, formula: string, welded_ends: int, unit_di: float, qty: float, total_di: float, is_non_welded: bool, note: string}
     */
    public function calculateItem(array $item): array
    {
        $category = $item['category'] ?? null;
        $componentType = $item['component_type'] ?? ($item['description'] ?? null);
        $schedule = $item['schedule'] ?? ($item['rating_sch'] ?? null);
        $size = $item['size'] ?? null;
        $qty = isset($item['qty']) && is_numeric($item['qty']) ? (float) $item['qty'] : 0.0;

        $rule = $this->ruleFor($category, $componentType, $schedule);
        $sizes = $this->parseSizes($size);
        $unitDi = $this->computeUnitDi($rule['key'], $sizes);
        $effectiveQty = $qty > 0 ? $qty : 0.0;
        $totalDi = round($unitDi * $effectiveQty, 2);

        $note = match ($rule['key']) {
            'pipe' => 'Dihitung dari titik las pada Welding Map, bukan panjang pipa.',
            'valve_flanged' => 'Valve flanged tidak menambah DI las karena dihitung pada 2 flange pasangannya.',
            'non_welded' => 'Tidak memiliki sambungan las.',
            'reducer' => count($sizes) >= 2 ? 'Menggunakan Large + Small.' : 'Satu ukuran terbaca; isi ukuran Large x Small untuk akurasi penuh.',
            'tee_reducer' => count($sizes) >= 2 ? 'Menggunakan (2 × Run) + Branch.' : 'Satu ukuran terbaca; isi ukuran Run x Branch untuk akurasi penuh.',
            'weldolet' => count($sizes) >= 2 ? 'Menggunakan ukuran branch (terkecil).' : 'Menggunakan ukuran tercantum sebagai branch.',
            'fitting' => 'Cek apakah Cap/Stub End (1×) atau Coupling/Union (2×).',
            default => '',
        };

        return [
            'rule_key' => $rule['key'],
            'rule_label' => $rule['label'],
            'formula' => $rule['formula'],
            'welded_ends' => $rule['welded_ends'],
            'unit_di' => round($unitDi, 2),
            'qty' => $effectiveQty,
            'total_di' => $totalDi,
            'is_non_welded' => $rule['is_non_welded'],
            'note' => $note,
        ];
    }

    /**
     * Ringkas Total DI aktual dari welding_maps per Isometric dibagi per ukuran (urut numerik inci).
     *
     * @param  iterable<int, mixed>  $maps
     * @return list<array{drawing_id: int|null, iso_drawing_no: string, sheet: string, line_no: string, total_joints: int, total_di: float, sizes: list<array{size: string, inch: float, joints: int, total_di: float}>}>
     */
    public function summarizeByDrawingAndSize(iterable $maps): array
    {
        $collection = $maps instanceof Collection ? $maps : collect($maps);

        $grouped = $collection->groupBy(function ($map) {
            $drawingId = is_array($map) ? ($map['drawing_id'] ?? null) : ($map->drawing_id ?? null);
            $iso = is_array($map) ? ($map['iso_drawing_no'] ?? '') : ($map->iso_drawing_no ?? '');
            $sheet = is_array($map) ? ($map['sheet'] ?? '') : ($map->sheet ?? '');

            return $drawingId ? 'id:'.$drawingId : 'legacy:'.$iso.'|'.$sheet;
        });

        $result = [];
        foreach ($grouped as $group) {
            $first = $group->first();
            $drawingId = is_array($first) ? ($first['drawing_id'] ?? null) : ($first->drawing_id ?? null);
            $iso = (string) (is_array($first) ? ($first['iso_drawing_no'] ?? '-') : ($first->iso_drawing_no ?? '-'));
            $sheet = (string) (is_array($first) ? ($first['sheet'] ?? '-') : ($first->sheet ?? '-'));
            $lineNo = (string) (is_array($first) ? ($first['line_no'] ?? '-') : ($first->line_no ?? '-'));

            $bySize = [];
            $totalDi = 0.0;
            foreach ($group as $map) {
                $sizeRaw = trim((string) (is_array($map) ? ($map['size'] ?? '') : ($map->size ?? '')));
                $sizeLabel = $sizeRaw !== '' ? $sizeRaw : '-';
                $di = (float) (is_array($map) ? ($map['dia_inch'] ?? 0) : ($map->dia_inch ?? 0));
                $inch = $this->parseInch($this->parseSizes($sizeLabel)[0] ?? null);
                $parsedSizes = $this->parseSizes($sizeLabel);
                $sortInch = count($parsedSizes) > 0 ? max($parsedSizes) : ($inch ?? 0.0);

                $bySize[$sizeLabel] ??= [
                    'size' => $sizeLabel,
                    'inch' => $sortInch,
                    'joints' => 0,
                    'total_di' => 0.0,
                ];
                $bySize[$sizeLabel]['joints']++;
                $bySize[$sizeLabel]['total_di'] += $di;
                $totalDi += $di;
            }

            $sizes = array_values($bySize);
            usort($sizes, fn (array $a, array $b) => ($a['inch'] <=> $b['inch']) ?: strnatcasecmp($a['size'], $b['size']));
            foreach ($sizes as &$entry) {
                $entry['total_di'] = round($entry['total_di'], 2);
            }
            unset($entry);

            $result[] = [
                'drawing_id' => $drawingId ? (int) $drawingId : null,
                'iso_drawing_no' => $iso !== '' ? $iso : '-',
                'sheet' => $sheet !== '' ? $sheet : '-',
                'line_no' => $lineNo !== '' ? $lineNo : '-',
                'total_joints' => $group->count(),
                'total_di' => round($totalDi, 2),
                'sizes' => $sizes,
            ];
        }

        usort($result, fn (array $a, array $b) => strnatcasecmp($a['iso_drawing_no'], $b['iso_drawing_no'])
            ?: strnatcasecmp($a['sheet'], $b['sheet']));

        return $result;
    }

    /**
     * @param  list<float>  $sizes
     */
    private function computeUnitDi(string $ruleKey, array $sizes): float
    {
        if (count($sizes) === 0) {
            return 0.0;
        }
        $max = max($sizes);
        $min = min($sizes);

        return match ($ruleKey) {
            'elbow' => 2 * $max,
            'reducer' => count($sizes) >= 2 ? $max + $min : 2 * $max,
            'tee' => 3 * $max,
            'tee_reducer' => count($sizes) >= 2 ? (2 * $max) + $min : 3 * $max,
            'flange', 'fitting_cap', 'fitting' => 1 * $max,
            'valve_welded', 'fitting_coupling' => 2 * $max,
            'weldolet' => count($sizes) >= 2 ? $min : $max,
            default => 0.0,
        };
    }

    /**
     * Ekstrak daftar ukuran NPS unik dari mat_a_size dan mat_b_size untuk pilihan Ukuran Joint.
     *
     * @param  array<string, mixed>  $row
     * @return list<string>
     */
    public function extractJointNpsOptions(array $row): array
    {
        $rawSources = [
            (string) ($row['mat_a_size'] ?? ''),
            (string) ($row['mat_b_size'] ?? ''),
        ];
        if (trim(implode('', $rawSources)) === '') {
            $rawSources[] = (string) ($row['size'] ?? '');
        }

        $seen = [];
        $options = [];
        foreach ($rawSources as $source) {
            $text = trim($source);
            if ($text === '') {
                continue;
            }
            $parts = preg_split('/\s*[x×]\s*/iu', $text) ?: [$text];
            foreach ($parts as $part) {
                $token = trim($part);
                $inch = $this->parseInch($token);
                if ($inch === null || $inch <= 0) {
                    continue;
                }
                $key = sprintf('%.4f', $inch);
                if (isset($seen[$key])) {
                    continue;
                }
                $seen[$key] = true;
                $cleanToken = rtrim(str_replace(['”', '″'], '"', $token));
                $options[] = str_ends_with($cleanToken, '"') ? $cleanToken : $cleanToken.'"';
            }
        }

        return $options;
    }

    /**
     * Bernilai true bila salah satu material memiliki 2+ ukuran (mis. Tee Reducer 6"x3", Reducer, Weldolet)
     * atau ukuran Material A dan Material B berbeda, sehingga Engineer wajib memilih Ukuran Joint secara manual.
     *
     * @param  array<string, mixed>  $row
     */
    public function needsManualJointSize(array $row): bool
    {
        $sizesA = $this->parseSizes((string) ($row['mat_a_size'] ?? ''));
        $sizesB = $this->parseSizes((string) ($row['mat_b_size'] ?? ''));
        if (count($sizesA) >= 2 || count($sizesB) >= 2) {
            return true;
        }
        if (count($sizesA) === 1 && count($sizesB) === 1 && abs($sizesA[0] - $sizesB[0]) > 0.0001) {
            return true;
        }

        return false;
    }

    /**
     * Hitung Dia-Inch untuk satu baris joint pada Welding Map (mat_a vs mat_b).
     *
     * Prioritas 1: jika joint_size eksplisit diisi, gunakan 1 × NPS joint_size tersebut.
     * Fallback (data lama tanpa joint_size):
     * - Weldolet / Branch-olet: 1 × ukuran branch (ukuran terkecil jika header × branch).
     * - Sambungan fitting multi-port (Tee Reducer, Reducer, Tee, dll.): port bersinggungan atau sisi non-fitting.
     *
     * @param  array<string, mixed>  $row
     */
    public function calculateJointDiaInch(array $row): float
    {
        $explicitInch = $this->parseInch(isset($row['joint_size']) ? (string) $row['joint_size'] : null);
        if ($explicitInch !== null && $explicitInch > 0) {
            return round($explicitInch, 2);
        }

        $sizesA = $this->parseSizes((string) ($row['mat_a_size'] ?? ''));
        $sizesB = $this->parseSizes((string) ($row['mat_b_size'] ?? ''));
        $allSizes = array_values(array_filter(array_merge($sizesA, $sizesB), fn ($v) => $v > 0));
        if (count($allSizes) === 0) {
            $allSizes = $this->parseSizes((string) ($row['size'] ?? ''));
        }
        if (count($allSizes) === 0) {
            return 0.0;
        }

        $max = max($allSizes);
        $min = min($allSizes);
        $distinctDifferent = abs($max - $min) > 0.0001;

        $textA = strtolower(trim((string) ($row['mat_a_category'] ?? '').' '.(string) ($row['mat_a_item'] ?? '')));
        $textB = strtolower(trim((string) ($row['mat_b_category'] ?? '').' '.(string) ($row['mat_b_item'] ?? '')));
        $combinedText = trim($textA.' '.$textB);

        if (preg_match('/\b(weldolet|sockolet|threadolet|elbolet|olet|branch\s*olet)\b/', $combinedText)) {
            return round($distinctDifferent ? $min : $max, 2);
        }

        if (count($sizesA) > 0 && count($sizesB) > 0) {
            $common = [];
            foreach ($sizesA as $sa) {
                foreach ($sizesB as $sb) {
                    if (abs($sa - $sb) <= 0.0001) {
                        $common[] = $sa;
                    }
                }
            }
            if (count($common) > 0) {
                return round(max($common), 2);
            }

            $isMultiA = (bool) preg_match('/\b(reducer|tee)\b/', $textA);
            $isMultiB = (bool) preg_match('/\b(reducer|tee)\b/', $textB);
            if ($isMultiA !== $isMultiB) {
                return round(max($isMultiA ? $sizesB : $sizesA), 2);
            }
        }

        return round($max, 2);
    }

    /**
     * @return array{key: string, label: string, formula: string, welded_ends: int, is_non_welded: bool}
     */
    private function rule(string $key, string $label, string $formula, int $weldedEnds, bool $isNonWelded): array
    {
        return [
            'key' => $key,
            'label' => $label,
            'formula' => $formula,
            'welded_ends' => $weldedEnds,
            'is_non_welded' => $isNonWelded,
        ];
    }
}
