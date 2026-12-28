<?php

namespace App\Services;

use App\Models\BillOfMaterial;
use App\Models\Drawing;
use App\Models\EngineeringBoq;
use App\Models\HseManhour;
use App\Models\Inspection;
use App\Models\Joint;
use App\Models\MaterialInspection;
use App\Models\MaterialIssuing;
use App\Models\MaterialReceiving;
use App\Models\MaterialStoring;
use App\Models\ProjectMilestone;
use Illuminate\Database\Eloquent\Builder;

/**
 * Agregasi data lintas departemen siap-grafik untuk layar Progress Control
 * (Engineering, Material, Fabrication, QA/QC, Test Package, HSE, Area, dan Timeline).
 */
class ProgressControlService
{
    /** @var list<string> */
    private const NDT_KINDS = ['RT', 'MT', 'PT', 'UT', 'PMI'];

    /** @var array<string, int> */
    private const STAGE_ORDER = [
        'PLANNED' => 0,
        'RECEIVED' => 1,
        'ISSUED' => 2,
        'FITUP_OK' => 3,
        'WELDED' => 4,
        'VISUAL_OK' => 5,
        'NDT_OK' => 6,
        'TESTED' => 7,
        'REINSTATED' => 8,
    ];

    /**
     * @param  \Closure(Builder, string): Builder  $summaryQuery
     * @return array<string, mixed>
     */
    public function buildCharts(\Closure $summaryQuery, ?int $projectId): array
    {
        $scoped = function (Builder $query, string $res) use ($summaryQuery, $projectId): Builder {
            $query = $summaryQuery($query, $res);

            return $projectId ? $query->where($query->getModel()->getTable().'.project_id', $projectId) : $query;
        };
        $scopedInspections = function () use ($summaryQuery, $projectId): Builder {
            $query = $summaryQuery(Inspection::query(), 'inspections');

            return $projectId ? $query->whereHas('joint', fn (Builder $q) => $q->where('project_id', $projectId)) : $query;
        };

        return [
            'engineering' => $this->engineeringSummary($scoped),
            'material' => $this->materialSummary($scoped),
            'fabrication' => $this->fabricationSummary($scoped),
            'qaqc' => $this->qaqcSummary($scoped, $scopedInspections),
            'timeline' => $this->dailyTimeline($scoped, $scopedInspections),
            'by_area' => $this->areaBreakdown($scoped, $projectId),
            'by_line' => $this->lineBreakdown($scoped, $projectId),
            'by_role_milestones' => $this->milestoneSummary($scoped),
            'alerts' => $this->alertSummary($scoped),
        ];
    }

    /**
     * @param  \Closure(Builder, string): Builder  $scoped
     * @return array<string, mixed>
     */
    private function engineeringSummary(\Closure $scoped): array
    {
        $drawings = $scoped(Drawing::query(), 'drawings')
            ->where(fn (Builder $q) => $q->where('drawing_type', 'ISOMETRIC')->orWhereNull('drawing_type'));
        $boms = $scoped(BillOfMaterial::query(), 'bill-of-materials');
        $boqs = $scoped(EngineeringBoq::query(), 'engineering-boqs');

        return [
            'total_drawings' => (clone $drawings)->count(),
            'drawings_with_scan' => (clone $drawings)->whereNotNull('scan_path')->where('scan_path', '!=', '')->count(),
            'drawings_with_joints' => (clone $drawings)->where('total_joints', '>', 0)->count(),
            'total_bom_items' => (clone $boms)->count(),
            'bom_filled_qty' => (clone $boms)->where('qty', '>', 0)->count(),
            'bom_total_qty' => round((float) (clone $boms)->sum('qty'), 2),
            'eng_boq_total_rows' => (clone $boqs)->count(),
            'eng_boq_approved' => (clone $boqs)->where('status', 'APPROVED')->count(),
            'eng_boq_total_di' => round((float) (clone $boqs)->sum('dia_inch_total'), 2),
        ];
    }

    /**
     * @param  \Closure(Builder, string): Builder  $scoped
     * @return array<string, mixed>
     */
    private function materialSummary(\Closure $scoped): array
    {
        $receivings = $scoped(MaterialReceiving::query(), 'material-receivings');
        $matInspections = $scoped(MaterialInspection::query(), 'material-inspections');
        $storings = $scoped(MaterialStoring::query(), 'material-storings')->where('status', '!=', 'VOID');
        $issuings = $scoped(MaterialIssuing::query(), 'material-issuings')->where('status', '!=', 'CANCELLED');

        $inspByResult = (clone $matInspections)
            ->selectRaw('result, COUNT(*) as c')
            ->groupBy('result')
            ->pluck('c', 'result');

        return [
            'receiving_count' => (clone $receivings)->count(),
            'receiving_qty' => round((float) (clone $receivings)->sum('qty'), 2),
            'inspection_accepted' => (int) ($inspByResult['ACCEPTED'] ?? 0),
            'inspection_hold' => (int) ($inspByResult['HOLD'] ?? 0),
            'inspection_rejected' => (int) ($inspByResult['REJECTED'] ?? 0),
            'storing_items' => (clone $storings)->count(),
            'storing_balance' => round((float) (clone $storings)->sum('balance'), 2),
            'issuing_count' => (clone $issuings)->count(),
            'issuing_qty' => round((float) (clone $issuings)->sum('qty'), 2),
        ];
    }

    /**
     * @param  \Closure(Builder, string): Builder  $scoped
     * @return array<string, mixed>
     */
    private function fabricationSummary(\Closure $scoped): array
    {
        $rows = $scoped(Joint::query(), 'joints')
            ->selectRaw('shop_field, erection_type, status, COUNT(*) as c, COALESCE(SUM(size_in), 0) as di')
            ->groupBy('shop_field', 'erection_type', 'status')
            ->get();

        $res = [
            'shop_total' => 0, 'shop_fitup' => 0, 'shop_welded' => 0, 'shop_di_total' => 0.0, 'shop_di_welded' => 0.0,
            'field_total' => 0, 'field_fitup' => 0, 'field_welded' => 0, 'field_di_total' => 0.0, 'field_di_welded' => 0.0,
            'bolted_total' => 0, 'bolted_fitup' => 0, 'repair_count' => 0,
        ];

        foreach ($rows as $row) {
            $count = (int) $row->c;
            $di = (float) $row->di;
            $sf = strtolower(trim((string) ($row->shop_field ?: 'shop')));
            $et = strtoupper(trim((string) ($row->erection_type ?? '')));
            $status = strtoupper(trim((string) ($row->status ?: 'PLANNED')));
            $effectiveStatus = $status === 'REPAIR' ? 'WELDED' : $status;
            $rank = self::STAGE_ORDER[$effectiveStatus] ?? 0;

            if ($status === 'REPAIR') {
                $res['repair_count'] += $count;
            }
            if ($et === 'BOLTED') {
                $res['bolted_total'] += $count;
                if ($rank >= self::STAGE_ORDER['FITUP_OK']) {
                    $res['bolted_fitup'] += $count;
                }
            }

            $prefix = $sf === 'field' ? 'field' : 'shop';
            $res["{$prefix}_total"] += $count;
            $res["{$prefix}_di_total"] += $di;
            if ($rank >= self::STAGE_ORDER['FITUP_OK']) {
                $res["{$prefix}_fitup"] += $count;
            }
            if ($rank >= self::STAGE_ORDER['WELDED']) {
                $res["{$prefix}_welded"] += $count;
                $res["{$prefix}_di_welded"] += $di;
            }
        }

        $res['shop_di_total'] = round($res['shop_di_total'], 2);
        $res['shop_di_welded'] = round($res['shop_di_welded'], 2);
        $res['field_di_total'] = round($res['field_di_total'], 2);
        $res['field_di_welded'] = round($res['field_di_welded'], 2);

        return $res;
    }

    /**
     * @param  \Closure(Builder, string): Builder  $scoped
     * @param  \Closure(): Builder  $scopedInspections
     * @return array<string, mixed>
     */
    private function qaqcSummary(\Closure $scoped, \Closure $scopedInspections): array
    {
        $inspQuery = $scopedInspections();

        $rows = (clone $inspQuery)
            ->selectRaw('kind, result, COUNT(*) as c')
            ->groupBy('kind', 'result')
            ->get();

        $visualPass = 0;
        $visualFail = 0;
        $ndtMap = [];
        foreach (self::NDT_KINDS as $kind) {
            $ndtMap[$kind] = ['kind' => $kind, 'pass' => 0, 'fail' => 0];
        }

        foreach ($rows as $row) {
            $kind = strtoupper(trim((string) $row->kind));
            $result = strtoupper(trim((string) $row->result));
            $c = (int) $row->c;
            if ($kind === 'VISUAL') {
                if ($result === 'PASS') {
                    $visualPass += $c;
                } elseif ($result === 'FAIL') {
                    $visualFail += $c;
                }
            } elseif (isset($ndtMap[$kind])) {
                if ($result === 'PASS') {
                    $ndtMap[$kind]['pass'] += $c;
                } elseif ($result === 'FAIL') {
                    $ndtMap[$kind]['fail'] += $c;
                }
            }
        }

        $joints = $scoped(Joint::query(), 'joints');
        $ndtRequired = (clone $joints)->where('ndt_selected', true)->count();
        $ndtDone = (clone $joints)->where('ndt_selected', true)->whereIn('status', ['NDT_OK', 'TESTED', 'REINSTATED'])->count();

        return [
            'visual_pass' => $visualPass,
            'visual_fail' => $visualFail,
            'ndt_by_kind' => array_values($ndtMap),
            'ndt_required' => $ndtRequired,
            'ndt_done' => $ndtDone,
        ];
    }

    /**
     * Tren harian berdasarkan tanggal nyata pekerjaan (fit_date, weld_date, insp_date, work_date).
     *
     * @param  \Closure(Builder, string): Builder  $scoped
     * @param  \Closure(): Builder  $scopedInspections
     * @return list<array<string, mixed>>
     */
    private function dailyTimeline(\Closure $scoped, \Closure $scopedInspections): array
    {
        $buckets = [];
        $push = function (?string $date, string $field, float|int $val) use (&$buckets): void {
            if (! $date) {
                return;
            }
            $day = substr($date, 0, 10);
            if (! preg_match('/^\d{4}-\d{2}-\d{2}$/', $day)) {
                return;
            }
            $buckets[$day] ??= ['date' => $day, 'fitup' => 0, 'welded' => 0, 'visual' => 0, 'ndt' => 0, 'manhours' => 0.0];
            $buckets[$day][$field] += $val;
        };

        $joints = $scoped(Joint::query(), 'joints');
        foreach ((clone $joints)->whereNotNull('fit_date')->selectRaw('DATE(fit_date) as d, COUNT(*) as c')->groupByRaw('DATE(fit_date)')->get() as $r) {
            $push($r->d, 'fitup', (int) $r->c);
        }
        foreach ((clone $joints)->whereNotNull('weld_date')->selectRaw('DATE(weld_date) as d, COUNT(*) as c')->groupByRaw('DATE(weld_date)')->get() as $r) {
            $push($r->d, 'welded', (int) $r->c);
        }

        $insp = $scopedInspections();
        foreach ((clone $insp)->whereNotNull('insp_date')->selectRaw('DATE(insp_date) as d, kind, COUNT(*) as c')->groupByRaw('DATE(insp_date), kind')->get() as $r) {
            $field = strtoupper(trim((string) $r->kind)) === 'VISUAL' ? 'visual' : 'ndt';
            $push($r->d, $field, (int) $r->c);
        }

        foreach ($scoped(HseManhour::query(), 'hse-manhours')->whereNotNull('work_date')->selectRaw('DATE(work_date) as d, COALESCE(SUM(manhours), 0) as mh')->groupByRaw('DATE(work_date)')->get() as $r) {
            $push($r->d, 'manhours', round((float) $r->mh, 1));
        }

        ksort($buckets);

        return array_values(array_slice($buckets, -90));
    }

    /**
     * Progres per Plant Area dari drawing + joint.
     *
     * @param  \Closure(Builder, string): Builder  $scoped
     * @return list<array<string, mixed>>
     */
    private function areaBreakdown(\Closure $scoped, ?int $projectId): array
    {
        $drawings = $scoped(Drawing::query(), 'drawings')
            ->where(fn (Builder $q) => $q->where('drawing_type', 'ISOMETRIC')->orWhereNull('drawing_type'))
            ->get(['id', 'project_id', 'drawing_no', 'area']);

        $areaByDrawingId = [];
        $areaByNo = [];
        $areas = [];
        foreach ($drawings as $d) {
            $area = trim((string) $d->area) ?: 'Tanpa Area';
            $areaByDrawingId[(int) $d->id] = $area;
            $areaByNo[(int) $d->project_id.'|'.$d->drawing_no] = $area;
            $areas[$area] ??= ['area' => $area, 'drawings' => 0, 'joints' => 0, 'welded' => 0, 'tested' => 0, 'dia_inch' => 0.0, 'welded_dia_inch' => 0.0];
            $areas[$area]['drawings']++;
        }

        $joints = $scoped(Joint::query(), 'joints')->get(['project_id', 'drawing_id', 'drawing_no', 'status', 'size_in']);
        foreach ($joints as $joint) {
            $area = ($joint->drawing_id && isset($areaByDrawingId[(int) $joint->drawing_id]))
                ? $areaByDrawingId[(int) $joint->drawing_id]
                : ($areaByNo[(int) ($joint->project_id ?: $projectId).'|'.$joint->drawing_no] ?? 'Tanpa Area');

            $areas[$area] ??= ['area' => $area, 'drawings' => 0, 'joints' => 0, 'welded' => 0, 'tested' => 0, 'dia_inch' => 0.0, 'welded_dia_inch' => 0.0];
            $di = (float) ($joint->size_in ?? 0);
            $status = strtoupper((string) ($joint->status ?: 'PLANNED'));
            $rank = self::STAGE_ORDER[$status === 'REPAIR' ? 'WELDED' : $status] ?? 0;

            $areas[$area]['joints']++;
            $areas[$area]['dia_inch'] += $di;
            if ($rank >= self::STAGE_ORDER['WELDED']) {
                $areas[$area]['welded']++;
                $areas[$area]['welded_dia_inch'] += $di;
            }
            if ($rank >= self::STAGE_ORDER['TESTED']) {
                $areas[$area]['tested']++;
            }
        }

        $list = array_values(array_map(function (array $row): array {
            $row['dia_inch'] = round($row['dia_inch'], 2);
            $row['welded_dia_inch'] = round($row['welded_dia_inch'], 2);

            return $row;
        }, $areas));

        usort($list, fn (array $a, array $b) => ($b['dia_inch'] <=> $a['dia_inch']) ?: ($b['joints'] <=> $a['joints']));

        return array_slice($list, 0, 12);
    }

    /**
     * Progres per Line Service (diurutkan dari progres terendah agar bottleneck terlihat).
     *
     * @param  \Closure(Builder, string): Builder  $scoped
     * @return list<array<string, mixed>>
     */
    private function lineBreakdown(\Closure $scoped, ?int $projectId): array
    {
        $drawings = $scoped(Drawing::query(), 'drawings')
            ->where(fn (Builder $q) => $q->where('drawing_type', 'ISOMETRIC')->orWhereNull('drawing_type'))
            ->get(['id', 'project_id', 'drawing_no', 'line_no']);

        $lineByDrawingId = [];
        $lines = [];
        foreach ($drawings as $d) {
            $line = trim((string) $d->line_no) ?: 'Tanpa Line';
            $lineByDrawingId[(int) $d->id] = $line;
            $lines[$line] ??= ['line_no' => $line, 'drawings' => 0, 'joints' => 0, 'welded' => 0, 'tested' => 0, 'repair' => 0, 'dia_inch' => 0.0, 'welded_dia_inch' => 0.0];
            $lines[$line]['drawings']++;
        }

        $joints = $scoped(Joint::query(), 'joints')->get(['drawing_id', 'line_no', 'status', 'size_in']);
        foreach ($joints as $joint) {
            $line = trim((string) $joint->line_no)
                ?: (($joint->drawing_id && isset($lineByDrawingId[(int) $joint->drawing_id])) ? $lineByDrawingId[(int) $joint->drawing_id] : 'Tanpa Line');

            $lines[$line] ??= ['line_no' => $line, 'drawings' => 0, 'joints' => 0, 'welded' => 0, 'tested' => 0, 'repair' => 0, 'dia_inch' => 0.0, 'welded_dia_inch' => 0.0];
            $di = (float) ($joint->size_in ?? 0);
            $status = strtoupper((string) ($joint->status ?: 'PLANNED'));
            $rank = self::STAGE_ORDER[$status === 'REPAIR' ? 'WELDED' : $status] ?? 0;

            $lines[$line]['joints']++;
            $lines[$line]['dia_inch'] += $di;
            if ($status === 'REPAIR') {
                $lines[$line]['repair']++;
            }
            if ($rank >= self::STAGE_ORDER['WELDED']) {
                $lines[$line]['welded']++;
                $lines[$line]['welded_dia_inch'] += $di;
            }
            if ($rank >= self::STAGE_ORDER['TESTED']) {
                $lines[$line]['tested']++;
            }
        }

        $list = array_values(array_map(function (array $row): array {
            $row['dia_inch'] = round($row['dia_inch'], 2);
            $row['welded_dia_inch'] = round($row['welded_dia_inch'], 2);
            $row['progress_pct'] = $row['joints'] > 0 ? round(($row['welded'] / $row['joints']) * 100, 1) : 0.0;

            return $row;
        }, $lines));

        usort($list, fn (array $a, array $b) => ($a['progress_pct'] <=> $b['progress_pct']) ?: ($b['joints'] <=> $a['joints']));

        return array_slice($list, 0, 12);
    }

    /**
     * Ringkasan bottleneck / item yang perlu perhatian segera di Progress Control.
     *
     * @param  \Closure(Builder, string): Builder  $scoped
     * @return array<string, int>
     */
    private function alertSummary(\Closure $scoped): array
    {
        $joints = $scoped(Joint::query(), 'joints');
        $byStatus = (clone $joints)
            ->selectRaw('status, COUNT(*) as c')
            ->groupBy('status')
            ->pluck('c', 'status');

        $normalized = [];
        foreach ($byStatus as $st => $c) {
            $key = strtoupper(trim((string) $st)) ?: 'PLANNED';
            $normalized[$key] = ($normalized[$key] ?? 0) + (int) $c;
        }
        $countSt = fn (string ...$names): int => collect($names)
            ->sum(fn (string $n) => $normalized[$n] ?? 0);

        $matHoldRejected = $scoped(MaterialInspection::query(), 'material-inspections')
            ->whereIn('result', ['HOLD', 'REJECTED'])
            ->count();

        return [
            'waiting_fitup' => $countSt('PLANNED', 'RECEIVED', 'ISSUED'),
            'repair_joints' => $countSt('REPAIR'),
            'waiting_post_weld_qc' => $countSt('WELDED', 'VISUAL_OK'),
            'material_hold_rejected' => $matHoldRejected,
        ];
    }

    /**
     * @param  \Closure(Builder, string): Builder  $scoped
     * @return list<array<string, mixed>>
     */
    private function milestoneSummary(\Closure $scoped): array
    {
        $rows = $scoped(ProjectMilestone::query(), 'project-milestones')
            ->selectRaw('project_role, status, COUNT(*) as c')
            ->groupBy('project_role', 'status')
            ->get();

        $byRole = [];
        foreach ($rows as $row) {
            $role = trim((string) ($row->project_role ?? '')) ?: 'Umum';
            $byRole[$role] ??= ['role' => $role, 'total' => 0, 'completed' => 0, 'in_progress' => 0, 'pending' => 0, 'hold' => 0];
            $c = (int) $row->c;
            $byRole[$role]['total'] += $c;
            $st = match (strtoupper(trim((string) ($row->status ?? 'PENDING')))) {
                'COMPLETED' => 'completed',
                'IN_PROGRESS' => 'in_progress',
                'HOLD' => 'hold',
                default => 'pending',
            };
            $byRole[$role][$st] += $c;
        }

        $list = array_values($byRole);
        usort($list, fn (array $a, array $b) => $b['total'] <=> $a['total']);

        return $list;
    }
}
