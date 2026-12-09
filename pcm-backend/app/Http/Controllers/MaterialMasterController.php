<?php

namespace App\Http\Controllers;

use App\Models\LineService;
use App\Models\MaterialStandard;
use App\Models\PipeSchedule;
use App\Models\SystemParameter;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Collection;
use Illuminate\Support\Str;

/**
 * Daftar pilihan (dropdown) untuk form Material Control. Semua tipe di sini
 * hanya-baca dan cukup butuh izin stock.view, sehingga role material bisa
 * memakai master company-wide tanpa akses tulis ke master tersebut.
 */
class MaterialMasterController extends Controller
{
    /**
     * Tipe master => kategori system_parameters.
     *
     * @var array<string, string>
     */
    private const PARAMETER_TYPES = [
        'units' => 'material_unit',
        'vendors' => 'material_vendor',
        'packing-types' => 'packing_type',
        'storage-sites' => 'storage_site',
        'plant-areas' => 'plant_area',
    ];

    public function index(Request $request, string $type): JsonResponse
    {
        abort_unless(
            in_array($type, ['categories', 'storage-areas', 'line-numbers', 'sizes', 'schedules', ...array_keys(self::PARAMETER_TYPES)], true),
            404
        );
        abort_unless($request->user()->hasPermission('stock.view'), 403);

        return response()->json(match ($type) {
            'categories' => $this->categories(),
            'storage-areas' => $this->storageAreas((string) $request->query('site', '')),
            'line-numbers' => $this->lineNumbers($request->integer('project_id') ?: null),
            'sizes' => $this->sizes(),
            'schedules' => $this->schedules(),
            default => $this->parameters(self::PARAMETER_TYPES[$type]),
        });
    }

    /**
     * Tambah vendor dari form Receiving. Tanpa ini role material buntu bila
     * master vendor kosong, karena Master Parameter hanya untuk admin.
     * Nama yang sudah ada (abaikan besar kecil huruf) dipakai ulang dan
     * diaktifkan kembali, jadi tidak ada vendor ganda.
     */
    public function storeVendor(Request $request): JsonResponse
    {
        abort_unless($request->user()->hasPermission('stock.write'), 403);

        $data = $request->validate([
            'name' => ['required', 'string', 'max:128'],
        ], [
            'name.required' => 'Nama vendor wajib diisi.',
            'name.max' => 'Nama vendor maksimal 128 karakter.',
        ]);
        $name = preg_replace('/\s+/', ' ', trim($data['name']));

        $existing = SystemParameter::query()
            ->where('category', 'material_vendor')
            ->whereRaw('LOWER(name) = ?', [mb_strtolower($name)])
            ->first();
        if ($existing) {
            if (! $existing->is_active) {
                $existing->update(['is_active' => true]);
            }

            return response()->json($existing->only(['id', 'code', 'name']));
        }

        $baseCode = Str::limit(strtoupper(Str::slug($name, '_')) ?: 'VENDOR', 56, '');
        $code = $baseCode;
        for ($suffix = 2; SystemParameter::query()->where('category', 'material_vendor')->where('code', $code)->exists(); $suffix++) {
            $code = "{$baseCode}_{$suffix}";
        }

        $vendor = SystemParameter::query()->create([
            'category' => 'material_vendor',
            'code' => $code,
            'name' => $name,
            'sort_order' => (int) SystemParameter::query()->where('category', 'material_vendor')->max('sort_order') + 1,
            'is_active' => true,
        ]);

        return response()->json($vendor->only(['id', 'code', 'name']), 201);
    }

    /**
     * Kategori system_parameters untuk area simpan milik satu lokasi simpan.
     */
    public static function storageAreaCategory(string $site): string
    {
        return 'storage_area_'.strtoupper($site);
    }

    /**
     * @return Collection<int, array{code: string, name: string}>
     */
    private function categories(): Collection
    {
        return MaterialStandard::query()
            ->whereNotNull('category')
            ->select('category')
            ->distinct()
            ->orderBy('category')
            ->get()
            ->map(fn (MaterialStandard $standard): array => [
                'code' => strtoupper($standard->category),
                'name' => $standard->category,
            ])
            ->values();
    }

    /**
     * @return Collection<int, SystemParameter>
     */
    private function parameters(string $category): Collection
    {
        return SystemParameter::query()
            ->where('category', $category)
            ->where('is_active', true)
            ->orderBy('sort_order')
            ->orderBy('name')
            ->get(['id', 'code', 'name']);
    }

    /**
     * @return Collection<int, SystemParameter>
     */
    private function storageAreas(string $site): Collection
    {
        if ($site === '') {
            return collect();
        }

        return $this->parameters(self::storageAreaCategory($site));
    }

    /**
     * @return Collection<int, array{code: string, name: string}>
     */
    private function lineNumbers(?int $projectId): Collection
    {
        return LineService::query()
            ->when($projectId, fn ($query) => $query->where('project_id', $projectId))
            ->whereNotNull('line_no')
            ->orderBy('line_no')
            ->get(['line_no', 'service_name'])
            ->unique('line_no')
            ->map(fn (LineService $line): array => [
                'code' => $line->line_no,
                'name' => $line->service_name ? "{$line->line_no} - {$line->service_name}" : $line->line_no,
            ])
            ->values();
    }

    /**
     * @return Collection<int, string>
     */
    private function sizes(): Collection
    {
        return PipeSchedule::query()
            ->whereNotNull('nominal_size')
            ->orderBy('nps_mm')
            ->pluck('nominal_size')
            ->unique()
            ->values();
    }

    /**
     * Schedule pipa dari master Pipe Schedule ditambah rating kelas
     * (150#, 300#, ...) dari master Material Standard untuk flange/fitting.
     *
     * @return Collection<int, string>
     */
    private function schedules(): Collection
    {
        $pipeSchedules = PipeSchedule::query()->whereNotNull('schedule')->distinct()->pluck('schedule');
        $ratings = MaterialStandard::query()->whereNotNull('rating_class')
            ->where('rating_class', '!=', 'N/A')->distinct()->pluck('rating_class');

        return $pipeSchedules->sort(SORT_NATURAL)->values()
            ->merge($ratings->sort(SORT_NATURAL)->values())
            ->unique()
            ->values();
    }
}
