<?php

namespace App\Http\Controllers;

use App\Models\Drawing;
use App\Models\EngineeringBoq;
use App\Services\BoqSyncService;
use App\Services\IsometricEngineeringService;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;

class BoqGenerationController extends Controller
{
    public function __construct(private readonly BoqSyncService $boqSync) {}

    /**
     * Sinkronkan item BOQ Engineering dari data aktual Welding Map & Drawing.
     */
    public function sync(Request $request): JsonResponse
    {
        abort_unless(
            $request->user()->hasPermission('drawing.write'),
            403,
            'Akses ditolak: butuh izin drawing.write'
        );

        $request->validate([
            'project_id' => ['required', 'integer', 'exists:projects,id'],
            'drawing_id' => ['nullable', 'integer', 'exists:drawings,id'],
        ]);

        $projectId = (int) $request->input('project_id');
        $drawingId = $request->filled('drawing_id') ? (int) $request->input('drawing_id') : null;
        $deptId = $request->user()->department_id;

        $drawings = Drawing::query()->where('project_id', $projectId)->when($drawingId, fn ($q) => $q->whereKey($drawingId))->get();
        foreach ($drawings as $drawing) {
            app(IsometricEngineeringService::class)->sync($drawing);
        }
        $items = EngineeringBoq::query()->where('project_id', $projectId)->where('source', 'ISO')->get();

        return response()->json([
            'message' => sprintf('Berhasil menyinkronkan %d item BOQ dari data Welding Map.', $items->count()),
            'count' => $items->count(),
            'items' => $items,
        ]);
    }
}
