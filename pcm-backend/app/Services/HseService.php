<?php

namespace App\Services;

use App\Models\HsePermit;
use App\Models\SystemParameter;
use App\Models\User;
use Illuminate\Database\Eloquent\Builder;
use Illuminate\Database\QueryException;
use Illuminate\Support\Carbon;
use Illuminate\Validation\ValidationException;

/**
 * Aturan bisnis HSE yang dipakai CrudController dan command terjadwal:
 * daftar pilihan (master), penomoran dokumen, kedaluwarsa permit, dan
 * perhitungan safe man-hours sejak LTI terakhir.
 */
class HseService
{
    public const TIMEZONE = 'Asia/Jakarta';

    /**
     * Kategori master di system_parameters. Kalau kategori belum punya baris
     * aktif, daftar bawaan di bawah dipakai supaya form tidak pernah kosong.
     */
    public const MASTER_CATEGORIES = [
        'permit_types' => 'hse_permit_type',
        'hazard_categories' => 'hse_hazard_category',
        'log_kinds' => 'hse_log_kind',
        'shifts' => 'hse_shift',
    ];

    public const DEFAULTS = [
        'permit_types' => [
            'HOT_WORK' => 'Hot Work (las / potong)',
            'CONFINED_SPACE' => 'Confined Space',
            'WORKING_AT_HEIGHT' => 'Working at Height',
            'LIFTING' => 'Lifting / Rigging',
            'EXCAVATION' => 'Excavation',
            'LOTO' => 'LOTO / isolasi energi',
            'COLD_WORK' => 'Cold Work',
        ],
        'hazard_categories' => [
            'UNSAFE_ACT' => 'Unsafe act',
            'UNSAFE_CONDITION' => 'Unsafe condition',
            'NEAR_MISS' => 'Near miss',
            'ENVIRONMENT' => 'Environment',
        ],
        'log_kinds' => [
            'tbm' => 'Toolbox meeting',
            'permit' => 'Work permit',
            'finding' => 'Hazard finding',
            'inspection' => 'Inspeksi',
            'induction' => 'Induksi',
            'incident' => 'Insiden',
        ],
        'shifts' => [
            'PAGI' => 'Pagi',
            'SIANG' => 'Siang',
            'MALAM' => 'Malam',
        ],
    ];

    /** Skala severity dipakai untuk warna dan prioritas, jadi tetap di kode. */
    public const HAZARD_SEVERITIES = [
        'LOW' => 'Low',
        'MEDIUM' => 'Medium',
        'HIGH' => 'High',
        'CRITICAL' => 'Critical',
    ];

    /** Status permit yang masih berarti "izin sudah diberikan". */
    public const PERMIT_LIVE = ['APPROVED', 'EXPIRED'];

    /**
     * Semua daftar pilihan HSE dalam bentuk [[code, label], ...].
     *
     * @return array<string, array<int, array{0: string, 1: string}>>
     */
    public function options(): array
    {
        $rows = SystemParameter::query()
            ->whereIn('category', array_values(self::MASTER_CATEGORIES))
            ->where('is_active', true)
            ->orderBy('sort_order')
            ->orderBy('name')
            ->get(['category', 'code', 'name']);

        $out = [];
        foreach (self::MASTER_CATEGORIES as $key => $category) {
            $list = $rows->where('category', $category)
                ->filter(fn ($row) => trim((string) $row->code) !== '')
                ->map(fn ($row) => [(string) $row->code, (string) $row->name])
                ->values()
                ->all();

            $out[$key] = $list ?: collect(self::DEFAULTS[$key])
                ->map(fn ($label, $code) => [(string) $code, $label])
                ->values()
                ->all();
        }

        $out['hazard_severities'] = collect(self::HAZARD_SEVERITIES)
            ->map(fn ($label, $code) => [$code, $label])
            ->values()
            ->all();

        return $out;
    }

    /** @return array<int, string> */
    public function codes(string $key): array
    {
        return array_map(fn ($pair) => $pair[0], $this->options()[$key] ?? []);
    }

    /**
     * Tolak kode di luar master. Nilai lama yang tidak diubah tetap boleh
     * disimpan ulang supaya data historis tidak terkunci saat master berubah.
     *
     * @param  array<string, mixed>  $data
     * @param  array<string, string>  $fields  field => kunci options()
     * @param  array<string, mixed>  $current  nilai tersimpan (untuk update)
     */
    public function assertCodes(array $data, array $fields, array $current = []): void
    {
        $errors = [];
        foreach ($fields as $field => $key) {
            if (! array_key_exists($field, $data) || $data[$field] === null || $data[$field] === '') {
                continue;
            }
            $value = (string) $data[$field];
            if (array_key_exists($field, $current) && (string) $current[$field] === $value) {
                continue;
            }
            if (! in_array($value, $this->codes($key), true)) {
                $errors[$field] = 'Pilihan tidak ada di master HSE. Pilih dari daftar yang tersedia.';
            }
        }

        if ($errors) {
            throw ValidationException::withMessages($errors);
        }
    }

    /**
     * Nomor dokumen berikutnya berdasarkan sufiks terbesar, bukan jumlah baris,
     * supaya nomor tidak mundur setelah ada data yang dihapus.
     */
    public function nextNumber(string $modelClass, string $column, string $prefix): string
    {
        $max = 0;
        $modelClass::query()
            ->where($column, 'like', $prefix.'%')
            ->pluck($column)
            ->each(function ($number) use ($prefix, &$max) {
                $suffix = substr((string) $number, strlen($prefix));
                if (ctype_digit($suffix)) {
                    $max = max($max, (int) $suffix);
                }
            });

        return $prefix.str_pad((string) ($max + 1), 3, '0', STR_PAD_LEFT);
    }

    public function isDuplicateNumber(QueryException $exception, string $column): bool
    {
        $message = $exception->getMessage();

        return in_array($exception->errorInfo[1] ?? null, [1062, 19], true)
            && str_contains($message, $column);
    }

    /**
     * Permit APPROVED yang masa berlakunya sudah lewat menjadi EXPIRED.
     * Dipanggil oleh scheduler dan sebelum data permit dibaca, jadi status
     * tetap benar walaupun cron belum berjalan.
     */
    public function expirePermits(?int $projectId = null): int
    {
        return HsePermit::query()
            ->where('status', 'APPROVED')
            ->whereNotNull('valid_to')
            ->where('valid_to', '<', now())
            ->when($projectId, fn (Builder $q) => $q->where('project_id', $projectId))
            ->update(['status' => 'EXPIRED', 'updated_at' => now()]);
    }

    /**
     * Alasan user tidak boleh menyetujui/menolak permit, atau null bila boleh.
     * Keputusan permit dipegang anggota departemen HSE (bukan atasan seperti
     * PM atau Super Admin), dan pembuat permit tidak boleh memutus permitnya
     * sendiri supaya selalu ada orang kedua yang memeriksa.
     */
    public function permitDecisionBlock(User $user, HsePermit $permit): ?string
    {
        if (! $user->hasPermission('hse.approve')) {
            return 'Akses ditolak: butuh izin hse.approve untuk menyetujui permit.';
        }

        if ($user->department?->code !== 'HSE') {
            return 'Persetujuan permit hanya oleh anggota departemen HSE.';
        }

        if ((int) $permit->created_by === (int) $user->id) {
            return 'Permit yang Anda ajukan sendiri harus disetujui anggota HSE lain.';
        }

        return null;
    }

    /**
     * KPI HSE satu project (atau semua project bila query tidak difilter).
     * Dipakai /hse-summary dan Global Dashboard supaya angkanya sama.
     *
     * @return array<string, array<string, mixed>>
     */
    public function summary(Builder $hazards, Builder $permits, Builder $tbm, Builder $manhours, Builder $logs): array
    {
        $openStatuses = ['OPEN', 'IN_PROGRESS', 'REOPENED'];
        $now = now(self::TIMEZONE);
        $today = $now->toDateString();

        return [
            'hazards' => [
                'total' => (clone $hazards)->count(),
                'open' => (clone $hazards)->whereIn('status', $openStatuses)->count(),
                'overdue' => (clone $hazards)
                    ->whereIn('status', $openStatuses)
                    ->whereNotNull('due_date')
                    ->whereDate('due_date', '<', $today)
                    ->count(),
                'waiting_verification' => (clone $hazards)->where('status', 'RESOLVED')->count(),
                'closed' => (clone $hazards)->where('status', 'CLOSED')->count(),
                'reported_this_month' => (clone $hazards)
                    ->whereYear('found_date', $now->year)
                    ->whereMonth('found_date', $now->month)
                    ->count(),
            ],
            'permits' => [
                'total' => (clone $permits)->count(),
                'pending' => (clone $permits)->where('status', 'PENDING')->count(),
                'active' => (clone $permits)
                    ->where('status', 'APPROVED')
                    ->where(fn (Builder $query) => $query->whereNull('valid_to')->orWhere('valid_to', '>=', now()))
                    ->count(),
                'expired' => (clone $permits)->where('status', 'EXPIRED')->count(),
            ],
            'tbm' => [
                'total' => (clone $tbm)->count(),
                'this_month' => (clone $tbm)
                    ->whereYear('tbm_date', $now->year)
                    ->whereMonth('tbm_date', $now->month)
                    ->count(),
                'last_date' => (clone $tbm)->max('tbm_date'),
                'attendees_total' => (int) (clone $tbm)->sum('attendees_count'),
            ],
            'manhours' => [
                'total' => round((float) (clone $manhours)->sum('manhours'), 2),
                'this_month' => round((float) (clone $manhours)
                    ->whereYear('work_date', $now->year)
                    ->whereMonth('work_date', $now->month)
                    ->sum('manhours'), 2),
                'days_recorded' => (clone $manhours)->distinct()->count('work_date'),
            ],
            'lti' => $this->safeManhours($logs, $manhours),
        ];
    }

    /**
     * Safe man-hours dihitung sejak LTI terakhir. Tanpa LTI, seluruh jam
     * kerja project dihitung aman.
     *
     * @return array{last_lti_date: ?string, since_last_lti: float, days_without_lti: ?int, lti_total: int}
     */
    public function safeManhours(Builder $logs, Builder $manhours): array
    {
        $ltiLogs = (clone $logs)->where('kind', 'incident')->where('is_lti', true);
        $lastLti = (clone $ltiLogs)->max('log_date');
        $lastLtiDate = $lastLti ? substr((string) $lastLti, 0, 10) : null;

        $safe = (clone $manhours)
            ->when($lastLtiDate, fn (Builder $q) => $q->whereDate('work_date', '>', $lastLtiDate))
            ->sum('manhours');

        $today = now(self::TIMEZONE)->startOfDay();

        return [
            'last_lti_date' => $lastLtiDate,
            'since_last_lti' => round((float) $safe, 2),
            'days_without_lti' => $lastLtiDate
                ? (int) Carbon::parse($lastLtiDate, self::TIMEZONE)->diffInDays($today)
                : null,
            'lti_total' => (clone $ltiLogs)->count(),
        ];
    }
}
