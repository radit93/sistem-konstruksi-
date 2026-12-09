<?php

namespace App\Services;

use App\Models\Department;
use App\Models\Drawing;
use App\Models\EngineeringBoq;
use App\Models\PipeSchedule;
use App\Models\PipeStandard;
use App\Models\WeldingMap;
use Illuminate\Database\Eloquent\Builder;
use Illuminate\Support\Collection;
use Illuminate\Support\Facades\DB;
use Illuminate\Validation\ValidationException;

class BoqSyncService
{
    /**
     * Tarif standar industri jasa las & fabrikasi per Dia-Inch (Rupiah).
     */
    public const RATE_SHOP_CS = 55000;

    public const RATE_FIELD_CS = 85000;

    public const RATE_SHOP_SS = 110000;

    public const RATE_FIELD_SS = 165000;

    /**
     * Sinkronkan item BOQ Engineering dari data aktual Welding Map per Drawing
     * atau Project. Hanya baris hasil sinkron (source AUTO) yang diganti; item
     * yang dibuat manual tidak pernah disentuh.
     *
     * Baris tingkat project mencakup semua drawing yang belum punya baris
     * sendiri, supaya satu joint tidak dihitung dua kali.
     *
     * @return Collection<int, EngineeringBoq>
     *
     * @throws ValidationException
     */
    public function sync(int $projectId, ?int $drawingId = null, ?int $departmentId = null): Collection
    {
        $maps = $this->projectMaps($projectId);
        $selected = $drawingId ? $maps->where('drawing_id', $drawingId) : $maps;
        // BOQ adalah dokumen Engineering: departemen baris mengikuti drawing,
        // atau ENG, bukan departemen siapa pun yang menekan tombol sinkron.
        $departmentId = ($drawingId ? Drawing::query()->whereKey($drawingId)->value('department_id') : null)
            ?? Department::query()->where('code', 'ENG')->value('id')
            ?? $departmentId;

        if ($selected->isEmpty()) {
            return collect();
        }

        $pipeStandards = PipeStandard::all();

        return DB::transaction(function () use ($projectId, $drawingId, $departmentId, $maps, $selected, $pipeStandards) {
            $projectRows = $this->autoRows($projectId)->whereNull('drawing_id');
            $refreshProjectRows = $drawingId && (clone $projectRows)->exists();
            $replaced = $drawingId
                ? $this->autoRows($projectId)->where(fn (Builder $query) => $query
                    ->where('drawing_id', $drawingId)
                    ->orWhereNull('drawing_id'))
                : $this->autoRows($projectId);

            if ((clone $replaced)->where('status', 'APPROVED')->exists()) {
                throw ValidationException::withMessages([
                    'boq' => 'BOQ hasil sinkron sudah APPROVED. Ubah statusnya ke ESTIMATED dulu bila memang akan dihitung ulang.',
                ]);
            }

            $replaced->delete();
            $items = $this->createRows($selected, $projectId, $drawingId, $departmentId, $pipeStandards);

            if ($refreshProjectRows) {
                $drawingsWithRows = $this->autoRows($projectId)->whereNotNull('drawing_id')->pluck('drawing_id')->all();
                $items = $items->merge($this->createRows(
                    $maps->reject(fn (WeldingMap $map): bool => in_array($map->drawing_id, $drawingsWithRows)),
                    $projectId,
                    null,
                    $departmentId,
                    $pipeStandards
                ));
            }

            return $items;
        });
    }

    /**
     * Welding map project, termasuk baris lama yang belum punya project_id
     * tetapi drawing-nya (by id atau nomor iso) milik project ini.
     *
     * @return Collection<int, WeldingMap>
     */
    private function projectMaps(int $projectId): Collection
    {
        $drawings = Drawing::query()->where('project_id', $projectId)->pluck('drawing_no', 'id');

        $maps = WeldingMap::query()
            ->where('project_id', $projectId)
            ->orWhere(fn (Builder $legacy) => $legacy->whereNull('project_id')->where(fn (Builder $link) => $link
                ->whereIn('drawing_id', $drawings->keys())
                ->orWhereIn('iso_drawing_no', $drawings->values())))
            ->get();

        // Baris lama tanpa drawing_id dikaitkan lewat nomor iso supaya filter
        // per drawing dan baris per drawing tetap benar.
        $idByNo = $drawings->flip();

        return $maps->each(function (WeldingMap $map) use ($idByNo): void {
            if (! $map->drawing_id && isset($idByNo[$map->iso_drawing_no])) {
                $map->drawing_id = $idByNo[$map->iso_drawing_no];
            }
        });
    }

    private function autoRows(int $projectId): Builder
    {
        return EngineeringBoq::query()->where('project_id', $projectId)->where('source', 'AUTO');
    }

    /**
     * Satu baris per lokasi kerja dan grup material, karena tarif carbon steel
     * dan stainless steel berbeda.
     *
     * @param  Collection<int, WeldingMap>  $maps
     * @param  Collection<int, PipeStandard>  $pipeStandards
     * @return Collection<int, EngineeringBoq>
     */
    private function createRows(
        Collection $maps,
        int $projectId,
        ?int $drawingId,
        ?int $departmentId,
        Collection $pipeStandards
    ): Collection {
        $groups = [
            ['BOQ-ENG-FAB-01', 'Workshop Spool Fabrication', false, false, self::RATE_SHOP_CS],
            ['BOQ-ENG-FAB-02', 'Workshop Spool Fabrication', false, true, self::RATE_SHOP_SS],
            ['BOQ-ENG-ERE-01', 'Field Installation & Erection', true, false, self::RATE_FIELD_CS],
            ['BOQ-ENG-ERE-02', 'Field Installation & Erection', true, true, self::RATE_FIELD_SS],
        ];
        $lineNo = $drawingId ? Drawing::query()->whereKey($drawingId)->value('line_no') : null;
        $items = collect();

        foreach ($groups as [$code, $scope, $isField, $isStainless, $ratePerDi]) {
            $joints = $maps->filter(fn (WeldingMap $map): bool => (strcasecmp((string) $map->location, 'Field') === 0) === $isField
                && (stripos((string) $map->mat_a_group, 'stainless') !== false) === $isStainless);

            if ($joints->isEmpty()) {
                continue;
            }

            $diaInchTotal = (float) $joints->sum(fn (WeldingMap $map): float => (float) $map->dia_inch);
            [$weightTotal, $weldingCostTotal] = $this->weightAndWeldingCost($joints, $pipeStandards);
            $materialGroup = $isStainless ? 'Stainless Steel' : 'Carbon Steel';

            $items->push(EngineeringBoq::create([
                'project_id' => $projectId,
                'drawing_id' => $drawingId,
                'line_no' => $lineNo ?: $joints->first()->line_no,
                'item_code' => $code,
                'work_scope' => "{$scope} ({$materialGroup})",
                'material_group' => $materialGroup,
                'dia_inch_total' => round($diaInchTotal, 2),
                'rate_per_di' => $ratePerDi,
                'joints_count' => $joints->count(),
                'spools_count' => $joints->filter(fn (WeldingMap $map): bool => filled($map->spool_no))
                    ->unique(fn (WeldingMap $map): string => $map->iso_drawing_no.'|'.$map->spool_no)->count(),
                'weight_kg' => round($weightTotal, 2),
                'welding_cost_total' => round($weldingCostTotal, 2),
                'total_amount' => round(($diaInchTotal * $ratePerDi) + $weldingCostTotal, 2),
                'status' => 'ESTIMATED',
                'source' => 'AUTO',
                'department_id' => $departmentId,
            ]));
        }

        return $items;
    }

    /**
     * @param  Collection<int, WeldingMap>  $joints
     * @param  Collection<int, PipeStandard>  $pipeStandards
     * @return array{0: float, 1: float}
     */
    private function weightAndWeldingCost(Collection $joints, Collection $pipeStandards): array
    {
        $weight = 0.0;
        $weldingCost = 0.0;

        foreach ($joints as $joint) {
            $pipe = $this->findPipeStandard(
                $pipeStandards,
                $joint->mat_a_size ?: $joint->size,
                $joint->mat_a_sch ?: $joint->thickness
            );

            if (! $pipe) {
                continue;
            }

            $weldingCost += round((float) $pipe->wall_thickness_mm * (float) $pipe->outer_diameter_mm * 1.2 * 50, 0);
            $weight += (float) $pipe->weight_kg_m * (float) $joint->length_mm / 1000.0;
        }

        return [$weight, $weldingCost];
    }

    /**
     * @param  Collection<int, PipeStandard>  $standards
     */
    private function findPipeStandard(Collection $standards, ?string $size, ?string $schedule): ?PipeStandard
    {
        $normalizedSize = PipeSchedule::normalizeSize($size);

        if ($normalizedSize === null) {
            return null;
        }

        $normalizeSchedule = fn (?string $value): string => strtoupper(trim(
            (string) preg_replace('/\b(sch|schedule)\b\.?/i', '', (string) $value)
        ));
        $normalizedSchedule = $normalizeSchedule($schedule);

        return $standards->first(fn (PipeStandard $pipe): bool => PipeSchedule::normalizeSize($pipe->nps) === $normalizedSize
            && ($normalizedSchedule === '' || $normalizeSchedule($pipe->schedule) === $normalizedSchedule));
    }
}
