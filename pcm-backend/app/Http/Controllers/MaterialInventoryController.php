<?php

namespace App\Http\Controllers;

use App\Models\MaterialAdjustment;
use App\Models\MaterialIssuing;
use App\Models\MaterialReturn;
use App\Models\MaterialStockMovement;
use App\Models\MaterialStoring;
use App\Models\Permission;
use App\Models\User;
use App\Services\MaterialFlowService;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;

class MaterialInventoryController extends Controller
{
    public function __construct(private readonly MaterialFlowService $flow) {}

    public function storeReturn(Request $request): JsonResponse
    {
        abort_unless($request->user()->hasPermission('stock.write'), 403);
        $data = $request->validate([
            'project_id' => ['required', 'integer', 'exists:projects,id'],
            'material_issuing_id' => ['required', 'integer', 'exists:material_issuings,id'],
            'qty' => ['required', 'numeric', 'gt:0'],
            'condition' => ['required', 'in:GOOD,DAMAGED,SCRAP'],
            'reason' => ['nullable', 'string', 'max:2000'],
        ]);

        $issuing = MaterialIssuing::query()->findOrFail($data['material_issuing_id']);
        abort_unless((int) $issuing->project_id === (int) $data['project_id'], 422, 'Issuing berbeda project.');
        abort_unless($issuing->material_storing_id, 422, 'Issuing tidak terhubung ke lot stok.');

        $stock = MaterialStoring::query()->findOrFail($issuing->material_storing_id);
        $this->assertDepartment($request, $stock);

        $return = $this->flow->createReturn($issuing, $data, $request->user());

        return response()->json($return, 201);
    }

    public function storeAdjustment(Request $request): JsonResponse
    {
        abort_unless($request->user()->hasPermission('stock.write'), 403);
        $data = $request->validate([
            'project_id' => ['required', 'integer', 'exists:projects,id'],
            'material_storing_id' => ['required', 'integer', 'exists:material_storings,id'],
            'qty_delta' => ['required', 'numeric', 'not_in:0'],
            'reason' => ['required', 'string', 'max:128'],
            'notes' => ['nullable', 'string', 'max:2000'],
        ]);

        $stock = MaterialStoring::query()->findOrFail($data['material_storing_id']);
        abort_unless((int) $stock->project_id === (int) $data['project_id'], 422, 'Stok berbeda project.');
        $this->assertDepartment($request, $stock);
        $adjustment = $this->flow->requestAdjustment($stock, $data, $request->user());

        return response()->json($adjustment, 201);
    }

    public function indexReturns(Request $request): JsonResponse
    {
        abort_unless($request->user()->hasPermission('stock.view'), 403);
        $projectId = $request->validate(['project_id' => ['required', 'integer', 'exists:projects,id']])['project_id'];
        $user = $request->user();

        $query = MaterialReturn::query()->with(['issuing', 'storing'])
            ->where('project_id', $projectId);

        if (! $user->isSuperAdmin() && $user->role !== 'project_manager') {
            $query->where('department_id', $user->department_id);
        }

        return response()->json($query->latest()->get());
    }

    public function indexAdjustments(Request $request): JsonResponse
    {
        abort_unless($request->user()->hasPermission('stock.view'), 403);
        $projectId = $request->validate(['project_id' => ['required', 'integer', 'exists:projects,id']])['project_id'];
        $user = $request->user();

        $query = MaterialAdjustment::query()->with('storing')->where('project_id', $projectId);

        if (! $user->isSuperAdmin() && $user->role !== 'project_manager') {
            $query->whereHas('storing', fn ($stock) => $stock->where('department_id', $user->department_id));
        }

        $canDecide = $this->canDecideAdjustments($user);

        return response()->json($query->latest()->get()->each(function (MaterialAdjustment $adjustment) use ($user, $canDecide): void {
            $adjustment->setAttribute('can_approve', $canDecide
                && $adjustment->status === 'PENDING'
                && ($user->isSuperAdmin() || (int) $adjustment->requested_by !== (int) $user->id));
            $adjustment->setAttribute('can_cancel', $adjustment->status === 'PENDING'
                && (int) $adjustment->requested_by === (int) $user->id);
        }));
    }

    /**
     * Mutasi material dari ledger material_stock_movements (pengganti tabel
     * legacy stock, M-9). Bentuk baris mengikuti data lama (move_date, kind,
     * description, ...) supaya Overview dan export CSV cukup ganti sumber.
     */
    public function indexMovements(Request $request): JsonResponse
    {
        $user = $request->user();
        abort_unless(collect(['stock.view', 'stock.write', 'material_inspection.view', 'material_inspection.write'])
            ->contains(fn (string $code): bool => $user->hasPermission($code)), 403);
        $filters = $request->validate(['project_id' => ['nullable', 'integer', 'exists:projects,id']]);
        $department = $request->header('X-Department-Id');

        $movements = MaterialStockMovement::query()
            ->with(['storing:id,item_code,item_name,specification,size,heat_no,location_detail,receiving_id', 'storing.receiving:id,po_no', 'creator:id,name'])
            ->when($filters['project_id'] ?? null, fn ($query, $projectId) => $query->where('project_id', $projectId))
            ->when(($user->isSuperAdmin() || $user->role === 'project_manager') && is_numeric($department) && (int) $department > 0,
                fn ($query) => $query->where('department_id', (int) $department))
            ->orderByDesc('occurred_at')
            ->orderByDesc('id')
            ->get();

        return response()->json($movements->map(fn (MaterialStockMovement $movement): array => [
            'id' => $movement->id,
            'project_id' => $movement->project_id,
            'material_storing_id' => $movement->material_storing_id,
            'move_date' => $movement->occurred_at?->toDateString(),
            'kind' => $movement->type,
            'item_code' => $movement->storing?->item_code,
            'description' => $movement->storing?->item_name,
            'spec' => $movement->storing?->specification,
            'size' => $movement->storing?->size,
            'qty' => (float) $movement->qty,
            'balance_after' => (float) $movement->balance_after,
            'unit' => $movement->unit,
            'heat_no' => $movement->storing?->heat_no,
            'po_no' => $movement->storing?->receiving?->po_no,
            'location' => $movement->to_location ?: $movement->storing?->location_detail,
            'requestor' => $movement->creator?->name,
            'reference_type' => $movement->reference_type,
            'reference_id' => $movement->reference_id,
            'department_id' => $movement->department_id,
        ])->values());
    }

    public function approveAdjustment(Request $request, MaterialAdjustment $adjustment): JsonResponse
    {
        abort_unless($this->canDecideAdjustments($request->user()), 403, 'Akses ditolak: butuh izin menyetujui adjustment stok.');
        $this->assertDepartment($request, $adjustment->storing()->firstOrFail());

        return response()->json($this->flow->approveAdjustment($adjustment, $request->user()));
    }

    public function cancelAdjustment(Request $request, MaterialAdjustment $adjustment): JsonResponse
    {
        abort_unless($request->user()->hasPermission('stock.write'), 403);
        $this->assertDepartment($request, $adjustment->storing()->firstOrFail());

        return response()->json($this->flow->cancelAdjustment($adjustment, $request->user()));
    }

    public function rejectAdjustment(Request $request, MaterialAdjustment $adjustment): JsonResponse
    {
        abort_unless($this->canDecideAdjustments($request->user()), 403, 'Akses ditolak: butuh izin menyetujui adjustment stok.');
        $this->assertDepartment($request, $adjustment->storing()->firstOrFail());

        return response()->json($this->flow->rejectAdjustment($adjustment, $request->user()));
    }

    /**
     * Approve/reject adjustment memakai izin terpisah stock.adjust.approve
     * (M-8). Selama kode itu belum terdaftar di katalog (menunggu track P),
     * keputusan tetap memakai stock.write supaya alur tidak terputus.
     */
    private function canDecideAdjustments(User $user): bool
    {
        $permission = Permission::query()->where('code', 'stock.adjust.approve')->exists()
            ? 'stock.adjust.approve'
            : 'stock.write';

        return $user->hasPermission($permission);
    }

    /**
     * Stok hanya boleh diubah oleh departemen pemiliknya (kecuali superadmin).
     * Lot tanpa departemen tetap boleh diproses agar data lama tidak terkunci.
     */
    private function assertDepartment(Request $request, MaterialStoring $stock): void
    {
        $user = $request->user();

        if ($user->isSuperAdmin() || $stock->department_id === null) {
            return;
        }

        abort_unless(
            (int) $stock->department_id === (int) $user->department_id,
            403,
            'Stok ini milik departemen lain; hanya departemen pemilik yang boleh mengubahnya.'
        );
    }
}
