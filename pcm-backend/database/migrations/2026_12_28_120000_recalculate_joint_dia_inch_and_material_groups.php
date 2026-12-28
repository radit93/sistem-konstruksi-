<?php

use App\Http\Controllers\CrudController;
use App\Models\Drawing;
use App\Models\Joint;
use App\Models\MaterialStandard;
use App\Models\WeldingMap;
use App\Services\IsometricEngineeringService;
use App\Services\TdiCalculator;
use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

/**
 * Hitung ulang dia_inch per joint pada welding_maps & joints setelah perbaikan rumus
 * sambungan tunggal (Tee Reducer & Reducer tidak lagi memakai rumus seluruh fitting per joint),
 * dan normalkan material_group bernilai 'N/A' ke grup material sebenarnya.
 */
return new class extends Migration
{
    public function up(): void
    {
        $calc = app(TdiCalculator::class);
        $standards = MaterialStandard::query()->get(['specification', 'code', 'material_group']);

        $inferGroup = function (?string $spec) use ($standards): string {
            $clean = trim((string) $spec);
            if ($clean === '') {
                return '';
            }
            $lower = strtolower($clean);
            foreach ($standards as $std) {
                $group = trim((string) $std->material_group);
                if ($group === '' || in_array(strtoupper($group), ['N/A', 'NA', '-'], true)) {
                    continue;
                }
                $stdSpec = strtolower(trim((string) $std->specification));
                $stdCode = strtolower(trim((string) $std->code));
                if ((strlen($stdSpec) >= 3 && (str_contains($lower, $stdSpec) || str_contains($stdSpec, $lower)))
                    || (strlen($stdCode) >= 2 && $lower === $stdCode)) {
                    return $group;
                }
            }
            if (preg_match('/A\s*790|A\s*815|UNS\s*S318|UNS\s*S322|DUPLEX/i', $clean)) {
                return 'Duplex';
            }
            if (preg_match('/A\s*312|A\s*182\s*F?3|A\s*403\s*WP3|SS\s*304|SS\s*316|TP\s*304|TP\s*316|CF8|STAINLESS/i', $clean)) {
                return 'Stainless Steel';
            }
            if (preg_match('/A\s*335|A\s*182\s*F(11|22|5|9|91)|ALLOY/i', $clean)) {
                return 'Alloy Steel';
            }
            if (preg_match('/A\s*106|A\s*105|A\s*216|\bWCB\b|A\s*234\s*WPB|A\s*53\b|API\s*5L|A\s*333|A\s*350\s*LF|A\s*420\s*WPL|CARBON/i', $clean)) {
                return 'Carbon Steel';
            }
            if (preg_match('/PVC|CPVC|HDPE|PP\b|PE100|FRP|GRE/i', $clean)) {
                return 'Non-Metallic';
            }

            return '';
        };

        $cleanGroup = fn (?string $group, ?string $spec): ?string => (
            ($trimmed = trim((string) $group)) !== '' && ! in_array(strtoupper($trimmed), ['N/A', 'NA', '-'], true)
                ? $trimmed
                : ($inferGroup($spec) ?: null)
        );

        $touchedProjectIds = [];
        DB::transaction(function () use ($calc, $cleanGroup, &$touchedProjectIds) {
            WeldingMap::query()->orderBy('id')->chunkById(200, function ($maps) use ($calc, $cleanGroup, &$touchedProjectIds) {
                foreach ($maps as $map) {
                    $newDi = $calc->calculateJointDiaInch([
                        'mat_a_category' => $map->mat_a_category,
                        'mat_a_item' => $map->mat_a_item,
                        'mat_a_size' => $map->mat_a_size,
                        'mat_b_category' => $map->mat_b_category,
                        'mat_b_item' => $map->mat_b_item,
                        'mat_b_size' => $map->mat_b_size,
                        'size' => $map->size,
                    ]);

                    $updates = [];
                    if ($newDi > 0 && abs((float) $map->dia_inch - $newDi) > 0.001) {
                        $updates['dia_inch'] = $newDi;
                    }
                    $groupA = $cleanGroup($map->mat_a_group, $map->mat_a_spec);
                    $groupB = $cleanGroup($map->mat_b_group, $map->mat_b_spec);
                    if ($groupA !== null && $groupA !== $map->mat_a_group) {
                        $updates['mat_a_group'] = $groupA;
                    }
                    if ($groupB !== null && $groupB !== $map->mat_b_group) {
                        $updates['mat_b_group'] = $groupB;
                    }

                    if ($updates !== []) {
                        $oldDi = (float) $map->dia_inch;
                        $map->forceFill($updates)->save();
                        if ($map->project_id) {
                            $touchedProjectIds[(int) $map->project_id] = true;
                        }

                        if (isset($updates['dia_inch']) && preg_match('/^J-(\d+)([A-Z]*)$/i', trim((string) $map->joint_no), $m)) {
                            $seq = (int) $m[1];
                            $suffix = strtoupper($m[2]);
                            Joint::query()
                                ->where('project_id', $map->project_id)
                                ->when($map->drawing_id, fn ($q) => $q->where('drawing_id', $map->drawing_id))
                                ->when(! $map->drawing_id && $map->iso_drawing_no, fn ($q) => $q->where('drawing_no', $map->iso_drawing_no))
                                ->where('spool_no', $map->spool_no)
                                ->where('seq', $seq)
                                ->where('joint_suffix', $suffix)
                                ->whereRaw('ABS(COALESCE(size_in, 0) - ?) < 0.01', [$oldDi])
                                ->update(['size_in' => $updates['dia_inch']]);
                        }
                    }
                }
            });
        });

        app(CrudController::class)->syncAllDrawingTotals();
        foreach (array_keys($touchedProjectIds) as $projectId) {
            $iso = Drawing::query()
                ->where('project_id', $projectId)
                ->where('drawing_type', 'ISOMETRIC')
                ->orderBy('id')
                ->first();
            if ($iso) {
                app(IsometricEngineeringService::class)->sync($iso);
            }
        }
    }

    /** Angka DI lama terhitung ganda pada fitting multi-port dan tidak perlu dikembalikan. */
    public function down(): void {}
};
