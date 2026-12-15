<?php

namespace App\Services;

use App\Models\Inspection;
use App\Models\Joint;
use App\Models\NdtExtent;
use App\Models\User;
use Illuminate\Support\Collection;
use Illuminate\Support\Facades\DB;
use Illuminate\Validation\ValidationException;

/**
 * Sampel NDT sesuai persentase spec (D-8 b), mengikuti pola ASME B31.3
 * para. 341.3.4:
 *
 * - Persen NDT ditetapkan per line (ndt_extents). Tanpa baris = 100%, jadi
 *   data lama tetap berperilaku seperti sebelumnya (semua joint las wajib NDT).
 * - Satu "lot" = joint las pada satu line yang dikerjakan satu welder.
 *   Target sampel lot = ceil(jumlah joint las x persen), minimal 1.
 * - Joint dianggap sampel bila dipilih (ndt_selected) atau sudah punya laporan
 *   RT/UT/PT. Joint yang bukan sampel cukup lolos visual, asalkan lot-nya
 *   diterima: target sampel terpenuhi dan semua sampel sudah lolos NDT.
 * - NDT FAIL pada sampel menambah sampel penalti dari lot yang sama:
 *   acak -> 2 joint (PENALTY_1) -> 2 joint (PENALTY_2) -> seluruh lot (FULL_LOT).
 *   Pemeriksaan ulang joint hasil repair tidak memicu penalti.
 */
class NdtSamplingService
{
    public const NDT_KINDS = ['RT', 'UT', 'PT', 'MT'];

    /** Status joint yang sudah dilas (anggota lot). */
    public const WELDED_STATES = ['WELDED', 'VISUAL_OK', 'NDT_OK', 'REPAIR', 'TESTED'];

    public const PASSED_STATES = ['NDT_OK', 'TESTED'];

    public const DEFAULT_PERCENT = 100;

    public const REASON_RANDOM = 'RANDOM';

    public const REASON_PENALTY_1 = 'PENALTY_1';

    public const REASON_PENALTY_2 = 'PENALTY_2';

    public const REASON_FULL_LOT = 'FULL_LOT';

    /**
     * Persen NDT untuk banyak project sekaligus, kunci "projectId|line".
     *
     * @param  array<int|string|null>  $projectIds
     * @return array<string, int>
     */
    public function extentMap(array $projectIds): array
    {
        $ids = array_values(array_unique(array_filter(array_map('intval', $projectIds))));
        if ($ids === []) {
            return [];
        }

        return NdtExtent::query()
            ->whereIn('project_id', $ids)
            ->get(['project_id', 'line_no', 'percent'])
            ->mapWithKeys(fn (NdtExtent $extent): array => [
                $this->lineKey($extent->project_id, $extent->line_no) => (int) $extent->percent,
            ])
            ->all();
    }

    /**
     * @param  array<string, int>|null  $extents  hasil extentMap(); null = baca DB
     */
    public function percentFor(Joint $joint, ?array $extents = null): int
    {
        $extents ??= $this->extentMap([$joint->project_id]);

        return $extents[$this->lineKey($joint->project_id, $joint->line_no)] ?? self::DEFAULT_PERCENT;
    }

    public function isBolted(Joint $joint): bool
    {
        return strtoupper((string) $joint->joint_type) === 'BOLTED';
    }

    public function isCutOut(Joint $joint): bool
    {
        return strtoupper((string) $joint->repair_status) === 'CUT_OUT';
    }

    public function hasNdtReport(Joint $joint): bool
    {
        if ($joint->relationLoaded('inspections')) {
            return $joint->inspections->contains(
                fn (Inspection $inspection): bool => in_array(strtoupper((string) $inspection->kind), self::NDT_KINDS, true)
            );
        }

        return $joint->inspections()->whereIn('kind', self::NDT_KINDS)->exists();
    }

    /** Joint dipilih atau sudah diperiksa NDT. */
    public function isSampled(Joint $joint): bool
    {
        return (bool) $joint->ndt_selected || $this->hasNdtReport($joint);
    }

    /**
     * Apakah joint ini wajib lolos RT/UT/PT sebelum boleh diuji tekan.
     *
     * @param  array<string, int>|null  $extents
     */
    public function isRequired(Joint $joint, ?array $extents = null): bool
    {
        if ($this->isBolted($joint)) {
            return false;
        }

        if ($this->percentFor($joint, $extents) >= 100) {
            return true;
        }

        return $this->isSampled($joint);
    }

    /**
     * Joint las yang tidak wajib NDT lolos QC bila sudah VISUAL_OK dan lot-nya
     * diterima. Joint wajib NDT tetap harus NDT_OK seperti sebelumnya.
     *
     * @param  array<string, array<string, mixed>>  $lotCache  diisi ulang antar-panggilan dalam satu proses
     */
    public function weldedJointPassesQc(Joint $joint, array &$lotCache = []): bool
    {
        $status = strtoupper((string) $joint->status);
        if ($status === 'NDT_OK') {
            return true;
        }

        if ($status !== 'VISUAL_OK' || $this->isRequired($joint)) {
            return false;
        }

        $key = $this->lotKey($joint);
        if (! isset($lotCache[$key])) {
            $percent = $this->percentFor($joint);
            $lotCache[$key] = $this->summariseLot($this->lotJoints($joint), $percent);
        }

        return (bool) $lotCache[$key]['accepted'];
    }

    /**
     * Ringkasan lot: target, sampel, lolos, gagal, menunggu, diterima.
     *
     * @param  Collection<int, Joint>  $lotJoints  anggota lot (sudah dilas, bukan baut, bukan cut-out)
     * @return array{welded:int, target:int, sampled:int, passed:int, failed:int, pending:int, shortfall:int, accepted:bool}
     */
    public function summariseLot(Collection $lotJoints, int $percent): array
    {
        $welded = $lotJoints->count();
        $required = $percent >= 100
            ? $lotJoints
            : $lotJoints->filter(fn (Joint $joint): bool => $this->isSampled($joint));

        $target = $this->targetFor($welded, $percent);
        $passed = $required->filter(fn (Joint $joint): bool => in_array(strtoupper((string) $joint->status), self::PASSED_STATES, true))->count();
        $failed = $required->filter(fn (Joint $joint): bool => strtoupper((string) $joint->status) === 'REPAIR')->count();
        $sampled = $required->count();

        return [
            'welded' => $welded,
            'target' => $target,
            'sampled' => $sampled,
            'passed' => $passed,
            'failed' => $failed,
            'pending' => $sampled - $passed - $failed,
            'shortfall' => max(0, $target - $sampled),
            'accepted' => $welded > 0 && $sampled >= $target && $passed === $sampled,
        ];
    }

    public function targetFor(int $welded, int $percent): int
    {
        if ($welded <= 0 || $percent <= 0) {
            return 0;
        }

        if ($percent >= 100) {
            return $welded;
        }

        return max(1, (int) ceil($welded * $percent / 100));
    }

    /**
     * Anggota lot joint ini: line dan welder sama, sudah dilas.
     *
     * @return Collection<int, Joint>
     */
    public function lotJoints(Joint $joint): Collection
    {
        $welder = $this->welderKey($joint->welder);

        return $this->weldedLineJoints($joint->project_id, $joint->line_no)
            ->filter(fn (Joint $member): bool => $this->welderKey($member->welder) === $welder)
            ->values();
    }

    /**
     * Rencana NDT satu project: per line persen dan ringkasan tiap lot welder.
     *
     * @return array<int, array<string, mixed>>
     */
    public function plan(int $projectId): array
    {
        $extents = $this->extentMap([$projectId]);
        $joints = Joint::query()
            ->where('project_id', $projectId)
            ->with('inspections:id,joint_id,kind,result')
            ->get(['id', 'project_id', 'line_no', 'drawing_no', 'spool_no', 'seq', 'joint_type', 'welder', 'status', 'repair_status', 'ndt_selected', 'ndt_reason'])
            ->reject(fn (Joint $joint): bool => $this->isBolted($joint) || $this->isCutOut($joint));

        return $joints
            ->groupBy(fn (Joint $joint): string => trim((string) $joint->line_no))
            ->sortKeys()
            ->map(function (Collection $lineJoints, string $lineNo) use ($projectId, $extents): array {
                $key = $this->lineKey($projectId, $lineNo);
                $percent = $extents[$key] ?? self::DEFAULT_PERCENT;
                $welded = $lineJoints->filter(fn (Joint $joint): bool => $this->isWelded($joint));

                $lots = $welded
                    ->groupBy(fn (Joint $joint): string => $this->welderKey($joint->welder))
                    ->sortKeys()
                    ->map(fn (Collection $lot, string $welder): array => array_merge(
                        ['welder' => $welder === '' ? null : $lot->first()->welder],
                        $this->summariseLot($lot, $percent)
                    ))
                    ->values()
                    ->all();

                return [
                    'line_no' => $lineNo === '' ? null : $lineNo,
                    'percent' => $percent,
                    'is_default' => ! array_key_exists($key, $extents),
                    'joints' => $lineJoints->count(),
                    'welded' => $welded->count(),
                    'lots' => $lots,
                ];
            })
            ->values()
            ->all();
    }

    public function setExtent(int $projectId, ?string $lineNo, int $percent, ?User $user): void
    {
        $line = trim((string) $lineNo);
        $exists = Joint::query()
            ->where('project_id', $projectId)
            ->where(fn ($query) => $line === ''
                ? $query->whereNull('line_no')->orWhere('line_no', '')
                : $query->where('line_no', $line))
            ->exists();

        if (! $exists) {
            throw ValidationException::withMessages([
                'line_no' => 'Line ini tidak punya joint di project terpilih.',
            ]);
        }

        NdtExtent::query()->updateOrCreate(
            ['project_id' => $projectId, 'line_no' => $line],
            ['percent' => $percent, 'updated_by' => $user?->id]
        );
    }

    /**
     * Pilih sampel acak untuk setiap lot di satu line sampai target terpenuhi.
     * Pilihan disebar merata di antara joint yang belum diperiksa supaya
     * hasilnya bisa diulang (tidak bergantung angka acak).
     *
     * @return int jumlah joint yang baru dipilih
     */
    public function selectSamples(int $projectId, ?string $lineNo): int
    {
        $line = trim((string) $lineNo);
        $percent = $this->extentMap([$projectId])[$this->lineKey($projectId, $line)] ?? self::DEFAULT_PERCENT;

        if ($percent >= 100) {
            throw ValidationException::withMessages([
                'line_no' => 'Line ini 100% NDT: semua joint las sudah wajib NDT, tidak perlu memilih sampel.',
            ]);
        }

        return DB::transaction(function () use ($projectId, $line, $percent): int {
            $selected = 0;

            $lots = $this->weldedLineJoints($projectId, $line, lock: true)
                ->groupBy(fn (Joint $joint): string => $this->welderKey($joint->welder));

            foreach ($lots as $lot) {
                $summary = $this->summariseLot($lot, $percent);
                $needed = $summary['shortfall'];
                if ($needed <= 0) {
                    continue;
                }

                $candidates = $this->candidates($lot);
                foreach ($this->spread($candidates, $needed) as $joint) {
                    $this->markSelected($joint, self::REASON_RANDOM);
                    $selected++;
                }
            }

            return $selected;
        });
    }

    /**
     * Pilih atau batalkan satu joint sebagai sampel NDT (oleh QC).
     */
    public function setSelection(Joint $joint, bool $selected): Joint
    {
        return DB::transaction(function () use ($joint, $selected): Joint {
            $joint = Joint::query()->lockForUpdate()->findOrFail($joint->id);

            if ($this->isBolted($joint)) {
                throw ValidationException::withMessages([
                    'joint_id' => 'Joint baut tidak memakai NDT.',
                ]);
            }

            $percent = $this->percentFor($joint);
            if ($percent >= 100) {
                throw ValidationException::withMessages([
                    'joint_id' => 'Line ini 100% NDT: semua joint las sudah wajib NDT.',
                ]);
            }

            if ($selected) {
                if (! $this->isWelded($joint) || strtoupper((string) $joint->status) === 'TESTED' || $this->isCutOut($joint)) {
                    throw ValidationException::withMessages([
                        'joint_id' => 'Sampel NDT dipilih dari joint yang sudah dilas dan belum diuji tekan.',
                    ]);
                }

                if (! $joint->ndt_selected) {
                    $this->markSelected($joint, self::REASON_RANDOM);
                }

                return $joint->fresh();
            }

            if (! $joint->ndt_selected) {
                return $joint;
            }

            if ($joint->ndt_reason !== self::REASON_RANDOM) {
                throw ValidationException::withMessages([
                    'joint_id' => 'Sampel penalti atau seluruh lot tidak bisa dibatalkan.',
                ]);
            }

            if ($this->hasNdtReport($joint)) {
                throw ValidationException::withMessages([
                    'joint_id' => 'Joint ini sudah punya laporan NDT dan tetap dihitung sebagai sampel.',
                ]);
            }

            $summary = $this->summariseLot($this->lotJoints($joint), $percent);
            if ($summary['target'] > $summary['sampled'] - 1) {
                throw ValidationException::withMessages([
                    'joint_id' => sprintf(
                        'Sampel welder %s di line %s akan kurang dari target %d joint. Pilih joint pengganti dulu.',
                        $joint->welder ?: '(tanpa nama)',
                        $joint->line_no ?: '(tanpa line)',
                        $summary['target']
                    ),
                ]);
            }

            $joint->forceFill(['ndt_selected' => false, 'ndt_reason' => null])->save();

            return $joint->fresh();
        });
    }

    /**
     * Dipanggil di dalam transaksi setelah laporan RT/UT/PT FAIL tersimpan
     * (joint sudah berstatus REPAIR).
     */
    public function applyProgressiveSampling(Joint $joint, Inspection $inspection): void
    {
        if (strtoupper((string) $inspection->result) !== 'FAIL'
            || ! in_array(strtoupper((string) $inspection->kind), self::NDT_KINDS, true)
            || $this->isBolted($joint)) {
            return;
        }

        $percent = $this->percentFor($joint);
        if ($percent <= 0 || $percent >= 100) {
            return;
        }

        // Joint yang diperiksa menjadi sampel walau tadinya tidak dipilih.
        if (! $joint->ndt_selected) {
            $this->markSelected($joint, self::REASON_RANDOM);
        }

        // Pemeriksaan ulang hasil repair tidak memicu penalti (para. 341.3.4).
        $earlierFail = $joint->inspections()
            ->whereKeyNot($inspection->id)
            ->whereIn('kind', self::NDT_KINDS)
            ->where('result', 'FAIL')
            ->exists();
        if ($earlierFail) {
            return;
        }

        [$reason, $count] = match ($joint->ndt_reason) {
            self::REASON_PENALTY_1 => [self::REASON_PENALTY_2, 2],
            self::REASON_PENALTY_2, self::REASON_FULL_LOT => [self::REASON_FULL_LOT, null],
            default => [self::REASON_PENALTY_1, 2],
        };

        $candidates = $this->candidates($this->lotJoints($joint)->reject(fn (Joint $member): bool => $member->id === $joint->id));
        $picked = $count === null ? $candidates : $candidates->take($count);

        foreach ($picked as $member) {
            $this->markSelected($member, $reason);
        }
    }

    /**
     * Joint las satu line (bukan baut, bukan cut-out), lengkap dengan inspeksinya.
     *
     * @return Collection<int, Joint>
     */
    private function weldedLineJoints(?int $projectId, ?string $lineNo, bool $lock = false): Collection
    {
        if (! $projectId) {
            return collect();
        }

        $line = trim((string) $lineNo);
        $query = Joint::query()
            ->where('project_id', $projectId)
            ->where(fn ($q) => $line === ''
                ? $q->whereNull('line_no')->orWhere('line_no', '')
                : $q->where('line_no', $line))
            ->whereIn('status', self::WELDED_STATES)
            ->with('inspections:id,joint_id,kind,result')
            ->orderBy('weld_date')
            ->orderBy('id');

        if ($lock) {
            $query->lockForUpdate();
        }

        return $query->get()
            ->reject(fn (Joint $joint): bool => $this->isBolted($joint) || $this->isCutOut($joint))
            ->values();
    }

    /**
     * Joint yang masih bisa dipilih sebagai sampel: belum diperiksa NDT,
     * belum dipilih, belum diuji tekan, dan tidak sedang repair.
     *
     * @param  Collection<int, Joint>  $lot
     * @return Collection<int, Joint>
     */
    private function candidates(Collection $lot): Collection
    {
        return $lot
            ->reject(fn (Joint $joint): bool => $this->isSampled($joint)
                || in_array(strtoupper((string) $joint->status), ['TESTED', 'REPAIR'], true))
            ->values();
    }

    /**
     * Ambil $count item yang tersebar merata dari daftar.
     *
     * @param  Collection<int, Joint>  $items
     * @return Collection<int, Joint>
     */
    private function spread(Collection $items, int $count): Collection
    {
        $total = $items->count();
        if ($count >= $total) {
            return $items;
        }

        return collect(range(0, $count - 1))
            ->map(fn (int $i): Joint => $items[(int) floor(($i + 0.5) * $total / $count)]);
    }

    private function markSelected(Joint $joint, string $reason): void
    {
        $joint->forceFill(['ndt_selected' => true, 'ndt_reason' => $reason])->save();
    }

    private function isWelded(Joint $joint): bool
    {
        return in_array(strtoupper((string) $joint->status), self::WELDED_STATES, true);
    }

    private function lineKey(?int $projectId, ?string $lineNo): string
    {
        return (int) $projectId.'|'.trim((string) $lineNo);
    }

    private function welderKey(?string $welder): string
    {
        return strtoupper(trim((string) $welder));
    }

    private function lotKey(Joint $joint): string
    {
        return $this->lineKey($joint->project_id, $joint->line_no).'|'.$this->welderKey($joint->welder);
    }
}
