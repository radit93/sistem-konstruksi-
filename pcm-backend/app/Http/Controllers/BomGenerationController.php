<?php

namespace App\Http\Controllers;

use App\Models\Drawing;
use App\Services\AutoBomService;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;

class BomGenerationController extends Controller
{
    public function __construct(private readonly AutoBomService $autoBom) {}

    /**
     * Generate BOM/MTO draft dari isometrik drawing dan piping class.
     * `?preview=1` mengembalikan rencana baris tanpa menulis ke database.
     */
    public function store(Request $request, Drawing $drawing): JsonResponse
    {
        abort_unless(
            $request->user()->hasPermission('drawing.write'),
            403,
            'Akses ditolak: butuh izin drawing.write'
        );

        $pipingClass = $this->autoBom->resolvePipingClass($drawing);

        if ($request->boolean('preview')) {
            $preview = $this->autoBom->previewForDrawing($drawing);

            return response()->json([
                'preview' => true,
                'message' => sprintf(
                    'Preview generate BOM dari piping class %s: %d baris akan dibuat, %d baris auto lama diganti.',
                    $pipingClass,
                    count($preview['items']),
                    $preview['replace_count']
                ),
                'piping_class' => $pipingClass,
                'count' => count($preview['items']),
                'replace_count' => $preview['replace_count'],
                'items' => $preview['items'],
            ]);
        }

        $items = $this->autoBom->generateForDrawing($drawing);
        $items->each(fn ($item) => $item->load(['materialStandard', 'drawing']));

        return response()->json([
            'message' => sprintf(
                'BOM berhasil digenerate otomatis dari piping class %s (%d item).',
                $pipingClass,
                $items->count()
            ),
            'piping_class' => $pipingClass,
            'count' => $items->count(),
            'items' => $items,
        ]);
    }
}
