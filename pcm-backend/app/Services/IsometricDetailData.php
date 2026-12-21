<?php

namespace App\Services;

class IsometricDetailData
{
    /** Summaries retain actual entered values; no range, schedule or class is inferred. */
    public function build(array $materials, iterable $maps): array
    {
        $values = ['sizes' => [], 'schedules' => [], 'classes' => []];
        foreach ($materials as $material) {
            foreach (['sizes' => 'size', 'schedules' => 'schedule', 'classes' => 'class'] as $target => $field) {
                $value = trim((string) ($material[$field] ?? ''));
                if ($value !== '' && ! in_array($value, $values[$target], true)) {
                    $values[$target][] = $value;
                }
            }
        }
        $spools = [];
        $joints = 0;
        $di = 0.0;
        foreach ($maps as $map) {
            $joints++;
            $di += (float) ($map['dia_inch'] ?? 0);
            $spool = strtoupper(trim((string) ($map['spool_no'] ?? '')));
            if ($spool !== '') {
                $spools[$spool] = true;
            }
        }

        return $values + ['joints' => $joints, 'spools' => count($spools), 'dia_inch' => round($di, 2)];
    }
}
