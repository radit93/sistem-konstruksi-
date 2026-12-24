<?php

namespace App\Services;

use App\Models\Drawing;
use App\Models\Inspection;
use App\Models\Joint;
use App\Models\WeldingMap;
use Illuminate\Database\Eloquent\Builder;
use Illuminate\Support\Collection;
use Illuminate\Support\Facades\URL;

/**
 * Laporan satu project per isometrik. Tiap ISO membawa daftar joint-nya (anak) dengan
 * riwayat lengkap: sambungan apa dengan apa, ukuran, teknik las, fit-up QC, welder,
 * inspeksi visual/NDT, repair, dan test package. Filter dikerjakan di Excel (AutoFilter).
 */
class ProjectIsoReport
{
    /**
     * Urutan status joint (CrudController::JOINT_STATUS_RANK). REPAIR dihitung sudah fit-up
     * tetapi belum lolos las, karena sambungan harus dilas ulang.
     */
    public const STATUS_RANK = [
        'PLANNED' => 0, 'RECEIVED' => 1, 'ISSUED' => 2, 'FITUP_OK' => 3, 'REPAIR' => 3, 'WELDED' => 4,
        'VISUAL_OK' => 5, 'NDT_OK' => 6, 'TESTED' => 7, 'REINSTATED' => 8,
    ];

    /** Jenis pemeriksaan sesudah las yang dipilih QC di lembar QC (PMI ikut, walau bukan NDT murni). */
    public const NDT_KINDS = ['RT', 'UT', 'PT', 'MT', 'PMI'];

    /** Jenis pekerjaan joint lapangan (sama dengan menu Fabrication Fill / Field Erection). */
    public const WORK_TYPES = ['FILL_WELD' => 'Fill Weld', 'ASSEMBLY' => 'Assembly', 'BOLTED' => 'Bolted'];

    /** Masa berlaku link berkas ISO di laporan Excel (hari). */
    public const FILE_LINK_DAYS = 30;

    public function __construct(private readonly NdtSamplingService $ndtSampling) {}

    /**
     * @param  Builder<Drawing>  $drawings  query drawing yang sudah dibatasi hak baca user dan project
     * @return array{drawings: list<array<string, mixed>>, totals: array<string, int>}
     */
    public function build(Builder $drawings, int $projectId, string $appUrl): array
    {
        $drawingRows = $drawings->orderBy('drawing_no')->orderBy('sheet')->get();
        $jointsByDrawing = $this->jointRows($drawingRows, $projectId)->groupBy('drawing_id');

        $summary = $drawingRows
            ->map(fn (Drawing $drawing) => $this->drawingSummary($drawing, $jointsByDrawing->get($drawing->id, collect()), $appUrl))
            ->values();
        $all = $summary->flatMap(fn (array $drawing) => $drawing['joints']);
        $count = fn (string $status) => $all->filter(fn (array $row) => $this->rankOf($row['joint_status']) >= self::STATUS_RANK[$status])->count();

        return [
            'drawings' => $summary->all(),
            'totals' => [
                'drawings' => $summary->count(),
                'joints' => $all->count(),
                'fitup_ok' => $count('FITUP_OK'),
                'welded' => $count('WELDED'),
                'visual_ok' => $count('VISUAL_OK'),
                'ndt_ok' => $count('NDT_OK'),
                'tested' => $count('TESTED'),
                'ndt_required' => $all->where('ndt_required', true)->count(),
                'fitup_rejected' => $all->where('fitup_qc_status', 'REJECTED')->count(),
                'repair' => $all->filter(fn (array $row) => filled($row['repair_no']))->count(),
                'repair_open' => $all->where('repair_status', 'OPEN')->count(),
            ],
        ];
    }

    /** Link aplikasi yang membuka detail isometrik (login tetap diminta). */
    public static function drawingLink(string $appUrl, int $drawingId): string
    {
        return rtrim($appUrl, '/').'/#engineering?drawing='.$drawingId;
    }

    /** Link berkas ISO bertanda tangan: bisa dibuka tanpa login sampai kedaluwarsa. */
    public static function fileLink(string $appUrl, int $drawingId): string
    {
        return rtrim($appUrl, '/').URL::temporarySignedRoute(
            'drawings.file.signed',
            now()->addDays(self::FILE_LINK_DAYS),
            ['id' => $drawingId],
            absolute: false,
        );
    }

    /**
     * Baris joint per isometrik: welding map + data pelaksanaan joint, ditambah joint
     * lapangan yang tidak punya baris welding map.
     *
     * @param  Collection<int, Drawing>  $drawings
     * @return Collection<int, array<string, mixed>>
     */
    private function jointRows(Collection $drawings, int $projectId): Collection
    {
        if ($drawings->isEmpty()) {
            return collect();
        }

        $byNo = $drawings->groupBy('drawing_no');
        $maps = WeldingMap::query()->whereIn('drawing_id', $drawings->pluck('id'))->get();
        $joints = Joint::query()
            ->with('testPackages:test_packages.id,pkg_no,status')
            ->whereIn('drawing_no', $byNo->keys())
            ->where(fn (Builder $query) => $query->where('project_id', $projectId)->orWhereNull('project_id'))
            ->orderByRaw('project_id IS NULL')
            ->get();
        // Joint lama tanpa project hanya diakui bila nomor drawing-nya tidak dipakai project lain.
        $sharedNos = Drawing::query()->whereIn('drawing_no', $byNo->keys())->where('project_id', '!=', $projectId)
            ->pluck('drawing_no')->flip();
        $joints = $joints->reject(fn (Joint $joint) => $joint->project_id === null && $sharedNos->has($joint->drawing_no))->values();
        $inspections = Inspection::query()
            ->whereIn('joint_id', $joints->pluck('id'))
            ->orderBy('insp_date')->orderBy('id')
            ->get()
            ->groupBy('joint_id');
        $ndtExtents = $this->ndtSampling->extentMap([$projectId]);

        // Joint dikenali lewat drawing_id (nomor drawing bisa dipakai beberapa sheet);
        // joint lama tanpa drawing_id lewat nomor drawing, bila nomor itu hanya satu sheet.
        $sheetsPerNo = $drawings->countBy(fn (Drawing $drawing) => strtoupper(trim((string) $drawing->drawing_no)));
        $jointIndex = [];
        foreach ($joints as $joint) {
            $ref = $joint->drawing_id ? 'id:'.$joint->drawing_id : 'no:'.strtoupper(trim((string) $joint->drawing_no));
            $jointIndex[$this->jointKey($ref, $joint->spool_no, $joint->seq, $joint->joint_suffix)] ??= $joint;
        }
        $findJoint = function (?Drawing $drawing, ?string $drawingNo, ?string $spoolNo, ?int $seq, string $suffix = '') use ($jointIndex, $sheetsPerNo): ?Joint {
            $no = strtoupper(trim((string) $drawingNo));
            $byId = $drawing ? ($jointIndex[$this->jointKey('id:'.$drawing->id, $spoolNo, $seq, $suffix)] ?? null) : null;

            return $byId ?? (($sheetsPerNo[$no] ?? 0) <= 1 ? ($jointIndex[$this->jointKey('no:'.$no, $spoolNo, $seq, $suffix)] ?? null) : null);
        };

        $detail = fn (?Joint $joint) => $joint
            ? $this->jointDetail($joint, $inspections->get($joint->id, collect()), $ndtExtents)
            : $this->jointDetail(null, collect(), $ndtExtents);

        $rows = collect();
        $used = [];
        foreach ($maps as $map) {
            $drawing = $drawings->firstWhere('id', $map->drawing_id);
            $id = $this->jointIdentity($map->joint_no);
            $joint = $findJoint($drawing, $map->iso_drawing_no ?: $drawing?->drawing_no, $map->spool_no, $id['seq'] ?? null, $id['suffix'] ?? '');
            if ($joint) {
                $used[$joint->id] = true;
            }
            $rows->push([
                'drawing_id' => $drawing?->id,
                'spool_no' => $map->spool_no, 'joint_no' => $map->joint_no,
                'location' => $map->location, 'joint_type' => $map->joint_type,
                'dia_inch' => $map->dia_inch ?: $joint?->size_in,
                'wps' => $map->wps_no ?: $joint?->wps,
                'mat_a_item' => $map->mat_a_item, 'mat_a_spec' => $map->mat_a_spec, 'mat_a_size' => $map->mat_a_size, 'mat_a_sch' => $map->mat_a_sch,
                'mat_b_item' => $map->mat_b_item, 'mat_b_spec' => $map->mat_b_spec, 'mat_b_size' => $map->mat_b_size, 'mat_b_sch' => $map->mat_b_sch,
            ] + $detail($joint));
        }

        foreach ($joints as $joint) {
            if (isset($used[$joint->id])) {
                continue;
            }
            $drawing = $joint->drawing_id
                ? $drawings->firstWhere('id', $joint->drawing_id)
                : (($byNo->get($joint->drawing_no) ?? collect())->count() === 1 ? $byNo->get($joint->drawing_no)->first() : null);
            if (! $drawing) {
                // Joint milik sheet di luar laporan ini, atau nomor yang dipakai beberapa sheet tanpa drawing_id.
                continue;
            }
            $rows->push([
                'drawing_id' => $drawing?->id,
                'spool_no' => $joint->spool_no,
                'joint_no' => $joint->seq ? sprintf('J-%02d%s', $joint->seq, strtoupper(trim((string) $joint->joint_suffix))) : '',
                'location' => $joint->shop_field, 'joint_type' => $joint->joint_type,
                'dia_inch' => $joint->size_in, 'wps' => $joint->wps,
                'mat_a_item' => $joint->item_a, 'mat_a_spec' => $joint->spec_a, 'mat_a_size' => $joint->size_in, 'mat_a_sch' => null,
                'mat_b_item' => $joint->item_b, 'mat_b_spec' => $joint->spec_b, 'mat_b_size' => $joint->size_in, 'mat_b_sch' => null,
            ] + $detail($joint));
        }

        return $rows
            ->map(fn (array $row) => $row + [
                'connection' => implode(' - ', array_filter([$row['mat_a_item'], $row['mat_b_item']])),
            ])
            ->sortBy(function (array $row): string {
                $id = $this->jointIdentity($row['joint_no']);

                return sprintf('%s|%06d|%s', $row['spool_no'], $id['seq'] ?? 0, $id['suffix'] ?? '');
            }, SORT_NATURAL)
            ->values();
    }

    /**
     * Data pelaksanaan dan mutu satu joint.
     *
     * @param  Collection<int, Inspection>  $inspections  urut tanggal naik
     * @param  array<string, int>  $ndtExtents
     * @return array<string, mixed>
     */
    private function jointDetail(?Joint $joint, Collection $inspections, array $ndtExtents): array
    {
        $date = fn ($value) => $value ? substr((string) $value, 0, 10) : null;
        $visual = $inspections->where('kind', 'VISUAL')->last();
        $status = $joint?->status ?? 'PLANNED';

        // Satu joint bisa diperiksa beberapa jenis (mis. UT dan PMI): tiap jenis punya kolom sendiri,
        // berisi hasil terakhir jenis itu.
        $ndt = [];
        foreach (self::NDT_KINDS as $kind) {
            $last = $inspections->where('kind', $kind)->last();
            $key = 'ndt_'.strtolower($kind);
            $ndt += [
                "{$key}_result" => $last?->result,
                "{$key}_date" => $date($last?->insp_date),
                "{$key}_report" => $last?->report_no,
            ];
        }

        return [
            'joint_id' => $joint?->id,
            'welding_process' => $joint?->welding_process ?: $joint?->method,
            'fit_date' => $date($joint?->fit_date),
            'fitup_qc_status' => $joint?->fitup_qc_status ?? ($this->rankOf($status) >= self::STATUS_RANK['FITUP_OK'] ? 'APPROVED' : null),
            'fitup_inspector' => $joint?->fitup_inspector,
            'fitup_inspection_date' => $date($joint?->fitup_inspection_date),
            'work_type' => self::WORK_TYPES[$joint?->erection_type] ?? null,
            'welder' => $joint?->welder,
            'weld_date' => $date($joint?->weld_date),
            'filler_material' => $joint?->filler_material,
            'preheat' => $joint?->preheat,
            'interpass_temperature' => $joint?->interpass_temperature,
            'construction_remarks' => $joint?->construction_remarks,
            'visual_result' => $visual?->result,
            'visual_date' => $date($visual?->insp_date),
            'visual_report' => $visual?->report_no,
            'ndt_required' => $joint ? $this->ndtSampling->isRequired($joint, $ndtExtents) : null,
        ] + $ndt + [
            'repair_no' => $joint?->repair_no,
            'repair_defect' => $joint?->repair_defect,
            'repair_method' => $joint?->repair_method,
            'repair_date' => $date($joint?->repair_date),
            'repair_status' => $joint?->repair_no ? ($joint->repair_status ?: 'OPEN') : null,
            'test_package' => $joint ? $joint->testPackages->pluck('pkg_no')->filter()->implode(', ') : '',
            'test_package_status' => $joint ? $joint->testPackages->pluck('status')->filter()->implode(', ') : '',
            'joint_status' => $status,
        ];
    }

    /**
     * @param  Collection<int, array<string, mixed>>  $joints
     * @return array<string, mixed>
     */
    private function drawingSummary(Drawing $drawing, Collection $joints, string $appUrl): array
    {
        $count = fn (string $status) => $joints->filter(fn (array $row) => $this->rankOf($row['joint_status']) >= self::STATUS_RANK[$status])->count();

        return [
            'id' => $drawing->id,
            'drawing_no' => $drawing->drawing_no,
            'title' => $drawing->title,
            'rev' => $drawing->rev,
            'sheet' => $drawing->sheet,
            'line_no' => $drawing->line_no,
            'line_service' => $drawing->line_service,
            'area' => $drawing->area,
            'status' => $drawing->status,
            'scan_path' => $drawing->scan_path,
            'has_file' => filled($drawing->scan_path),
            'file_type' => filled($drawing->scan_path) ? strtoupper(pathinfo((string) $drawing->scan_path, PATHINFO_EXTENSION) ?: 'PDF') : null,
            'file_url' => filled($drawing->scan_path) ? self::fileLink($appUrl, $drawing->id) : null,
            'joints_total' => $joints->count(),
            'fitup_ok' => $count('FITUP_OK'),
            'welded' => $count('WELDED'),
            'visual_ok' => $count('VISUAL_OK'),
            'ndt_ok' => $count('NDT_OK'),
            'tested' => $count('TESTED'),
            'repair' => $joints->filter(fn (array $row) => filled($row['repair_no']))->count(),
            'link' => self::drawingLink($appUrl, $drawing->id),
            'joints' => $joints->values()->all(),
        ];
    }

    private function rankOf(?string $status): int
    {
        return self::STATUS_RANK[strtoupper((string) $status)] ?? 0;
    }

    /** @return array{seq: int, suffix: string}|null */
    private function jointIdentity(?string $jointNo): ?array
    {
        if (! preg_match('/(\d+)\s*([A-Za-z]{1,8})?/', (string) $jointNo, $matches)) {
            return null;
        }

        return ['seq' => (int) $matches[1], 'suffix' => strtoupper(trim((string) ($matches[2] ?? '')))];
    }

    /** Kunci joint: "id:<drawing_id>" atau "no:<NOMOR DRAWING>", lalu spool, seq, dan sufiks. */
    private function jointKey(string $drawingRef, ?string $spoolNo, ?int $seq, ?string $suffix = ''): string
    {
        return $drawingRef.'|'.strtoupper(trim((string) $spoolNo)).'|'.($seq ?? 0).':'.strtoupper(trim((string) $suffix));
    }
}
