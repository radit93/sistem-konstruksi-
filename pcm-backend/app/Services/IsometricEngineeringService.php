<?php

namespace App\Services;

use App\Http\Controllers\CrudController;
use App\Models\BillOfMaterial;
use App\Models\Drawing;
use App\Models\EngineeringBoq;
use App\Models\WeldingMap;
use App\Support\MaterialText;
use Illuminate\Support\Facades\DB;
use Illuminate\Validation\ValidationException;

class IsometricEngineeringService
{
    /** Quantities are grouped by drawing and work/material scope, never by drawing number alone. */
    public function quantities(iterable $maps): array
    {
        $groups = [];
        foreach ($maps as $map) {
            $location = $map['location'] ?? 'Shop';
            $cleanGroup = fn ($raw): string => in_array(strtoupper(trim((string) $raw)), ['', 'N/A', 'NA', '-'], true)
                ? ''
                : trim((string) $raw);
            $material = $cleanGroup($map['mat_a_group'] ?? '') ?: $cleanGroup($map['mat_b_group'] ?? '') ?: 'Belum ditentukan';
            $code = 'ISO-'.substr(sha1($location.'|'.$material), 0, 12);
            $groups[$code] ??= ['item_code' => $code, 'work_scope' => $location.' ('.$material.')', 'material_group' => $material, 'dia_inch_total' => 0.0, 'joints_count' => 0, 'spools' => []];
            $groups[$code]['dia_inch_total'] += (float) ($map['dia_inch'] ?? 0);
            $groups[$code]['joints_count']++;
            $spool = trim((string) ($map['spool_no'] ?? ''));
            if ($spool !== '') {
                $groups[$code]['spools'][($map['drawing_id'] ?? '').'|'.$spool] = true;
            }
        }
        foreach ($groups as &$group) {
            $group['spools_count'] = count($group['spools']);
            $group['dia_inch_total'] = round($group['dia_inch_total'], 2);
            unset($group['spools']);
        }

        return array_values($groups);
    }

    /** Resolve material references from the ISO list; client descriptions cannot override the source. */
    public function resolveMaterials(array $rows, array $materials): array
    {
        $byKey = collect($materials)->keyBy('key');
        foreach ($rows as $i => &$row) {
            foreach (['a', 'b'] as $side) {
                $key = $row["mat_{$side}_key"] ?? null;
                $item = trim((string) ($row["mat_{$side}_item"] ?? ''));
                $spec = trim((string) ($row["mat_{$side}_spec"] ?? ''));
                if (($key === null || $key === '') && $item === '' && $spec === '') {
                    continue;
                }
                $material = $key ? $byKey->get($key) : null;
                if (! $material) {
                    throw ValidationException::withMessages(["joints.{$i}.mat_{$side}_key" => 'Pilih material dari daftar material Isometric ini.']);
                }
                foreach (['item' => 'component_type', 'spec' => 'material_spec', 'size' => 'size', 'sch' => 'schedule', 'class' => 'class', 'group' => 'material_group', 'category' => 'category'] as $field => $source) {
                    $row["mat_{$side}_{$field}"] = $material[$source] ?? null;
                }
            }
        }

        return $rows;
    }

    public function sync(Drawing $drawing): void
    {
        DB::transaction(function () use ($drawing) {
            $drawing = Drawing::query()->lockForUpdate()->findOrFail($drawing->id);
            if ($drawing->material_items !== null) {
                $this->syncBom($drawing);
            }
            Drawing::query()
                ->where('project_id', $drawing->project_id)
                ->where('drawing_type', 'ISOMETRIC')
                ->orderBy('id')
                ->get()
                ->each(fn (Drawing $iso) => $this->syncBoq($iso));
        });
    }

    private function syncBom(Drawing $drawing): void
    {
        $existing = BillOfMaterial::query()->where('drawing_id', $drawing->id)->lockForUpdate()->get();
        $kept = [];
        foreach ($drawing->material_items as $material) {
            $row = $existing->firstWhere('iso_material_key', $material['key']);
            if (! $row && ! empty($material['bom_id'])) {
                $row = $existing->firstWhere('id', (int) $material['bom_id']);
                if (! $row) {
                    throw ValidationException::withMessages(['materials' => 'Material BOM bukan milik Isometric ini. Muat ulang form.']);
                }
            }
            $class = CrudController::hasClassItem($material['component_type'] ?? null)
                ? (trim((string) ($material['class'] ?? '')) ?: null)
                : null;
            $hasQty = array_key_exists('qty', $material) && $material['qty'] !== null && $material['qty'] !== '';
            $hasUnit = array_key_exists('unit', $material) && trim((string) $material['unit']) !== '';
            $attributes = [
                'project_id' => $drawing->project_id, 'drawing_id' => $drawing->id,
                'material_standard_id' => $material['material_standard_id'] ?? null,
                'component_type' => $material['component_type'], 'material_spec' => $material['material_spec'],
                'description' => trim($material['component_type'].' '.$material['material_spec'].' '.$material['size']),
                'size' => $material['size'], 'rating_sch' => $material['schedule'] ?? null,
                'class' => $class,
                'spool_no' => $material['spool_no'] ?? null,
                'source' => 'ISOMETRIC', 'iso_material_key' => $material['key'],
                'department_id' => $drawing->department_id,
            ];
            if ($hasQty) {
                $attributes['qty'] = $material['qty'];
            }
            if ($hasUnit) {
                $attributes['unit'] = MaterialText::unit((string) $material['unit']);
            }
            if ($row) {
                $kept[] = $row->id;
                $changed = (clone $row)->fill($attributes)->isDirty(array_diff(array_keys($attributes), ['source', 'iso_material_key']));
                if ($row->activeIssuings()->exists()) {
                    $row->forceFill(['iso_material_key' => $material['key'], 'needs_review' => $changed])->save();

                    continue;
                }
                $row->fill($attributes)->forceFill(['needs_review' => false])->save();
            } else {
                $defaults = [
                    'qty' => $hasQty ? $material['qty'] : 0,
                    'unit' => $hasUnit ? MaterialText::unit((string) $material['unit']) : '',
                    'unit_price' => 0,
                    'needs_review' => false,
                ];
                $created = BillOfMaterial::create($attributes + $defaults);
                $kept[] = $created->id;
            }
        }
        foreach ($existing->whereNotNull('iso_material_key')->whereNotIn('id', $kept) as $row) {
            if ($row->activeIssuings()->exists()) {
                $row->forceFill(['needs_review' => true])->save();
            } else {
                $row->delete();
            }
        }
    }

    private function syncBoq(Drawing $drawing): void
    {
        $quantities = $this->quantities(WeldingMap::query()->where('drawing_id', $drawing->id)->get()->toArray());
        $rates = $drawing->project?->engineering_rates ?? [];
        $existing = EngineeringBoq::query()->where('project_id', $drawing->project_id)->where('drawing_id', $drawing->id)->where('source', 'ISO')->lockForUpdate()->get();
        $kept = [];
        foreach ($quantities as $quantity) {
            $row = $existing->firstWhere('item_code', $quantity['item_code']);
            $rate = (float) ($rates[$quantity['item_code']] ?? 0);
            $attributes = $quantity + [
                'project_id' => $drawing->project_id, 'drawing_id' => $drawing->id,
                'line_no' => $drawing->line_no, 'rate_per_di' => $rate, 'weight_kg' => 0,
                'welding_cost_total' => 0, 'total_amount' => round($quantity['dia_inch_total'] * $rate, 2),
                'source' => 'ISO', 'department_id' => $drawing->department_id,
            ];
            if ($row) {
                $kept[] = $row->id;
                if ($row->status !== 'ESTIMATED') {
                    $row->forceFill(['needs_review' => (clone $row)->fill($attributes)->isDirty(array_keys($attributes))])->save();
                } else {
                    $row->fill($attributes)->forceFill(['needs_review' => false])->save();
                }
            } else {
                $created = EngineeringBoq::create($attributes + ['status' => 'ESTIMATED', 'needs_review' => false]);
                $kept[] = $created->id;
            }
        }
        foreach ($existing->whereNotIn('id', $kept) as $row) {
            if ($row->status !== 'ESTIMATED') {
                $row->forceFill(['needs_review' => true])->save();
            } else {
                $row->delete();
            }
        }
        // Old project-wide estimates must not be added to ISO-derived volumes a second time.
        EngineeringBoq::query()->where('project_id', $drawing->project_id)->where('source', 'AUTO')->update(['needs_review' => true]);
    }
}
