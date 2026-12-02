<?php

namespace App\Http\Controllers;

use App\Models\BillOfMaterial;
use App\Models\BudgetItem;
use App\Models\DailyProgress;
use App\Models\Department;
use App\Models\DocumentControl;
use App\Models\Drawing;
use App\Models\EngineeringBoq;
use App\Models\FittingCatalog;
use App\Models\FittingStandard;
use App\Models\HseLog;
use App\Models\Inspection;
use App\Models\Joint;
use App\Models\LineService;
use App\Models\MaterialInspection;
use App\Models\MaterialIssuing;
use App\Models\MaterialReceiving;
use App\Models\MaterialStandard;
use App\Models\MaterialStoring;
use App\Models\MilestoneActivity;
use App\Models\PipeSchedule;
use App\Models\PipeStandard;
use App\Models\PipingClassTemplate;
use App\Models\Project;
use App\Models\ProjectMember;
use App\Models\ProjectMilestone;
use App\Models\Scope;
use App\Models\StockMove;
use App\Models\SystemParameter;
use App\Models\TestPackage;
use App\Models\WeldingMap;
use App\Services\MaterialFlowService;
use App\Services\MaterialRequirementService;
use Carbon\Carbon;
use Illuminate\Database\Eloquent\Builder;
use Illuminate\Database\QueryException;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;
use Illuminate\Support\Facades\Validator;
use Illuminate\Validation\Rule;
use Illuminate\Validation\ValidationException;

/**
 * One generic controller for nine resources. Writes are gated by permission
 * codes from the database (permission_role), not by role names, so the matrix
 * screen can change them without a deploy.
 *
 * Department scoping: every operational record carries a department_id. A
 * non-superadmin only sees rows from their own department, except where they
 * hold an explicit cross-department permission (QA/QC signing off construction
 * joints). superadmin sees everything.
 */
class CrudController extends Controller
{
    public function __construct(
        private readonly MaterialFlowService $materialFlow,
        private readonly MaterialRequirementService $materialRequirements
    ) {}

    private array $map = [
        'projects' => [Project::class, [
            'create' => 'project.create',
            'update' => 'project.update',
            'delete' => 'project.delete',
        ]],
        'drawings' => [Drawing::class, [
            'create' => 'drawing.write',
            'update' => 'drawing.write',
            'delete' => 'drawing.write',
        ]],
        'joints' => [Joint::class, [
            'create' => 'joint.write',
            'update' => 'joint.write',
            'delete' => 'joint.write',
        ]],
        'stock' => [StockMove::class, [
            'create' => 'stock.write',
            'update' => 'stock.write',
            'delete' => 'stock.write',
        ]],
        'inspections' => [Inspection::class, [
            'create' => 'inspection.write',
            'update' => 'inspection.write',
            'delete' => 'inspection.write',
        ]],
        'test-packages' => [TestPackage::class, [
            'create' => 'testpackage.write',
            'update' => 'testpackage.write',
            'delete' => 'testpackage.write',
        ]],
        'hse' => [HseLog::class, [
            'create' => 'hse.write',
            'update' => 'hse.write',
            'delete' => 'hse.write',
        ]],
        'scopes' => [Scope::class, [
            'create' => 'scope.write',
            'update' => 'scope.write',
            'delete' => 'scope.write',
        ]],
        'progress' => [DailyProgress::class, [
            'create' => 'progress.write',
            'update' => 'progress.write',
            'delete' => 'progress.write',
        ]],
        'daily-progress' => [DailyProgress::class, [
            'create' => 'progress.write',
            'update' => 'progress.write',
            'delete' => 'progress.write',
        ]],
        'line-services' => [LineService::class, [
            'create' => 'drawing.write',
            'update' => 'drawing.write',
            'delete' => 'drawing.write',
        ]],
        'material-standards' => [MaterialStandard::class, [
            'create' => 'drawing.write',
            'update' => 'drawing.write',
            'delete' => 'drawing.write',
        ]],
        'fitting-catalogs' => [FittingCatalog::class, [
            'create' => 'drawing.write',
            'update' => 'drawing.write',
            'delete' => 'drawing.write',
        ]],
        'fitting-standards' => [FittingStandard::class, [
            'create' => 'drawing.write',
            'update' => 'drawing.write',
            'delete' => 'drawing.write',
        ]],
        'pipe-standards' => [PipeStandard::class, [
            'create' => 'drawing.write',
            'update' => 'drawing.write',
            'delete' => 'drawing.write',
        ]],
        'system-parameters' => [SystemParameter::class, [
            'create' => 'project.create',
            'update' => 'project.update',
            'delete' => 'project.delete',
        ]],
        'piping-class-templates' => [PipingClassTemplate::class, [
            'create' => 'drawing.write',
            'update' => 'drawing.write',
            'delete' => 'drawing.write',
        ]],
        'pipe-schedules' => [PipeSchedule::class, [
            'create' => 'drawing.write',
            'update' => 'drawing.write',
            'delete' => 'drawing.write',
        ]],
        'welding-maps' => [WeldingMap::class, [
            'create' => 'drawing.write',
            'update' => 'drawing.write',
            'delete' => 'drawing.write',
        ]],
        'bill-of-materials' => [BillOfMaterial::class, [
            'create' => 'drawing.write',
            'update' => 'drawing.write',
            'delete' => 'drawing.write',
        ]],
        'engineering-boqs' => [EngineeringBoq::class, [
            'create' => 'drawing.write',
            'update' => 'drawing.write',
            'delete' => 'drawing.write',
        ]],
        'document-controls' => [DocumentControl::class, [
            'create' => 'drawing.write',
            'update' => 'drawing.write',
            'delete' => 'drawing.write',
        ]],
        'project-milestones' => [ProjectMilestone::class, [
            'create' => 'milestone.write',
            'update' => 'milestone.write',
            'delete' => 'milestone.write',
        ]],
        'project-members' => [ProjectMember::class, [
            'create' => 'scope.write',
            'update' => 'scope.write',
            'delete' => 'scope.write',
        ]],
        'budget-items' => [BudgetItem::class, [
            'create' => 'scope.write',
            'update' => 'scope.write',
            'delete' => 'scope.write',
        ]],
        'material-receivings' => [MaterialReceiving::class, [
            'create' => 'stock.write',
            'update' => 'stock.write',
            'delete' => 'stock.write',
        ]],
        'material-inspections' => [MaterialInspection::class, [
            'create' => 'material_inspection.write',
            'update' => 'material_inspection.write',
            'delete' => 'material_inspection.write',
        ]],
        'material-storings' => [MaterialStoring::class, [
            'create' => 'stock.write',
            'update' => 'stock.write',
            'delete' => 'stock.write',
        ]],
        'material-issuings' => [MaterialIssuing::class, [
            'create' => 'stock.write',
            'update' => 'stock.write',
            'delete' => 'stock.write',
        ]],
    ];

    /**
     * Resources that carry a department_id. projects is deliberately absent:
     * a project is job-wide, not owned by one department.
     */
    private array $departmentScoped = [
        'drawings', 'joints', 'stock', 'inspections', 'test-packages',
        'hse', 'scopes', 'progress', 'daily-progress',
        'line-services', 'material-standards', 'pipe-standards', 'welding-maps',
        'bill-of-materials', 'engineering-boqs', 'document-controls',
        'project-milestones', 'budget-items',
        'material-receivings', 'material-inspections', 'material-storings', 'material-issuings',
    ];

    /**
     * Master data shared across the company. Read access is never narrowed to
     * the user's department, but the row still keeps its owning department for
     * audit and for deciding who is allowed to write it.
     */
    private array $companyWide = [
        'material-standards',
        'pipe-standards',
        'line-services',
        'system-parameters',
    ];

    /**
     * Resource => permission that lifts the department filter for that resource.
     */
    private array $crossDepartment = [
        'joints' => 'joint.cross',
        // Material Control perlu membaca master Engineering (drawing, katalog
        // standar, BOM) untuk mencocokkan requirement dengan stok. Hak tulis
        // tetap dijaga permission drawing.write di checkWrite().
        'drawings' => ['stock.view', 'inspection.view', 'joint.view'],
        'welding-maps' => ['stock.view', 'inspection.view', 'joint.view'],
        'material-standards' => 'stock.view',
        'bill-of-materials' => 'stock.view',
        'material-receivings' => 'material_inspection.write',
        'material-inspections' => 'material_inspection.write',
    ];

    /**
     * Read permissions per resource. A resource without an entry is readable by
     * any authenticated user (the project list is navigation data). Resources
     * with an entry require at least one of the listed permissions, matching the
     * catalog in AccessCatalog.
     *
     * @var array<string, array<int, string>>
     */
    private array $readPermissions = [
        'drawings' => ['drawing.view', 'stock.view', 'inspection.view', 'inspection.write', 'joint.view', 'joint.write', 'testpackage.view'],
        'joints' => ['joint.view', 'joint.write', 'inspection.view', 'inspection.write', 'testpackage.view', 'testpackage.write', 'stock.view'],
        'inspections' => ['inspection.view', 'inspection.write'],
        'test-packages' => ['testpackage.view', 'testpackage.write', 'inspection.view', 'inspection.write'],
        'hse' => ['hse.view', 'hse.write'],
        'stock' => ['stock.view', 'stock.write', 'material_inspection.view', 'material_inspection.write'],
        'scopes' => ['scope.view', 'scope.write', 'progress.write', 'report.view'],
        'progress' => ['progress.write', 'scope.view', 'report.view'],
        'daily-progress' => ['progress.write', 'scope.view', 'report.view'],
        'bill-of-materials' => ['drawing.view', 'stock.view', 'inspection.view', 'inspection.write'],
        'engineering-boqs' => ['drawing.view', 'stock.view', 'scope.view'],
        'document-controls' => ['drawing.view', 'stock.view'],
        'line-services' => ['drawing.view', 'stock.view'],
        'material-standards' => ['drawing.view', 'stock.view', 'material_inspection.view', 'material_inspection.write', 'joint.view'],
        'fitting-standards' => ['drawing.view', 'stock.view'],
        'fitting-catalogs' => ['drawing.view', 'stock.view'],
        'pipe-standards' => ['drawing.view', 'stock.view'],
        'pipe-schedules' => ['drawing.view', 'stock.view'],
        'piping-class-templates' => ['drawing.view', 'stock.view'],
        'system-parameters' => ['project.view', 'drawing.view'],
        'welding-maps' => ['drawing.view', 'stock.view', 'joint.view', 'joint.write'],
        'project-milestones' => ['milestone.view', 'milestone.write'],
        'project-members' => ['project.view', 'scope.view'],
        'budget-items' => ['scope.view', 'scope.write'],
        'material-receivings' => ['stock.view', 'material_inspection.view', 'material_inspection.write'],
        'material-inspections' => ['material_inspection.view', 'material_inspection.write'],
        'material-storings' => ['stock.view', 'stock.write'],
        'material-issuings' => ['stock.view', 'stock.write'],
    ];

    /**
     * Owning department per resource, used when superadmin creates a row while
     * no department filter is active. Without this the row would be invisible
     * to every operational role.
     */
    private array $defaultOwner = [
        'drawings' => 'ENG',
        'joints' => 'CONS',
        'stock' => 'MAT',
        'inspections' => 'QAQC',
        'test-packages' => 'QAQC',
        'hse' => 'HSE',
        'scopes' => 'PMO',
        'progress' => 'PMO',
        'daily-progress' => 'PMO',
        'line-services' => 'ENG',
        'material-standards' => 'ENG',
        'pipe-standards' => 'ENG',
        'welding-maps' => 'ENG',
        'bill-of-materials' => 'ENG',
        'engineering-boqs' => 'ENG',
        'document-controls' => 'ENG',
        'project-milestones' => 'PMO',
        'budget-items' => 'PMO',
        'material-receivings' => 'MAT',
        'material-inspections' => 'MAT',
        'material-storings' => 'MAT',
        'material-issuings' => 'MAT',
    ];

    private function resolve(string $res): array
    {
        abort_unless(isset($this->map[$res]), 404, 'Resource tidak dikenal');

        return $this->map[$res];
    }

    private function checkWrite(Request $request, string $res, string $action): void
    {
        [$model, $permissions] = $this->resolve($res);
        $permission = $permissions[$action];
        $user = $request->user();

        // Test Package hanya boleh mengubah status joint menjadi TESTED; field
        // lain tetap ditolak di update(). Hak tulis joint penuh tidak diberikan.
        if ($res === 'joints' && $action === 'update'
            && ! $user->hasPermission($permission)
            && $user->hasPermission('testpackage.write')) {
            return;
        }

        abort_unless(
            $user->hasPermission($permission),
            403,
            'Akses ditolak: butuh izin '.$permission
        );
    }

    private function checkRead(Request $request, string $res): void
    {
        $permissions = $this->readPermissions[$res] ?? null;

        if ($permissions === null) {
            return;
        }

        $user = $request->user();
        $allowed = collect($permissions)->some(
            fn (string $permission): bool => $user?->hasPermission($permission)
        );

        abort_unless(
            $allowed,
            403,
            'Akses ditolak: butuh izin baca '.implode(' atau ', $permissions)
        );
    }

    /**
     * Superadmin may narrow the whole app to one department from the sidebar.
     * The value arrives as X-Department-Id and is ignored for every other role;
     * an unknown id simply returns no rows, it never widens access.
     */
    private function requestedDepartment(Request $request): ?int
    {
        $value = $request->header('X-Department-Id');

        return is_numeric($value) && (int) $value > 0 ? (int) $value : null;
    }

    private function scope(Request $request, Builder $query, string $res): Builder
    {
        $user = $request->user();

        // Material and pipe standards are company-wide reference data. Every
        // authenticated department reads the same rows so Engineering's master
        // data can be used by Material, Construction, QA/QC, etc.
        if (in_array($res, $this->companyWide, true)) {
            return $query;
        }

        if (! $user || $user->isSuperAdmin() || $user->role === 'project_manager') {
            if ($user && in_array($res, $this->departmentScoped, true)) {
                $filter = $this->requestedDepartment($request);
                if ($filter !== null) {
                    return $query->where(
                        $query->getModel()->getTable().'.department_id',
                        $filter
                    );
                }
            }

            return $query;
        }
        if ($res === 'project-members') {
            return $query->where('project_members.user_id', $user->id);
        }
        if (! in_array($res, $this->departmentScoped, true)) {
            return $query;
        }

        $cross = $this->crossDepartment[$res] ?? null;
        if ($cross) {
            $allowed = is_array($cross)
                ? collect($cross)->some(fn ($permission) => $user->hasPermission($permission))
                : $user->hasPermission($cross);
            if ($allowed) {
                return $query;
            }
        }

        // Untuk project-milestones, setiap akun operasional hanya mengelola milestonenya sendiri
        // (PM & Superadmin melihat seluruh akun lintas departemen di cabang kondisi atas).
        if ($res === 'project-milestones') {
            return $query->where($query->getModel()->getTable().'.user_id', $user->id);
        }

        // No department means no rows, never "all rows". A misconfigured user
        // must fail closed.
        if (! $user->department_id) {
            return $query->whereRaw('1 = 0');
        }

        return $query->where(
            $query->getModel()->getTable().'.department_id',
            $user->department_id
        );
    }

    public function index(Request $request, string $res)
    {
        $this->checkRead($request, $res);
        [$model] = $this->resolve($res);
        $q = $this->scope($request, $model::query(), $res);

        if ($res === 'fitting-standards') {
            // Master fitting dipisah ke tabel dedicated (fitting_standards);
            // select ringan hanya memuat kolom yang ditampilkan di UI.
            // Kolom panjang (source_reference, material_ss, secondary)
            // tetap di exclude agar payload tetap ringan (~1 MB untuk 2.303 baris).
            $q->select([
                'id', 'item_code', 'category', 'fitting_type', 'asme_standard',
                'connection', 'nps_main', 'nps_secondary', 'schedule_class',
                'material_cs', 'dimension_primary_mm', 'weight_cs_kg',
            ]);
        }

        if ($res === 'joints') {
            $q->with('inspections');
            if ($request->filled('search')) {
                $s = $request->search;
                $q->where(function ($query) use ($s) {
                    $query->where('drawing_no', 'like', "%{$s}%")
                        ->orWhere('line_no', 'like', "%{$s}%")
                        ->orWhere('spool_no', 'like', "%{$s}%")
                        ->orWhere('welder', 'like', "%{$s}%");
                });
            }
            if ($request->filled('status')) {
                $q->where('status', $request->status);
            }
            if ($request->filled('shop_field')) {
                $q->where('shop_field', $request->shop_field);
            }
        } elseif ($res === 'projects') {
            $q->withCount('drawings');
            if ($request->filled('search')) {
                $s = $request->search;
                $q->where(function ($query) use ($s) {
                    $query->where('name', 'like', "%{$s}%")
                        ->orWhere('job_no', 'like', "%{$s}%")
                        ->orWhere('client', 'like', "%{$s}%");
                });
            }
        } elseif ($res === 'drawings') {
            $q->with('project');
            if ($request->filled('project_id')) {
                $q->where('project_id', $request->project_id);
            }
            if ($request->filled('search')) {
                $s = $request->search;
                $q->where(function ($query) use ($s) {
                    $query->where('drawing_no', 'like', "%{$s}%")
                        ->orWhere('line_no', 'like', "%{$s}%")
                        ->orWhere('title', 'like', "%{$s}%")
                        ->orWhere('area', 'like', "%{$s}%");
                });
            }
        } elseif ($res === 'bill-of-materials') {
            $q->with(['materialStandard', 'drawing']);
            if ($request->filled('drawing_id')) {
                $q->where('drawing_id', $request->drawing_id);
            }
            if ($request->filled('project_id')) {
                $q->where('project_id', $request->project_id);
            }
            if ($request->filled('spool_no')) {
                $q->where('spool_no', $request->spool_no);
            }
            if ($request->filled('search')) {
                $s = $request->search;
                $q->where(function ($query) use ($s) {
                    $query->where('description', 'like', "%{$s}%")
                        ->orWhere('component_type', 'like', "%{$s}%")
                        ->orWhere('material_spec', 'like', "%{$s}%")
                        ->orWhere('spool_no', 'like', "%{$s}%")
                        ->orWhere('tag_number', 'like', "%{$s}%")
                        ->orWhereHas('materialStandard', fn ($standard) => $standard->where('code', 'like', "%{$s}%"));
                });
            }
        } elseif ($res === 'engineering-boqs') {
            $q->with('drawing');
            if ($request->filled('project_id')) {
                $q->where('project_id', $request->project_id);
            }
            if ($request->filled('drawing_id')) {
                $q->where('drawing_id', $request->drawing_id);
            }
        } elseif ($res === 'material-receivings') {
            $q->with(['storing', 'inspections', 'materialStandard', 'documents']);
            if ($request->filled('search')) {
                $s = $request->search;
                $q->where(function ($query) use ($s) {
                    $query->where('shipment_no', 'like', "%{$s}%")
                        ->orWhere('po_no', 'like', "%{$s}%")
                        ->orWhere('vendor', 'like', "%{$s}%")
                        ->orWhere('item_name', 'like', "%{$s}%")
                        ->orWhere('heat_no', 'like', "%{$s}%")
                        ->orWhere('line_no', 'like', "%{$s}%")
                        ->orWhereHas('materialStandard', fn ($standard) => $standard->where('code', 'like', "%{$s}%"));
                });
            }
        } elseif ($res === 'material-inspections') {
            $q->with('receiving.materialStandard');
            if ($request->filled('search')) {
                $s = $request->search;
                $q->where(function ($query) use ($s) {
                    $query->where('report_no', 'like', "%{$s}%")
                        ->orWhere('inspector_name', 'like', "%{$s}%")
                        ->orWhere('item_name', 'like', "%{$s}%")
                        ->orWhere('heat_no', 'like', "%{$s}%")
                        ->orWhere('ncr_no', 'like', "%{$s}%");
                });
            }
        } elseif ($res === 'material-storings') {
            $q->with(['receiving', 'materialStandard', 'documents'])->where('status', '!=', 'VOID');
            if ($request->filled('search')) {
                $s = $request->search;
                $q->where(function ($query) use ($s) {
                    $query->where('item_code', 'like', "%{$s}%")
                        ->orWhere('item_name', 'like', "%{$s}%")
                        ->orWhere('heat_no', 'like', "%{$s}%")
                        ->orWhere('line_no', 'like', "%{$s}%")
                        ->orWhere('specification', 'like', "%{$s}%")
                        ->orWhereHas('materialStandard', fn ($standard) => $standard->where('code', 'like', "%{$s}%"));
                });
            }
        } elseif ($res === 'material-issuings') {
            $q->with(['storing', 'materialStandard', 'drawing', 'bom', 'documents'])->where('status', '!=', 'CANCELLED');
            if ($request->filled('search')) {
                $s = $request->search;
                $q->where(function ($query) use ($s) {
                    $query->where('issue_no', 'like', "%{$s}%")
                        ->orWhere('requestor', 'like', "%{$s}%")
                        ->orWhere('item_name', 'like', "%{$s}%")
                        ->orWhere('heat_no', 'like', "%{$s}%")
                        ->orWhere('target_spool_no', 'like', "%{$s}%")
                        ->orWhere('drawing_no', 'like', "%{$s}%")
                        ->orWhereHas('materialStandard', fn ($standard) => $standard->where('code', 'like', "%{$s}%"));
                });
            }
        } elseif ($res === 'project-milestones') {
            $q->with(['user:id,name,email,role', 'project:id,job_no,name,client', 'activities']);
        } elseif ($res === 'project-members') {
            $q->with(['user:id,name,email,role', 'project:id,job_no,name,client', 'assignedBy:id,name']);
        } elseif ($request->filled('search')) {
            $s = $request->search;
            $col = $res === 'stock' ? 'description' : 'id';
            $q->where($col, 'like', "%{$s}%");
        }

        if ($request->filled('project_id') && Schema::hasColumn($q->getModel()->getTable(), 'project_id')) {
            $q->where($q->getModel()->getTable().'.project_id', $request->project_id);
        }

        // app.jsx memanggil api.get('/x') lalu memakai hasilnya sebagai array langsung.
        $items = $q->orderByDesc('id')->get();

        if ($res === 'joints') {
            $items->each(fn (Joint $joint) => $this->appendJointMeta($joint, $request->user()));
        }

        return response()->json($items);
    }

    public function show(Request $request, string $res, int $id)
    {
        $this->checkRead($request, $res);
        [$model] = $this->resolve($res);
        $with = match ($res) {
            'joints' => ['inspections'],
            'bill-of-materials' => ['materialStandard', 'drawing'],
            'material-receivings' => ['storing', 'inspections', 'materialStandard', 'documents.uploader:id,name'],
            'material-inspections' => ['receiving.materialStandard'],
            'material-storings' => ['movements.creator', 'receiving', 'materialStandard', 'documents.uploader:id,name'],
            'material-issuings' => ['storing', 'materialStandard', 'drawing', 'bom', 'documents.uploader:id,name'],
            'project-milestones' => ['user:id,name,email,role', 'project:id,job_no,name,client', 'activities'],
            'project-members' => ['user:id,name,email,role', 'project:id,job_no,name,client', 'assignedBy:id,name'],
            default => [],
        };

        $item = $this->scope($request, $model::with($with), $res)->findOrFail($id);

        if ($res === 'joints') {
            $this->appendJointMeta($item, $request->user());
        }

        return response()->json($item);
    }

    public function store(Request $request, string $res)
    {
        $this->checkWrite($request, $res, 'create');
        [$model] = $this->resolve($res);

        $data = $request->all();
        $this->validateResourceInput($request, $res, $data);

        if ($res === 'drawings') {
            $this->assertDrawingUnique((int) $data['project_id'], trim((string) $data['drawing_no']));
        }

        if ($res === 'test-packages') {
            $this->assertTestPackageUnique((int) $data['project_id'], trim((string) $data['pkg_no']));
        }

        if ($res === 'drawings' && $request->hasFile('file')) {
            $path = $request->file('file')->store('drawings', 'public');
            $data['scan_path'] = '/storage/'.$path;
        }
        if ($res === 'drawings' && isset($data['fitup_specs']) && is_string($data['fitup_specs'])) {
            $data['fitup_specs'] = json_decode($data['fitup_specs'], true);
        }
        if ($res === 'drawings' && isset($data['spool_data']) && is_string($data['spool_data'])) {
            $data['spool_data'] = json_decode($data['spool_data'], true);
        }

        if ($res === 'piping-class-templates') {
            $duplicate = PipingClassTemplate::query()
                ->where('piping_class', strtoupper(trim((string) ($data['piping_class'] ?? ''))))
                ->where('component_type', trim((string) ($data['component_type'] ?? '')))
                ->exists();

            if ($duplicate) {
                throw ValidationException::withMessages([
                    'component_type' => 'Komponen ini sudah ada pada piping class tersebut; ubah baris yang sudah ada.',
                ]);
            }
        }

        // Ownership is set by the server, never by the client.
        if ($this->isDepartmentScoped($res)) {
            if ($request->user()->isSuperAdmin()) {
                $filter = $this->requestedDepartment($request);
                if ($filter !== null) {
                    $data['department_id'] = $filter;
                } elseif (empty($data['department_id'])) {
                    // Tanpa filter, baris baru ikut pemilik modulnya supaya
                    // tidak menjadi data yatim yang tak terlihat role lain.
                    $owner = $this->defaultOwner[$res] ?? null;
                    $data['department_id'] = $owner
                        ? Department::where('code', $owner)->value('id')
                        : null;
                }
            } else {
                $data['department_id'] = $request->user()->department_id;
            }
        }

        if ($res === 'joints') {
            $data = $this->prepareJointPayload($data);
        }

        if (in_array($res, ['material-receivings', 'material-storings', 'material-issuings'], true)
            && empty($data['project_id'])) {
            throw ValidationException::withMessages([
                'project_id' => 'Project wajib dipilih untuk transaksi material.',
            ]);
        }

        if (in_array($res, ['material-receivings', 'material-storings', 'material-issuings'], true)) {
            $data['project_id'] = Project::query()->whereKey($data['project_id'])->exists()
                ? (int) $data['project_id']
                : throw ValidationException::withMessages([
                    'project_id' => 'Project tidak ditemukan.',
                ]);
        }

        if ($res === 'material-receivings') {
            $data['status'] = 'RECEIVED';
            $data['storage_site'] = $data['storage_site'] ?? 'WORKSHOP';
            unset($data['inspection_requested_at'], $data['stocked_at'], $data['accepted_qty']);
            $this->validateReceivingMasters($data, true);
        }

        $openingReason = null;

        if ($res === 'material-storings') {
            if (! empty($data['receiving_id'])) {
                throw ValidationException::withMessages([
                    'receiving_id' => 'Stok dari receiving dibuat otomatis lewat inspeksi QC.',
                ]);
            }

            // Stok manual (opening balance) melewati receiving + QC, jadi
            // hanya boleh dibuat oleh pemegang izin khusus dan wajib beralasan.
            if (! $request->user()->hasPermission('stock.opening')) {
                abort(403, 'Pembuatan stok manual hanya untuk pengguna dengan izin Input Stok Awal. Gunakan receiving + inspeksi QC.');
            }

            $openingReason = trim((string) ($data['opening_reason'] ?? ''));
            if ($openingReason === '') {
                throw ValidationException::withMessages([
                    'opening_reason' => 'Alasan stok awal wajib diisi untuk pembuatan stok manual.',
                ]);
            }
            unset($data['opening_reason']);

            $data['storage_site'] = $data['storage_site'] ?? 'WORKSHOP';

            Validator::make($data, [
                'stock_in' => ['nullable', 'integer', 'min:0'],
                'stock_out' => ['nullable', 'integer', 'min:0'],
                'min_stock_alert' => ['nullable', 'integer', 'min:0'],
                'unit' => ['nullable', 'string', Rule::exists('system_parameters', 'code')
                    ->where('category', 'material_unit')->where('is_active', true)],
            ] + $this->storageLocationRules($data['storage_site'], 'location_detail', true), [
                'min' => ':attribute tidak boleh negatif.',
                'integer' => ':attribute harus bilangan bulat.',
                'unit.exists' => 'Satuan tidak terdaftar di master.',
            ] + $this->storageLocationMessages('location_detail'))->validate();

            $stockIn = (float) ($data['stock_in'] ?? 0);
            $stockOut = (float) ($data['stock_out'] ?? 0);

            if ($stockOut > $stockIn) {
                throw ValidationException::withMessages([
                    'stock_out' => 'Stock out tidak boleh melebihi stock in.',
                ]);
            }

            $data['balance'] = $stockIn - $stockOut;
            $data['status'] = $data['balance'] > 0 ? 'AVAILABLE' : 'DEPLETED';
            $data['last_movement_at'] = now();
        }

        if ($res === 'material-inspections') {
            if (empty($data['material_receiving_id'])) {
                throw ValidationException::withMessages([
                    'material_receiving_id' => 'Inspeksi material harus ditautkan ke batch penerimaan.',
                ]);
            }

            $receiving = $this->scope($request, MaterialReceiving::query(), 'material-receivings')
                ->find($data['material_receiving_id']);

            if (! $receiving) {
                throw ValidationException::withMessages([
                    'material_receiving_id' => 'Receiving tidak ditemukan.',
                ]);
            }

            if ($receiving->status !== 'REQUESTED') {
                throw ValidationException::withMessages([
                    'material_receiving_id' => 'Receiving belum diminta inspeksi oleh Material Control.',
                ]);
            }

            $data['department_id'] = $receiving->department_id;
            if (! empty($data['project_id']) && (int) $data['project_id'] !== (int) $receiving->project_id) {
                throw ValidationException::withMessages([
                    'project_id' => 'Inspeksi harus berada pada project receiving yang sama.',
                ]);
            }
            $data['project_id'] = $receiving->project_id;
        }

        // QA-QC: inspeksi hanya boleh setelah joint mencapai tahap fabrikasi
        // yang disyaratkan. Status joint juga diperbarui server-side.
        if ($res === 'inspections') {
            $joint = Joint::query()->find($data['joint_id'] ?? null);
            if (! $joint) {
                throw ValidationException::withMessages([
                    'joint_id' => 'Joint wajib dipilih untuk laporan inspeksi.',
                ]);
            }

            $kind = strtoupper((string) ($data['kind'] ?? 'VISUAL'));
            $result = strtoupper((string) ($data['result'] ?? ''));
            $data['kind'] = $kind;
            $data['result'] = $result;

            $isBolted = strtoupper((string) $joint->joint_type) === 'BOLTED';
            $currentStatus = strtoupper((string) ($joint->status ?: 'PLANNED'));
            $allowedFrom = $kind === 'VISUAL'
                ? ($isBolted ? ['FITUP_OK', 'REPAIR'] : ['WELDED', 'REPAIR'])
                : ['WELDED', 'VISUAL_OK', 'REPAIR'];

            if (! in_array($currentStatus, $allowedFrom, true)) {
                $minimum = $isBolted && $kind === 'VISUAL' ? 'FITUP_OK' : 'WELDED';

                throw ValidationException::withMessages([
                    'joint_id' => "Joint berstatus {$currentStatus}. Inspeksi {$kind} baru boleh dilakukan setelah status minimal {$minimum}.",
                ]);
            }

            // Server adalah penerbit nomor laporan; nilai dari klien diabaikan.
            unset($data['report_no']);

            $inspection = DB::transaction(function () use ($model, $data, $joint, $kind) {
                $drawing = Drawing::query()
                    ->where('project_id', $joint->project_id)
                    ->where('drawing_no', $joint->drawing_no)
                    ->first()
                    ?? Drawing::query()->where('drawing_no', $joint->drawing_no)->first();

                $project = $drawing?->project;
                $projectCode = strtoupper((string) preg_replace('/[^A-Za-z0-9-]/', '', (string) ($project?->job_no ?: $project?->code ?: 'PROJECT'))) ?: 'PROJECT';
                $drawingCode = strtoupper((string) preg_replace('/[^A-Za-z0-9]/i', '', $drawing?->drawing_no ?: $joint->drawing_no ?: 'ISO'));
                $kindCode = in_array($kind, ['RT', 'PT', 'UT', 'PMI'], true) ? $kind : 'VT';
                $seq = str_pad((string) ($joint->seq ?: 1), 2, '0', STR_PAD_LEFT);

                $count = Inspection::query()
                    ->where('joint_id', $joint->id)
                    ->where('kind', $kind)
                    ->lockForUpdate()
                    ->count() + 1;

                do {
                    $reportNo = sprintf('QC-%s-%s-J%s-%s-%02d', $projectCode, $drawingCode, $seq, $kindCode, $count);
                    $count++;
                } while (Inspection::query()->where('report_no', $reportNo)->exists());

                $data['report_no'] = $reportNo;

                $inspection = $model::create($data);
                $jointId = $inspection->joint_id;

                $inspections = Inspection::where('joint_id', $jointId)->get();
                $newStatus = null;
                if ($inspection->result === 'FAIL') {
                    $newStatus = 'REPAIR';
                } elseif ($inspection->result === 'PASS' && $inspection->kind === 'VISUAL') {
                    $newStatus = 'VISUAL_OK';
                } elseif ($inspection->result === 'PASS' && in_array($inspection->kind, ['RT', 'PT', 'UT'], true)) {
                    $hasVisualPass = $inspections->contains(fn ($item) => $item->kind === 'VISUAL' && $item->result === 'PASS');
                    if ($hasVisualPass) {
                        $newStatus = 'NDT_OK';
                    }
                }

                if ($newStatus !== null) {
                    Joint::whereKey($jointId)->update(['status' => $newStatus]);
                }

                return $inspection->fresh();
            });

            return response()->json($inspection, 201);
        }

        if ($res === 'material-issuings') {
            $obj = $this->materialFlow->createIssuing($data, $request->user());

            return response()->json($obj, 201);
        }

        if ($res === 'material-storings') {
            $obj = DB::transaction(function () use ($model, $data, $request, $openingReason) {
                $stock = $model::create($data);
                $this->materialFlow->recordOpeningStock($stock, $request->user(), $openingReason);

                return $stock->refresh();
            });

            return response()->json($obj, 201);
        }

        if ($res === 'drawings') {
            if (isset($data['fitup_specs']) && is_string($data['fitup_specs'])) {
                $data['fitup_specs'] = json_decode($data['fitup_specs'], true);
            }
            if (isset($data['spool_data']) && is_string($data['spool_data'])) {
                $data['spool_data'] = json_decode($data['spool_data'], true);
            }
        }

        if ($res === 'material-inspections') {
            $obj = DB::transaction(function () use ($model, $data, $request) {
                $inspection = $model::create($data);
                $this->materialFlow->applyInspection($inspection, $request->user());

                return $inspection->fresh()->load('receiving');
            });

            return response()->json($obj, 201);
        }

        if ($res === 'bill-of-materials') {
            $data = PipeSchedule::enrichBom($data);
            $data = FittingStandard::enrichBom($data);
        }

        if ($res === 'project-milestones') {
            $activities = is_array($data['activities'] ?? null) ? $data['activities'] : [];
            unset($data['activities']);

            $user = $request->user();
            $isManager = $user->isSuperAdmin() || $user->role === 'project_manager';
            if (! $isManager || empty($data['user_id'])) {
                $data['user_id'] = $user->id;
            }
            if (empty($data['pic_lead'])) {
                $data['pic_lead'] = $user->name;
            }
            if (empty($data['project_role'])) {
                $data['project_role'] = $user->role_name ?? $user->role;
            }

            $obj = DB::transaction(function () use ($model, $data, $activities) {
                $milestone = $model::create($data);
                $this->syncMilestoneActivities($milestone, $activities);

                return $milestone->fresh()->load(['user:id,name,email,role', 'project:id,job_no,name,client', 'activities']);
            });

            return response()->json($obj, 201);
        }

        if ($res === 'project-members') {
            $validated = $request->validate([
                'project_id' => ['required', 'integer', 'exists:projects,id'],
                'user_id' => ['required', 'integer', 'exists:users,id'],
                'project_role' => ['required', 'string', 'max:64'],
                'responsibilities' => ['nullable', 'string'],
                'estimated_days' => ['nullable', 'integer', 'min:1', 'max:365'],
                'status' => ['nullable', 'string', 'max:32'],
            ]);
            $member = ProjectMember::updateOrCreate(
                [
                    'project_id' => $validated['project_id'],
                    'user_id' => $validated['user_id'],
                ],
                [
                    'project_role' => $validated['project_role'],
                    'responsibilities' => $validated['responsibilities'] ?? null,
                    'estimated_days' => $validated['estimated_days'] ?? null,
                    'status' => $validated['status'] ?? 'ACTIVE',
                    'assigned_by' => $request->user()->id,
                ]
            );

            return response()->json(
                $member->fresh()->load(['user:id,name,email,role', 'project:id,job_no,name,client', 'assignedBy:id,name']),
                201
            );
        }

        try {
            $obj = $model::create($data);
        } catch (QueryException $exception) {
            $this->throwDuplicateException($exception);
        }

        if ($res === 'joints') {
            $obj->load('inspections');
            $this->appendJointMeta($obj, $request->user());
        } elseif ($res === 'welding-maps') {
            $this->syncWeldingMapToJoint($obj);
        } elseif ($res === 'drawings') {
            $this->syncFitupSpecsToBom($obj);
        }

        return response()->json($obj, 201);
    }

    public function update(Request $request, string $res, int $id)
    {
        $this->checkWrite($request, $res, 'update');
        [$model] = $this->resolve($res);

        $obj = $this->scope($request, $model::query(), $res)->findOrFail($id);

        $data = $request->all();

        if ($res === 'joints') {
            $user = $request->user();

            if (! $user->hasPermission('joint.write') && $user->hasPermission('testpackage.write')) {
                $data = array_intersect_key($data, ['status' => true]);

                if (strtoupper((string) ($data['status'] ?? '')) !== 'TESTED') {
                    abort(403, 'Role Test Package hanya boleh menandai status TESTED.');
                }
            }
        }

        $this->validateResourceInput($request, $res, $data, $id);

        if ($res === 'drawings') {
            $projectId = (int) ($data['project_id'] ?? $obj->project_id);
            $drawingNo = trim((string) ($data['drawing_no'] ?? $obj->drawing_no));

            if ($projectId && $drawingNo !== '') {
                $this->assertDrawingUnique($projectId, $drawingNo, $id);
            }
        }

        if ($res === 'test-packages') {
            $projectId = (int) ($data['project_id'] ?? $obj->project_id);
            $pkgNo = trim((string) ($data['pkg_no'] ?? $obj->pkg_no));

            if ($projectId && $pkgNo !== '') {
                $this->assertTestPackageUnique($projectId, $pkgNo, $id);
            }
        }

        if (in_array($res, ['material-receivings', 'material-storings', 'material-issuings'], true)
            && array_key_exists('project_id', $data)
            && empty($data['project_id'])) {
            throw ValidationException::withMessages([
                'project_id' => 'Project wajib dipilih untuk transaksi material.',
            ]);
        }

        if (in_array($res, ['material-receivings', 'material-storings', 'material-issuings'], true)
            && array_key_exists('project_id', $data)
            && ! Project::query()->whereKey($data['project_id'])->exists()) {
            throw ValidationException::withMessages([
                'project_id' => 'Project tidak ditemukan.',
            ]);
        }
        if ($res === 'joints') {
            $joint = DB::transaction(function () use ($obj, $data, $request) {
                $payload = $this->prepareJointPayload($data, $obj);

                if (array_key_exists('status', $payload)) {
                    $this->validateJointStatusTransition($obj, (string) $payload['status'], $request->user());
                }

                $payload = $this->assignRepairNumber($obj, $payload);

                try {
                    $obj->update($payload);
                } catch (QueryException $exception) {
                    $this->throwDuplicateException($exception);
                }

                return $obj->fresh()->load('inspections');
            });

            $this->appendJointMeta($joint, $request->user());

            return response()->json($joint);
        }
        if ($res === 'drawings' && $request->hasFile('file')) {
            $path = $request->file('file')->store('drawings', 'public');
            $data['scan_path'] = '/storage/'.$path;
        }
        if ($res === 'drawings' && isset($data['fitup_specs']) && is_string($data['fitup_specs'])) {
            $data['fitup_specs'] = json_decode($data['fitup_specs'], true);
        }
        if ($res === 'drawings' && isset($data['spool_data']) && is_string($data['spool_data'])) {
            $data['spool_data'] = json_decode($data['spool_data'], true);
        }
        if (! $request->user()->isSuperAdmin()) {
            unset($data['department_id']);
        }

        if ($res === 'bill-of-materials' && $obj->issuings()->exists()) {
            // BOM yang sudah dipakai issuing tidak boleh berubah identitas/qty:
            // rekonsiliasi kebutuhan vs pengeluaran memakai bom_id ini.
            foreach ([
                'project_id', 'drawing_id', 'material_standard_id', 'spool_no',
                'item_no', 'component_type', 'size', 'material_spec', 'unit',
            ] as $field) {
                if (array_key_exists($field, $data) && (string) $data[$field] !== (string) $obj->{$field}) {
                    throw ValidationException::withMessages([
                        $field => 'BOM sudah dipakai pada pengeluaran material; identitas material tidak bisa diubah.',
                    ]);
                }
            }

            if (array_key_exists('qty', $data) && abs((float) $data['qty'] - (float) $obj->qty) > 0.0001) {
                throw ValidationException::withMessages([
                    'qty' => 'BOM sudah dipakai pada pengeluaran material; qty tidak bisa diubah.',
                ]);
            }
        }

        if ($res === 'material-receivings') {
            unset($data['status'], $data['inspection_requested_at'], $data['stocked_at'], $data['accepted_qty']);
            $this->validateReceivingMasters(
                $data + ['storage_site' => $obj->storage_site, 'project_id' => $obj->project_id],
                false
            );

            if ($obj->storing()->where('status', '!=', 'VOID')->exists()) {
                foreach ([
                    'qty', 'unit', 'item_name', 'description', 'specification', 'size',
                    'schedule_rating', 'heat_no', 'category', 'material_standard_id', 'line_no',
                    'storage_type', 'storage_site', 'storage_location', 'project_id',
                ] as $field) {
                    $changed = $field === 'qty'
                        ? array_key_exists($field, $data) && abs((float) $data[$field] - (float) $obj->qty) > 0.0001
                        : array_key_exists($field, $data) && (string) $data[$field] !== (string) $obj->{$field};

                    if ($changed) {
                        throw ValidationException::withMessages([
                            $field => 'Data material sudah masuk stok; perubahan ini harus lewat koreksi stok.',
                        ]);
                    }
                }
            }
        }

        if ($res === 'material-storings') {
            if (array_key_exists('receiving_id', $data) && $data['receiving_id']) {
                $receiving = MaterialReceiving::query()->find($data['receiving_id']);
                if (! $receiving || (int) $receiving->project_id !== (int) $obj->project_id) {
                    throw ValidationException::withMessages([
                        'receiving_id' => 'Receiving harus berasal dari project yang sama dengan stok.',
                    ]);
                }
            }

            foreach (['stock_in', 'stock_out'] as $field) {
                if (array_key_exists($field, $data) && abs((float) $data[$field] - (float) $obj->{$field}) > 0.0001) {
                    throw ValidationException::withMessages([
                        $field => 'Qty stok tidak bisa diubah manual; gunakan issuing, transfer, atau koreksi stok.',
                    ]);
                }
            }

            if ($obj->receiving_id || (float) $obj->stock_out > 0) {
                foreach ([
                    'item_name', 'specification', 'size', 'schedule_rating',
                    'line_no', 'heat_no', 'category', 'material_standard_id', 'unit', 'project_id',
                ] as $field) {
                    if (array_key_exists($field, $data) && (string) $data[$field] !== (string) $obj->{$field}) {
                        throw ValidationException::withMessages([
                            $field => 'Data lot stok sudah terikat receiving/issuing; perubahan ini harus lewat koreksi stok.',
                        ]);
                    }
                }
            }

            unset(
                $data['stock_in'], $data['stock_out'], $data['balance'], $data['status'],
                $data['receiving_id'], $data['item_code']
            );

            $newSite = $data['storage_site'] ?? ($obj->storage_site ?: 'WORKSHOP');
            $newType = $data['storage_type'] ?? $obj->storage_type;
            $newLocation = $data['location_detail'] ?? $obj->location_detail;
            unset($data['storage_site'], $data['storage_type'], $data['location_detail']);

            Validator::make(
                $data + ['storage_site' => $newSite, 'location_detail' => $newLocation],
                ['min_stock_alert' => ['sometimes', 'integer', 'min:0']]
                    + ($newSite !== ($obj->storage_site ?: 'WORKSHOP') || $newLocation !== $obj->location_detail
                        ? $this->storageLocationRules($newSite, 'location_detail', true)
                        : []),
                $this->storageLocationMessages('location_detail') + ['min_stock_alert.integer' => 'Safety stock harus bilangan bulat.']
            )->validate();

            $obj->update($data);

            if ($newSite !== ($obj->storage_site ?: 'WORKSHOP') || $newType !== $obj->storage_type || $newLocation !== $obj->location_detail) {
                $obj = $this->materialFlow->transferStock($obj, $newSite, $newType, $newLocation, $request->user());
            }

            return response()->json($obj->fresh());
        }

        if ($res === 'material-inspections') {
            if (array_key_exists('material_receiving_id', $data)
                && (int) $data['material_receiving_id'] !== (int) $obj->material_receiving_id) {
                throw ValidationException::withMessages([
                    'material_receiving_id' => 'Receiving tidak bisa diubah; buat laporan inspeksi baru.',
                ]);
            }

            $obj = DB::transaction(function () use ($obj, $data, $request) {
                $obj->update($data);
                $this->materialFlow->applyInspection($obj->fresh(), $request->user());

                return $obj->fresh()->load('receiving');
            });

            return response()->json($obj);
        }

        if ($res === 'material-issuings') {
            $obj = $this->materialFlow->updateIssuing($obj, $data, $request->user());

            return response()->json($obj);
        }

        if ($res === 'bill-of-materials') {
            $data = PipeSchedule::enrichBom($data);
            $data = FittingStandard::enrichBom($data);
        }

        if ($res === 'project-milestones') {
            $user = $request->user();
            $isManager = $user->isSuperAdmin() || $user->role === 'project_manager';
            if (! $isManager && (int) $obj->user_id !== (int) $user->id) {
                abort(403, 'Akses ditolak: hanya pemilik milestone atau Project Manager yang dapat mengubah.');
            }
            if (! $isManager) {
                unset($data['user_id']);
            }

            $hasActivities = array_key_exists('activities', $data) && is_array($data['activities']);
            $activities = $hasActivities ? $data['activities'] : [];
            unset($data['activities']);

            $obj = DB::transaction(function () use ($obj, $data, $hasActivities, $activities) {
                $obj->update($data);
                if ($hasActivities) {
                    $this->syncMilestoneActivities($obj, $activities);
                }

                return $obj->fresh()->load(['user:id,name,email,role', 'project:id,job_no,name,client', 'activities']);
            });

            return response()->json($obj);
        }

        if ($res === 'project-members') {
            $validated = $request->validate([
                'project_role' => ['sometimes', 'string', 'max:64'],
                'responsibilities' => ['nullable', 'string'],
                'estimated_days' => ['nullable', 'integer', 'min:1', 'max:365'],
                'status' => ['sometimes', 'string', 'max:32'],
            ]);
            $obj->update($validated);

            return response()->json(
                $obj->fresh()->load(['user:id,name,email,role', 'project:id,job_no,name,client', 'assignedBy:id,name'])
            );
        }

        try {
            $obj->update($data);
        } catch (QueryException $exception) {
            $this->throwDuplicateException($exception);
        }

        if ($res === 'welding-maps') {
            $this->syncWeldingMapToJoint($obj->fresh());
        } elseif ($res === 'drawings' && isset($data['fitup_specs'])) {
            $this->syncFitupSpecsToBom($obj->fresh());
        }

        return response()->json($obj);
    }

    private function syncFitupSpecsToBom(Drawing $drawing): void
    {
        $specs = $drawing->fitup_specs;
        if (is_string($specs)) {
            $specs = json_decode($specs, true);
        }
        if (! is_array($specs) || empty($specs)) {
            return;
        }

        $standards = MaterialStandard::all();
        $pipeStandards = PipeStandard::all();
        $itemNo = (int) BillOfMaterial::where('drawing_id', $drawing->id)
            ->pluck('item_no')
            ->map(fn ($value): int => (int) $value)
            ->max();

        foreach ($specs as $index => $spec) {
            $size = trim((string) ($spec['size'] ?? ''));
            $schedule = trim((string) ($spec['schedule'] ?? ''));
            $materialSpec = trim((string) ($spec['material_spec'] ?? ''));
            $compType = ! empty($spec['component_type']) ? trim((string) $spec['component_type']) : 'Pipe';

            if ($size === '' && $schedule === '') {
                continue;
            }

            // Normalisasi pencocokan: format size seperti 4" atau 4
            $normSize = rtrim($size, '"');

            // Cek apakah item serupa sudah ada di BOM drawing ini (berdasarkan tipe, size, dan schedule)
            $existing = BillOfMaterial::where('drawing_id', $drawing->id)
                ->where('component_type', $compType)
                ->where(function ($q) use ($size, $normSize) {
                    $q->where('size', $size)
                        ->orWhere('size', $normSize)
                        ->orWhere('size', $normSize.'"');
                })
                ->where('rating_sch', $schedule)
                ->first();

            if ($existing) {
                // Perbarui jika ada perubahan spesifikasi material
                if ($materialSpec && empty($existing->material_spec)) {
                    $existing->update(['material_spec' => $materialSpec]);
                }

                continue;
            }

            $itemNo++;
            $qty = ! empty($spec['qty']) ? (float) $spec['qty'] : (stripos($compType, 'pipe') !== false ? 6.0 : 1.0);
            $unit = ! empty($spec['unit']) ? $spec['unit'] : (stripos($compType, 'pipe') !== false ? 'meter' : 'buah');

            // Cari estimasi harga satuan
            $unitPrice = match (true) {
                stripos($compType, 'pipe') !== false => 320000,
                stripos($compType, 'elbow') !== false => 185000,
                stripos($compType, 'flange') !== false => 295000,
                stripos($compType, 'valve') !== false => 1850000,
                stripos($compType, 'gasket') !== false => 75000,
                stripos($compType, 'bolt') !== false => 45000,
                default => 150000,
            };

            // Cocokkan ke MaterialStandard
            $matchedStd = $standards->first(function (MaterialStandard $std) use ($materialSpec, $compType) {
                if ($materialSpec && stripos($std->specification, $materialSpec) !== false) {
                    return true;
                }

                return strcasecmp($std->category, $compType) === 0;
            });

            $desc = ! empty($spec['description'])
                ? $spec['description']
                : "{$compType} {$size} {$schedule} {$materialSpec}";

            $bomData = [
                'project_id' => $drawing->project_id,
                'drawing_id' => $drawing->id,
                'material_standard_id' => $matchedStd?->id,
                'spool_no' => $spec['spool_no'] ?? 'SP-01',
                'item_no' => (string) $itemNo,
                'component_type' => $compType,
                'description' => trim($desc),
                'size' => $size,
                'rating_sch' => $schedule,
                'material_spec' => $materialSpec ?: ($matchedStd?->specification ?? 'ASTM A106 Gr. B'),
                'qty' => $qty,
                'unit' => $unit,
                'unit_price' => $unitPrice,
                'total_price' => round($qty * $unitPrice, 2),
                'tag_number' => $spec['tag_number'] ?? null,
                'department_id' => $drawing->department_id,
                'source' => 'FITUP_AUTO',
            ];

            $bomData = PipeSchedule::enrichBom($bomData);
            $bomData = FittingStandard::enrichBom($bomData);

            BillOfMaterial::create($bomData);
        }
    }

    public function destroy(Request $request, string $res, int $id)
    {
        $this->checkWrite($request, $res, 'delete');
        [$model] = $this->resolve($res);

        $obj = $this->scope($request, $model::query(), $res)->findOrFail($id);

        if ($res === 'welding-maps') {
            $jointSeq = null;
            if (preg_match('/(\d+)/', (string) $obj->joint_no, $m)) {
                $jointSeq = (int) $m[1];
            }
            Joint::where('drawing_no', $obj->iso_drawing_no)
                ->where('spool_no', $obj->spool_no)
                ->where('seq', $jointSeq)
                ->delete();
        }

        if ($res === 'material-issuings') {
            $this->materialFlow->cancelIssuing($obj, $request->user());

            return response()->json(['message' => 'OK']);
        }

        if ($res === 'bill-of-materials' && $obj->issuings()->exists()) {
            throw ValidationException::withMessages([
                'bom' => 'BOM sudah dipakai pada pengeluaran material; tidak bisa dihapus.',
            ]);
        }

        if ($res === 'material-inspections') {
            $stock = $obj->receiving?->storing;

            if ($stock && $stock->status !== 'VOID') {
                throw ValidationException::withMessages([
                    'inspection' => 'Laporan inspeksi sudah membuat stok; batalkan stok terlebih dahulu.',
                ]);
            }
        }

        if ($res === 'material-receivings') {
            if ($obj->storing()->exists() || $obj->inspections()->exists()) {
                throw ValidationException::withMessages([
                    'receiving' => 'Receiving sudah punya inspeksi/stok; tidak bisa dihapus.',
                ]);
            }
        }

        if ($res === 'material-storings') {
            if ($obj->receiving_id || $obj->issuings()->exists()) {
                throw ValidationException::withMessages([
                    'stock' => 'Stok sudah punya riwayat transaksi; tidak bisa dihapus.',
                ]);
            }

            $obj->movements()->delete();
        }

        $obj->delete();

        return response()->json(['message' => 'OK']);
    }

    /**
     * Lengkapi payload joint dari sisi server: project mengikuti drawing,
     * shop/field mengikuti jenis pekerjaan erection, dan seq harus unik.
     *
     * @param  array<string, mixed>  $data
     * @return array<string, mixed>
     */
    private function prepareJointPayload(array $data, ?Joint $joint = null): array
    {
        $erectionTypes = ['SHOP_WELD', 'FILL_WELD', 'ASSEMBLY', 'BOLTED'];

        $erectionType = null;
        if (array_key_exists('erection_type', $data) && $data['erection_type'] !== '') {
            $erectionType = strtoupper((string) $data['erection_type']);
        } elseif ($joint !== null && $joint->erection_type) {
            $erectionType = strtoupper((string) $joint->erection_type);
        }

        if ($erectionType !== null) {
            if (! in_array($erectionType, $erectionTypes, true)) {
                throw ValidationException::withMessages([
                    'erection_type' => 'Jenis pekerjaan erection tidak dikenal.',
                ]);
            }

            $data['erection_type'] = $erectionType;
            $data['shop_field'] = $erectionType === 'SHOP_WELD' ? 'Shop' : 'Field';

            if ($erectionType === 'BOLTED') {
                // Sambungan baut tidak memakai parameter pengelasan.
                $data['joint_type'] = 'BOLTED';
                foreach (['wps', 'welder', 'fit_date', 'weld_date'] as $weldingField) {
                    $data[$weldingField] = null;
                }
            }
        }

        $drawingNo = trim((string) ($data['drawing_no'] ?? $joint?->drawing_no ?? ''));
        if ($drawingNo === '') {
            throw ValidationException::withMessages([
                'drawing_no' => 'Drawing isometric wajib dipilih untuk joint.',
            ]);
        }
        $drawingProvided = $joint === null || array_key_exists('drawing_no', $data);
        $projectProvided = array_key_exists('project_id', $data)
            && $data['project_id'] !== ''
            && $data['project_id'] !== null;

        if ($projectProvided && ! Project::query()->whereKey((int) $data['project_id'])->exists()) {
            throw ValidationException::withMessages([
                'project_id' => 'Project tidak ditemukan.',
            ]);
        }

        $data['drawing_no'] = $drawingNo;

        // Drawing adalah sumber kebenaran project. Lookup selalu dibatasi
        // project yang dipilih agar drawing bernomor sama di project lain tidak
        // menimpa project joint secara diam-diam.
        if ($joint === null || $drawingProvided || $projectProvided) {
            $drawingQuery = Drawing::query()->where('drawing_no', $drawingNo);

            if ($projectProvided) {
                $drawingQuery->where('project_id', (int) $data['project_id']);
            } elseif ($joint?->project_id) {
                $drawingQuery->where('project_id', $joint->project_id);
            }

            $drawings = $drawingQuery->get();

            if ($drawings->isEmpty()) {
                $existsElsewhere = Drawing::query()->where('drawing_no', $drawingNo)->exists();

                throw ValidationException::withMessages([
                    'drawing_no' => $existsElsewhere
                        ? "Drawing {$drawingNo} terdaftar pada project lain, bukan project yang dipilih."
                        : "Drawing {$drawingNo} tidak ditemukan. Daftarkan drawing terlebih dahulu.",
                ]);
            }

            if ($drawings->count() > 1) {
                throw ValidationException::withMessages([
                    'project_id' => "Drawing {$drawingNo} terdaftar di beberapa project; pilih project terlebih dahulu.",
                ]);
            }

            $data['project_id'] = (int) $drawings->first()->project_id;
        } else {
            unset($data['project_id']);
        }

        // repair_cycle ditentukan server saat nomor repair dibuat.
        unset($data['repair_cycle']);

        // Seq unik per drawing + spool. Hanya diperiksa saat seq ikut dikirim.
        if ($joint === null || array_key_exists('seq', $data)) {
            $seq = $data['seq'] ?? null;
            if ($seq !== null && $seq !== '') {
                $spool = $data['spool_no'] ?? $joint?->spool_no;
                $projectIdForSeq = $data['project_id'] ?? $joint?->project_id;
                $duplicate = Joint::query()
                    ->where('drawing_no', $drawingNo)
                    ->when($projectIdForSeq, fn (Builder $query) => $query->where('project_id', $projectIdForSeq))
                    ->where('seq', (int) $seq)
                    ->when(
                        $spool !== null && $spool !== '',
                        fn (Builder $query) => $query->where('spool_no', $spool),
                        fn (Builder $query) => $query->whereNull('spool_no')
                    )
                    ->when($joint?->id, fn (Builder $query) => $query->whereKeyNot($joint->id))
                    ->exists();

                if ($duplicate) {
                    throw ValidationException::withMessages([
                        'seq' => "Joint seq {$seq} sudah terdaftar pada drawing {$drawingNo}.",
                    ]);
                }

                $data['seq'] = (int) $seq;
            }
        }

        return $data;
    }

    /**
     * Nomor repair otomatis, reset per isometrik (drawing_no) sesuai praktik
     * weld map: R-001, R-002, ... dan maksimal dua kali repair per joint.
     *
     * @param  array<string, mixed>  $data
     * @return array<string, mixed>
     */
    private function assignRepairNumber(Joint $joint, array $data): array
    {
        $incomingStatus = strtoupper((string) ($data['status'] ?? ''));
        $defect = trim((string) ($data['repair_defect'] ?? ''));
        $existingNo = trim((string) ($joint->repair_no ?? ''));

        $needsRepair = $defect !== '' || $incomingStatus === 'REPAIR';
        if (! $needsRepair) {
            return $data;
        }

        $startsNewCycle = $existingNo === ''
            || (strtoupper((string) $joint->repair_status) === 'CLOSED' && $incomingStatus === 'REPAIR');

        if (! $startsNewCycle) {
            return $data;
        }

        $cycle = $existingNo === '' ? 1 : ((int) $joint->repair_cycle + 1);
        if ($cycle > 2) {
            throw ValidationException::withMessages([
                'repair_no' => 'Joint ini sudah dua kali repair; sambungan harus di cut-out dan dibuat joint baru.',
            ]);
        }

        $data['repair_no'] = $this->nextRepairNumber($joint->drawing_no);
        $data['repair_cycle'] = $cycle;
        $data['repair_status'] = 'OPEN';

        return $data;
    }

    private function nextRepairNumber(string $drawingNo): string
    {
        $used = Joint::query()
            ->where('drawing_no', $drawingNo)
            ->whereNotNull('repair_no')
            ->lockForUpdate()
            ->pluck('repair_no');

        $max = 0;
        foreach ($used as $number) {
            if (preg_match('/R-(\d+)$/i', (string) $number, $matches)) {
                $max = max($max, (int) $matches[1]);
            }
        }

        return sprintf('R-%03d', $max + 1);
    }

    private function validateJointStatusTransition(Joint $joint, string $nextStatus, $user): void
    {
        $current = strtoupper((string) ($joint->status ?: 'PLANNED'));
        $next = strtoupper($nextStatus);
        if ($current === $next) {
            return;
        }

        $allStatuses = ['PLANNED', 'RECEIVED', 'ISSUED', 'FITUP_OK', 'WELDED', 'VISUAL_OK', 'NDT_OK', 'REPAIR', 'TESTED'];
        if (! in_array($next, $allStatuses, true)) {
            throw ValidationException::withMessages(['status' => 'Status joint tidak dikenal.']);
        }

        if (in_array($next, $this->allowedJointTransitions($joint, $user), true)) {
            return;
        }

        $structural = $this->jointTransitionMap($joint)[$current] ?? [];
        if (in_array($next, $structural, true)) {
            $message = in_array($next, ['VISUAL_OK', 'NDT_OK'], true)
                ? 'Status Visual/NDT hanya boleh diubah lewat Inspection.'
                : ($next === 'TESTED'
                    ? 'Status TESTED hanya boleh diubah oleh Test Package.'
                    : 'Role Anda tidak memiliki izin untuk transisi status ini.');

            throw ValidationException::withMessages(['status' => $message]);
        }

        throw ValidationException::withMessages([
            'status' => "Transisi status {$current} ke {$next} tidak valid.",
        ]);
    }

    /**
     * @return array<string, array<int, string>>
     */
    private function jointTransitionMap(Joint $joint): array
    {
        $isBolted = strtoupper((string) $joint->joint_type) === 'BOLTED';

        return [
            'PLANNED' => ['RECEIVED'],
            'RECEIVED' => ['ISSUED'],
            'ISSUED' => ['FITUP_OK'],
            'FITUP_OK' => $isBolted ? ['VISUAL_OK', 'TESTED'] : ['WELDED'],
            'WELDED' => $isBolted ? [] : ['VISUAL_OK', 'TESTED'],
            'VISUAL_OK' => ['NDT_OK', 'REPAIR'],
            'NDT_OK' => ['TESTED', 'REPAIR'],
            'REPAIR' => $isBolted ? ['VISUAL_OK', 'TESTED'] : ['WELDED', 'VISUAL_OK', 'NDT_OK'],
            'TESTED' => [],
        ];
    }

    /**
     * Transisi yang benar-benar bisa dipilih user saat ini; dipakai juga oleh
     * frontend agar dropdown tidak menawarkan status yang akan ditolak server.
     *
     * @return array<int, string>
     */
    private function allowedJointTransitions(Joint $joint, $user): array
    {
        $current = strtoupper((string) ($joint->status ?: 'PLANNED'));

        return array_values(array_filter(
            $this->jointTransitionMap($joint)[$current] ?? [],
            function (string $next) use ($user): bool {
                if (in_array($next, ['VISUAL_OK', 'NDT_OK'], true)) {
                    return $user->hasPermission('inspection.write');
                }
                if ($next === 'TESTED') {
                    return $user->hasPermission('testpackage.write');
                }

                return $user->hasPermission('joint.write');
            }
        ));
    }

    /**
     * @return array<int, string>
     */
    private function jointStatusStepper(Joint $joint): array
    {
        return strtoupper((string) $joint->joint_type) === 'BOLTED'
            ? ['PLANNED', 'RECEIVED', 'ISSUED', 'FITUP_OK', 'VISUAL_OK', 'TESTED']
            : ['PLANNED', 'RECEIVED', 'ISSUED', 'FITUP_OK', 'WELDED', 'VISUAL_OK', 'NDT_OK', 'TESTED'];
    }

    private function appendJointMeta(Joint $joint, $user): Joint
    {
        $joint->setAttribute('allowed_transitions', $this->allowedJointTransitions($joint, $user));
        $joint->setAttribute('status_stepper', $this->jointStatusStepper($joint));

        return $joint;
    }

    /**
     * Validasi input kritis. Field lain tetap fleksibel agar payload UI lama
     * tidak putus, tetapi referensi dan angka yang merusak laporan ditolak.
     *
     * @param  array<string, mixed>  $data
     */
    private function validateResourceInput(Request $request, string $res, array $data, ?int $id = null): void
    {
        $required = $id === null ? 'required' : 'sometimes';

        match ($res) {
            'drawings' => $request->validate([
                'project_id' => [$required, 'integer', 'exists:projects,id'],
                'drawing_no' => [$required, 'string', 'max:128'],
                'line_no' => ['nullable', 'string', 'max:128'],
                'total_dia_inch' => ['nullable', 'numeric', 'min:0'],
                'total_joints' => ['nullable', 'integer', 'min:0'],
                'total_spools' => ['nullable', 'integer', 'min:0'],
            ]),
            'joints' => $request->validate([
                'project_id' => ['nullable', 'integer', 'exists:projects,id'],
                'drawing_no' => [$required, 'string', 'max:128'],
                'spool_no' => ['nullable', 'string', 'max:64'],
                'seq' => ['nullable', 'integer', 'min:1'],
                'size_in' => ['nullable', 'numeric', 'min:0.01'],
                'status' => ['nullable', 'string', 'max:32'],
            ]),
            'inspections' => $request->validate([
                'joint_id' => [$required, 'integer', 'exists:joints,id'],
                'kind' => [$required, 'in:VISUAL,RT,PT,UT,PMI'],
                'result' => [$required, 'in:PASS,FAIL'],
                'insp_date' => ['nullable', 'date'],
                'inspector' => ['nullable', 'string', 'max:255'],
            ]),
            'test-packages' => $request->validate([
                'project_id' => [$required, 'integer', 'exists:projects,id'],
                'pkg_no' => [$required, 'string', 'max:64'],
                'system_name' => ['nullable', 'string', 'max:255'],
                'line_no' => ['nullable', 'string', 'max:64'],
                'test_pressure_bar' => ['nullable', 'numeric', 'min:0'],
                'holding_time_min' => ['nullable', 'integer', 'min:0'],
                'schedule_date' => ['nullable', 'date'],
                'status' => ['nullable', 'string', 'max:32'],
                'punch_list_open' => ['nullable', 'integer', 'min:0'],
            ]),
            'hse' => $request->validate([
                'project_id' => [$required, 'integer', 'exists:projects,id'],
                'log_date' => ['nullable', 'date'],
                'kind' => [$required, 'string', 'max:64'],
                'description' => [$required, 'string'],
                'action_taken' => ['nullable', 'string'],
                'status' => ['nullable', 'in:open,closed'],
            ]),
            'material-receivings' => $request->validate([
                'project_id' => ['nullable', 'integer', 'exists:projects,id'],
                'qty' => [$required, 'numeric', 'min:0.01'],
                'accepted_qty' => ['nullable', 'numeric', 'min:0'],
                'material_standard_id' => ['nullable', 'integer', 'exists:material_standards,id'],
                'arrival_date' => ['nullable', 'date'],
            ]),
            'material-storings' => $request->validate([
                'project_id' => ['nullable', 'integer', 'exists:projects,id'],
                'stock_in' => ['nullable', 'numeric', 'min:0'],
                'stock_out' => ['nullable', 'numeric', 'min:0'],
            ]),
            'material-issuings' => $request->validate([
                'project_id' => ['nullable', 'integer', 'exists:projects,id'],
                'qty' => [$required, 'numeric', 'min:0.01'],
                'material_storing_id' => ['nullable', 'integer', 'exists:material_storings,id'],
                'bom_id' => ['nullable', 'integer', 'exists:bill_of_materials,id'],
            ]),
            'bill-of-materials' => $request->validate([
                'project_id' => ['nullable', 'integer', 'exists:projects,id'],
                'drawing_id' => ['nullable', 'integer', 'exists:drawings,id'],
                'item_no' => ['nullable', 'string', 'max:32'],
                'qty' => [$required, 'numeric', 'min:0.01'],
                'unit_price' => ['nullable', 'numeric', 'min:0'],
            ]),
            default => null,
        };
    }

    private function assertDrawingUnique(int $projectId, string $drawingNo, ?int $ignoreId = null): void
    {
        $exists = Drawing::query()
            ->where('project_id', $projectId)
            ->where('drawing_no', $drawingNo)
            ->when($ignoreId, fn (Builder $query) => $query->whereKeyNot($ignoreId))
            ->exists();

        if ($exists) {
            throw ValidationException::withMessages([
                'drawing_no' => "Drawing {$drawingNo} sudah terdaftar pada project ini.",
            ]);
        }
    }

    private function assertTestPackageUnique(int $projectId, string $pkgNo, ?int $ignoreId = null): void
    {
        $exists = TestPackage::query()
            ->where('project_id', $projectId)
            ->where('pkg_no', $pkgNo)
            ->when($ignoreId, fn (Builder $query) => $query->whereKeyNot($ignoreId))
            ->exists();

        if ($exists) {
            throw ValidationException::withMessages([
                'pkg_no' => "Nomor test package {$pkgNo} sudah dipakai pada project ini.",
            ]);
        }
    }

    private function throwDuplicateException(QueryException $exception): never
    {
        if ($exception->getCode() === '23000') {
            throw ValidationException::withMessages([
                'data' => 'Data duplikat: nilai unik sudah dipakai. Periksa nomor dokumen atau item.',
            ]);
        }

        throw $exception;
    }

    private function syncWeldingMapToJoint(WeldingMap $map): void
    {
        $jointSeq = null;
        if (preg_match('/(\d+)/', (string) $map->joint_no, $m)) {
            $jointSeq = (int) $m[1];
        }

        $consDeptId = Department::where('code', 'CONS')->value('id') ?? $map->department_id;
        $shopField = $map->location ?: 'Shop';
        $projectId = $map->project_id
            ?: Drawing::query()->where('drawing_no', $map->iso_drawing_no)->value('project_id');

        Joint::updateOrCreate(
            [
                'drawing_no' => $map->iso_drawing_no,
                'spool_no' => $map->spool_no,
                'seq' => $jointSeq,
            ],
            [
                'project_id' => $projectId,
                'line_no' => $map->line_no,
                'item_a' => $map->mat_a_item,
                'spec_a' => $map->mat_a_spec,
                'item_b' => $map->mat_b_item,
                'spec_b' => $map->mat_b_spec,
                'size_in' => $map->dia_inch,
                'shop_field' => $shopField,
                'erection_type' => strtolower((string) $shopField) === 'field' ? 'FILL_WELD' : 'SHOP_WELD',
                'joint_type' => $map->joint_type ?: 'BW',
                'method' => 'GTAW+SMAW',
                'wps' => $map->wps_no,
                'status' => $map->status ?: 'PLANNED',
                'department_id' => $consDeptId,
            ]
        );
    }

    /**
     * Pilihan di form receiving wajib berasal dari master (Admin > Master
     * Parameter, Line Service), dan qty masuk dihitung per satuan utuh.
     *
     * @param  array<string, mixed>  $data
     */
    private function validateReceivingMasters(array $data, bool $isCreate): void
    {
        $parameter = fn (string $category) => Rule::exists('system_parameters', 'name')
            ->where('category', $category)
            ->where('is_active', true);
        $required = $isCreate ? 'required' : 'sometimes';
        $site = (string) ($data['storage_site'] ?? '');

        Validator::make($data, [
            'qty' => [$required, 'integer', 'min:1'],
            'vendor' => [$required, 'string', $parameter('material_vendor')],
            ...$this->storageLocationRules($site, 'storage_location', $isCreate),
            'packing_type' => ['nullable', 'string', $parameter('packing_type')],
            'work_location' => ['nullable', 'string', $parameter('plant_area')],
            'line_no' => ['nullable', 'string', Rule::exists('line_services', 'line_no')
                ->where('project_id', $data['project_id'] ?? null)],
        ], [
            'qty.integer' => 'Kuantitas masuk harus bilangan bulat.',
            'qty.min' => 'Kuantitas masuk minimal 1.',
            'vendor.exists' => 'Vendor belum terdaftar. Tambahkan di Admin > Master Parameter (Vendor / Supplier).',
            ...$this->storageLocationMessages('storage_location'),
            'packing_type.exists' => 'Packing type tidak terdaftar di master.',
            'work_location.exists' => 'Lokasi pengerjaan tidak terdaftar di master Plant Area.',
            'line_no.exists' => 'Line No tidak terdaftar di Line Service project ini.',
        ])->validate();
    }

    /**
     * Lokasi simpan (Workshop Sendiri / Sub Con / In Site) dan area simpan
     * yang terdaftar untuk lokasi tersebut di Admin > Master Parameter.
     *
     * @return array<string, array<int, mixed>>
     */
    private function storageLocationRules(string $site, string $areaField, bool $required): array
    {
        $presence = $required ? 'required' : 'sometimes';

        return [
            'storage_site' => [$presence, 'string', Rule::exists('system_parameters', 'code')
                ->where('category', 'storage_site')->where('is_active', true)],
            $areaField => [$presence, 'string', Rule::exists('system_parameters', 'name')
                ->where('category', MaterialMasterController::storageAreaCategory($site))
                ->where('is_active', true)],
        ];
    }

    /**
     * @return array<string, string>
     */
    private function storageLocationMessages(string $areaField): array
    {
        return [
            'storage_site.exists' => 'Lokasi simpan tidak dikenal.',
            "{$areaField}.exists" => 'Area simpan tidak terdaftar untuk lokasi simpan yang dipilih.',
            "{$areaField}.required" => 'Area simpan wajib dipilih.',
        ];
    }

    public function requestMaterialInspection(Request $request, int $id): JsonResponse
    {
        $this->checkWrite($request, 'material-receivings', 'update');

        $receiving = $this->scope($request, MaterialReceiving::query(), 'material-receivings')
            ->findOrFail($id);

        return response()->json(
            $this->materialFlow->requestInspection($receiving, $request->user())
        );
    }

    public function transferMaterialStock(Request $request, int $id): JsonResponse
    {
        $this->checkWrite($request, 'material-storings', 'update');

        $stock = $this->scope($request, MaterialStoring::query(), 'material-storings')
            ->findOrFail($id);

        $data = $request->validate([
            'storage_site' => ['nullable', 'string'],
            'storage_type' => ['required', 'in:WAREHOUSE,OPEN_YARD'],
            'location_detail' => ['required', 'string', 'max:128'],
            'notes' => ['nullable', 'string'],
        ]);
        $data['storage_site'] = $data['storage_site'] ?? ($stock->storage_site ?: 'WORKSHOP');
        Validator::make($data, $this->storageLocationRules($data['storage_site'], 'location_detail', true), $this->storageLocationMessages('location_detail'))->validate();

        $stock = $this->materialFlow->transferStock(
            $stock,
            $data['storage_site'],
            $data['storage_type'],
            $data['location_detail'],
            $request->user(),
            $data['notes'] ?? null
        );

        return response()->json($stock);
    }

    public function materialRequirements(Request $request): JsonResponse
    {
        abort_unless(
            $request->user()->hasPermission('stock.view'),
            403,
            'Akses ditolak: butuh izin stock.view'
        );

        $filters = $request->validate([
            'project_id' => ['nullable', 'integer', 'exists:projects,id'],
            'drawing_id' => ['nullable', 'integer', 'exists:drawings,id'],
            'spool_no' => ['nullable', 'string', 'max:64'],
            'status' => ['nullable', 'in:ALL,SHORTAGE,FULFILLED'],
            'search' => ['nullable', 'string', 'max:128'],
        ]);

        return response()->json($this->materialRequirements->summarize(
            BillOfMaterial::query(),
            $this->scope($request, MaterialIssuing::query(), 'material-issuings'),
            $this->scope($request, MaterialStoring::query(), 'material-storings'),
            $this->scope($request, MaterialReceiving::query(), 'material-receivings'),
            $filters
        ));
    }

    private function isDepartmentScoped(string $res): bool
    {
        return in_array($res, $this->departmentScoped, true);
    }

    // Ringkasan angka untuk Overview. Angka mengikuti departemen user, kecuali Superadmin & Project Manager.
    public function overview(Request $request)
    {
        // Global dashboard menampilkan ringkasan lintas departemen untuk superadmin dan project manager.
        $canViewAll = $request->user()->isSuperAdmin() || $request->user()->role === 'project_manager';

        $joints = $canViewAll ? Joint::query() : $this->scope($request, Joint::query(), 'joints');
        $inspections = $canViewAll ? Inspection::query() : $this->scope($request, Inspection::query(), 'inspections');
        $stock = $canViewAll ? StockMove::query() : $this->scope($request, StockMove::query(), 'stock');
        $testPackages = $canViewAll ? TestPackage::query() : $this->scope($request, TestPackage::query(), 'test-packages');
        $hse = $canViewAll ? HseLog::query() : $this->scope($request, HseLog::query(), 'hse');
        $scopes = $canViewAll ? Scope::query() : $this->scope($request, Scope::query(), 'scopes');
        $daily = $canViewAll ? DailyProgress::query() : $this->scope($request, DailyProgress::query(), 'daily-progress');

        $total = (clone $joints)->count();
        $by = (clone $joints)->selectRaw('status, COUNT(*) c')->groupBy('status')->pluck('c', 'status');
        $ndtFail = (clone $inspections)->where('result', 'FAIL')->count();
        $ndtTotal = (clone $inspections)->count();

        return response()->json([
            'joints_total' => $total,
            'joints_by_status' => $by,
            'scopes' => (clone $scopes)->get(),
            'daily' => (clone $daily)->orderBy('prog_date')->get(),
            'ndt_reject_pct' => $ndtTotal ? round($ndtFail / $ndtTotal * 100, 1) : 0,
            'stock_alerts' => (clone $stock)->selectRaw("description, spec, SUM(CASE WHEN kind='IN' THEN qty ELSE -qty END) bal")
                ->groupBy('description', 'spec')->havingRaw('bal < 1')->get(),
            'test_ready' => (clone $testPackages)->selectRaw('status, COUNT(*) c')->groupBy('status')->pluck('c', 'status'),
            'hse_open' => (clone $hse)->where('status', 'open')->count(),
        ]);
    }

    public function lookupFitting(Request $request)
    {
        $type = $request->query('component_type') ?? $request->query('fitting_type');
        $size = $request->query('size');
        $sch = $request->query('rating_sch') ?? $request->query('schedule');
        $secSize = $request->query('secondary_size');
        $spec = $request->query('material_spec');

        $fitting = FittingStandard::lookup($type, $size, $sch, $secSize);

        if (! $fitting) {
            return response()->json(['found' => false, 'data' => null]);
        }

        $isSs = FittingStandard::isStainless($spec, $request->query('description'));
        $unitWeight = $isSs ? ($fitting->weight_ss_kg ?: $fitting->weight_cs_kg) : ($fitting->weight_cs_kg ?: $fitting->weight_ss_kg);

        return response()->json([
            'found' => true,
            'data' => $fitting,
            'od_mm' => (float) $fitting->od_main_mm,
            'wall_mm' => (float) $fitting->wall_mm,
            'unit_weight_kg' => (float) $unitWeight,
            'is_stainless' => $isSs,
        ]);
    }

    public function toggleMilestoneActivity(Request $request, int $id): JsonResponse
    {
        abort_unless(
            $request->user()->hasPermission('milestone.write'),
            403,
            'Akses ditolak: butuh izin milestone.write'
        );

        $activity = MilestoneActivity::with('milestone')->findOrFail($id);
        $milestone = $activity->milestone;
        $user = $request->user();
        $isManager = $user->isSuperAdmin() || $user->role === 'project_manager';

        if (! $isManager && (int) $milestone->user_id !== (int) $user->id) {
            abort(403, 'Akses ditolak: aktivitas milestone milik akun lain.');
        }

        $activity->is_done = $request->has('is_done')
            ? $request->boolean('is_done')
            : ! $activity->is_done;
        $activity->save();

        // Update status milestone otomatis berdasarkan checklist aktivitas
        $allActivities = $milestone->activities()->get();
        if ($allActivities->isNotEmpty()) {
            $doneCount = $allActivities->where('is_done', true)->count();
            if ($doneCount === $allActivities->count()) {
                $milestone->update([
                    'status' => 'COMPLETED',
                    'actual_date' => $milestone->actual_date ?: now()->toDateString(),
                ]);
            } elseif ($doneCount > 0 && $milestone->status === 'PENDING') {
                $milestone->update(['status' => 'IN_PROGRESS']);
            }
        }

        return response()->json($milestone->fresh()->load(['user:id,name,email,role', 'project:id,job_no,name,client', 'activities']));
    }

    public function noteMilestoneActivity(Request $request, int $id): JsonResponse
    {
        $user = $request->user();
        $isManager = $user->isSuperAdmin() || $user->role === 'project_manager' || $user->hasPermission('scope.write');

        abort_unless(
            $isManager,
            403,
            'Akses ditolak: hanya Project Manager atau Super Admin yang dapat memberi catatan/teguran.'
        );

        $validated = $request->validate([
            'notes' => ['nullable', 'string', 'max:1000'],
        ]);

        $activity = MilestoneActivity::with('milestone')->findOrFail($id);
        $noteText = trim((string) ($validated['notes'] ?? ''));
        $activity->notes = $noteText !== '' ? $noteText : null;
        $activity->save();

        return response()->json(
            $activity->milestone->fresh()->load(['user:id,name,email,role', 'project:id,job_no,name,client', 'activities'])
        );
    }

    private function syncMilestoneActivities(ProjectMilestone $milestone, array $activities): void
    {
        $milestone->activities()->delete();

        $startDate = $milestone->start_date ? Carbon::parse($milestone->start_date) : null;
        foreach ($activities as $row) {
            $activityText = trim((string) ($row['activity'] ?? ''));
            $timeStart = trim((string) ($row['time_start'] ?? '08:00'));
            $timeEnd = trim((string) ($row['time_end'] ?? '17:00'));
            if ($activityText === '') {
                continue;
            }
            $dayNo = max(1, (int) ($row['day_number'] ?? 1));
            $workDate = ! empty($row['work_date'])
                ? $row['work_date']
                : ($startDate ? $startDate->copy()->addDays($dayNo - 1)->toDateString() : null);

            $milestone->activities()->create([
                'day_number' => $dayNo,
                'work_date' => $workDate,
                'time_start' => substr($timeStart, 0, 8),
                'time_end' => substr($timeEnd, 0, 8),
                'activity' => substr($activityText, 0, 255),
                'target_output' => isset($row['target_output']) ? substr((string) $row['target_output'], 0, 120) : null,
                'is_done' => (bool) ($row['is_done'] ?? false),
                'notes' => $row['notes'] ?? null,
            ]);
        }
    }
}
