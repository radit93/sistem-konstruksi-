<?php

namespace App\Http\Controllers;

use App\Models\Joint;
use App\Services\NdtSamplingService;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;

/**
 * Rencana NDT QA/QC (D-8 b): persen NDT per line, ringkasan lot per welder,
 * dan pemilihan sampel. Aturannya ada di NdtSamplingService.
 */
class QcNdtController extends Controller
{
    public function __construct(private readonly NdtSamplingService $sampling) {}

    public function plan(Request $request): JsonResponse
    {
        $this->authorizeQc($request, 'inspection.view');
        $validated = $request->validate([
            'project_id' => ['required', 'integer', 'exists:projects,id'],
        ]);

        return response()->json($this->sampling->plan((int) $validated['project_id']));
    }

    public function updateExtent(Request $request): JsonResponse
    {
        $this->authorizeQc($request, 'inspection.write');
        $validated = $request->validate([
            'project_id' => ['required', 'integer', 'exists:projects,id'],
            'line_no' => ['nullable', 'string', 'max:128'],
            'percent' => ['required', 'integer', 'min:0', 'max:100'],
        ], [
            'percent.*' => 'Persen NDT harus angka 0 sampai 100.',
        ]);

        $projectId = (int) $validated['project_id'];
        $this->sampling->setExtent($projectId, $validated['line_no'] ?? null, (int) $validated['percent'], $request->user());

        return response()->json($this->sampling->plan($projectId));
    }

    public function selectSamples(Request $request): JsonResponse
    {
        $this->authorizeQc($request, 'inspection.write');
        $validated = $request->validate([
            'project_id' => ['required', 'integer', 'exists:projects,id'],
            'line_no' => ['nullable', 'string', 'max:128'],
        ]);

        $projectId = (int) $validated['project_id'];
        $selected = $this->sampling->selectSamples($projectId, $validated['line_no'] ?? null);

        return response()->json([
            'selected' => $selected,
            'plan' => $this->sampling->plan($projectId),
        ]);
    }

    public function updateSelection(Request $request, int $id): JsonResponse
    {
        $this->authorizeQc($request, 'inspection.write');
        $validated = $request->validate([
            'selected' => ['required', 'boolean'],
        ]);

        $joint = $this->sampling->setSelection(Joint::query()->findOrFail($id), (bool) $validated['selected']);

        return response()->json([
            'id' => $joint->id,
            'ndt_selected' => (bool) $joint->ndt_selected,
            'ndt_reason' => $joint->ndt_reason,
            'ndt_required' => $this->sampling->isRequired($joint),
        ]);
    }

    private function authorizeQc(Request $request, string $permission): void
    {
        abort_unless(
            $request->user()?->hasPermission($permission),
            403,
            $permission === 'inspection.write'
                ? 'Hanya QA/QC yang boleh mengatur sampel NDT.'
                : 'Anda tidak punya akses ke data inspeksi QC.'
        );
    }
}
