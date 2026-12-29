<?php

namespace App\Http\Controllers;

use App\Http\Controllers\Admin\DepartmentController;
use App\Models\BillOfMaterial;
use App\Models\BudgetItem;
use App\Models\DailyProgress;
use App\Models\Department;
use App\Models\DocumentControl;
use App\Models\Drawing;
use App\Models\EngineeringBoq;
use App\Models\FittingCatalog;
use App\Models\FittingStandard;
use App\Models\HseHazard;
use App\Models\HseLog;
use App\Models\HseManhour;
use App\Models\HsePermit;
use App\Models\HseTbm;
use App\Models\Inspection;
use App\Models\Joint;
use App\Models\LineService;
use App\Models\MaterialAdjustment;
use App\Models\MaterialInspection;
use App\Models\MaterialIssuing;
use App\Models\MaterialReceiving;
use App\Models\MaterialReturn;
use App\Models\MaterialStandard;
use App\Models\MaterialStockMovement;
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
use App\Models\User;
use App\Models\WeldingMap;
use App\Services\AttachmentStorageService;
use App\Services\DrawingExcelExport;
use App\Services\HseService;
use App\Services\IsometricDetailData;
use App\Services\IsometricEngineeringService;
use App\Services\MaterialFlowService;
use App\Services\MaterialRequirementService;
use App\Services\NdtSamplingService;
use App\Services\ProgressControlService;
use App\Services\ProjectIsoExcelExport;
use App\Services\ProjectIsoReport;
use App\Services\TdiCalculator;
use App\Services\WeldingMapExcelExport;
use App\Support\MaterialText;
use Carbon\Carbon;
use Illuminate\Contracts\Pagination\LengthAwarePaginator;
use Illuminate\Database\Eloquent\Builder;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\QueryException;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Http\Response;
use Illuminate\Support\Collection;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;
use Illuminate\Support\Facades\Storage;
use Illuminate\Support\Facades\Validator;
use Illuminate\Support\Str;
use Illuminate\Validation\Rule;
use Illuminate\Validation\ValidationException;
use Symfony\Component\HttpFoundation\StreamedResponse;
use Symfony\Component\HttpKernel\Exception\HttpExceptionInterface;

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
    /** Batas hari HSE (overdue, tanggal temuan) mengikuti jam lapangan, bukan UTC server. [H-7] */
    private const HSE_TIMEZONE = 'Asia/Jakarta';

    public function __construct(
        private readonly MaterialFlowService $materialFlow,
        private readonly MaterialRequirementService $materialRequirements,
        private readonly NdtSamplingService $ndtSampling
    ) {}

    /**
     * Alur status paket uji. Panah hanya boleh maju satu tahap, kecuali
     * kembali ke DRAFT (sebelum uji) dan FAILED -> READY_FOR_TEST (retest).
     */
    private const TEST_PACKAGE_FLOW = [
        'DRAFT' => ['READY_FOR_TEST'],
        'READY_FOR_TEST' => ['TEST_IN_PROGRESS', 'DRAFT'],
        'TEST_IN_PROGRESS' => ['PASSED', 'FAILED'],
        'PASSED' => ['REINSTATED'],
        'FAILED' => ['READY_FOR_TEST'],
        'REINSTATED' => ['CLOSED'],
        'CLOSED' => [],
    ];

    /** Status paket yang hasil ujinya sudah menjadi rekaman mutu. */
    private const TESTED_PACKAGE_STATUSES = ['PASSED', 'REINSTATED', 'CLOSED'];

    private const NDT_KINDS = ['RT', 'PT', 'UT', 'MT'];

    /** Kolom identitas joint yang terkunci setelah diinspeksi atau diuji. */
    private const JOINT_IDENTITY_FIELDS = [
        'project_id' => 'project',
        'drawing_no' => 'drawing',
        'spool_no' => 'spool',
        'seq' => 'nomor joint',
        'joint_suffix' => 'sufiks joint',
        'size_in' => 'size',
        'welder' => 'welder',
        'wps' => 'WPS',
    ];

    /**
     * Kolom berkas HSE yang boleh diunduh lewat downloadHseFile().
     *
     * @var array<string, array<int, string>>
     */
    private const HSE_FILE_FIELDS = [
        'hse' => ['photo_path'],
        'hse-tbm' => ['photo_path'],
        'hse-permits' => ['attachment_path'],
        'hse-hazards' => ['photo_before', 'photo_after'],
    ];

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
        'hse-permits' => [HsePermit::class, [
            'create' => 'hse.write',
            'update' => 'hse.write',
            'delete' => 'hse.write',
        ]],
        // Hazard boleh dilaporkan siapa saja yang punya akun, bukan hanya HSE.
        'hse-hazards' => [HseHazard::class, [
            'create' => 'hse.hazard.report',
            'update' => 'hse.write',
            'delete' => 'hse.write',
        ]],
        'hse-tbm' => [HseTbm::class, [
            'create' => 'hse.write',
            'update' => 'hse.write',
            'delete' => 'hse.write',
        ]],
        'hse-manhours' => [HseManhour::class, [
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
        'hse', 'hse-permits', 'hse-hazards', 'hse-tbm', 'hse-manhours',
        'scopes', 'progress', 'daily-progress',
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
        // Inspeksi QC menempel pada joint Construction; QA/QC dan Test Package
        // harus bisa membacanya lintas departemen untuk menilai kesiapan uji.
        'inspections' => 'inspection.view',
        // Material Control perlu membaca master Engineering (drawing, katalog
        // standar, BOM) untuk mencocokkan requirement dengan stok. Hak tulis
        // tetap dijaga permission drawing.write di checkWrite().
        'drawings' => ['stock.view', 'inspection.view', 'joint.view'],
        'welding-maps' => ['stock.view', 'inspection.view', 'joint.view'],
        'material-standards' => 'stock.view',
        // Fabrication memilih material joint lapangan dari BOM isometrik (hanya baca).
        'bill-of-materials' => ['stock.view', 'joint.write'],
        'material-receivings' => 'material_inspection.write',
        'material-inspections' => 'material_inspection.write',
        // Hazard adalah register lintas departemen: temuan yang dilaporkan
        // Construction harus terlihat oleh HSE dan sebaliknya. Hak tulis tetap
        // dijaga per baris di updateHseHazard().
        'hse-hazards' => ['hse.view', 'hse.hazard.report'],
        // D-4 (a): pelaksana melihat register permit HSE agar tahu izin yang
        // aktif. Hak ubah tetap dibatasi per baris (permit milik sendiri).
        'hse-permits' => ['hse.view', 'hse.permit.request'],
    ];

    /**
     * Izin baca lintas departemen tidak boleh melebarkan izin ubah/hapus.
     * Hanya relasi tulis lintas departemen yang eksplisit yang diizinkan di sini.
     */
    private array $crossDepartmentWrite = [
        'joints' => 'joint.cross',
        'material-inspections' => 'material_inspection.write',
        'hse-permits' => ['hse.write', 'hse.permit.request'],
    ];

    /**
     * Read permissions per resource. A resource without an entry is readable by
     * any authenticated user (the project list and the technical masters that
     * every role's dropdowns need: line, pipe, fitting, parameters). Resources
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
        'hse-permits' => ['hse.view', 'hse.write', 'hse.permit.request'],
        'hse-hazards' => ['hse.view', 'hse.write', 'hse.hazard.report'],
        'hse-tbm' => ['hse.view', 'hse.write'],
        'hse-manhours' => ['hse.view', 'hse.write'],
        'stock' => ['stock.view', 'stock.write', 'material_inspection.view', 'material_inspection.write'],
        'scopes' => ['scope.view', 'scope.write', 'progress.write', 'report.view'],
        'progress' => ['progress.write', 'scope.view', 'report.view'],
        'daily-progress' => ['progress.write', 'scope.view', 'report.view'],
        'bill-of-materials' => ['drawing.view', 'stock.view', 'inspection.view', 'inspection.write', 'joint.write'],
        'engineering-boqs' => ['drawing.view', 'stock.view', 'scope.view'],
        'document-controls' => ['drawing.view', 'stock.view'],
        'material-standards' => ['drawing.view', 'stock.view', 'material_inspection.view', 'material_inspection.write', 'joint.view'],
        'fitting-catalogs' => ['drawing.view', 'stock.view'],
        'pipe-schedules' => ['drawing.view', 'stock.view'],
        'piping-class-templates' => ['drawing.view', 'stock.view'],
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
        'hse-permits' => 'HSE',
        'hse-hazards' => 'HSE',
        'hse-tbm' => 'HSE',
        'hse-manhours' => 'HSE',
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
        if ($res === 'welding-maps') {
            throw ValidationException::withMessages(['drawing' => 'Kelola joint melalui form Isometric. Welding Map hanya menampilkan data Isometric.']);
        }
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

        if ($res === 'hse-permits' && ! $user->hasPermission($permission)
            && $user->hasPermission('hse.permit.request')) {
            return;
        }

        // QA/QC boleh mendaftarkan filler (Material Standard Consumable) baru; ubah, hapus, dan kategori lain tetap milik Engineer.
        if ($res === 'material-standards' && $action === 'create'
            && ! $user->hasPermission($permission)
            && $user->hasPermission('inspection.write')) {
            abort_unless(
                strcasecmp((string) $request->input('category'), self::FILLER_CATEGORY) === 0,
                403,
                'QA/QC hanya boleh menambah Filler Material (Consumable).'
            );

            return;
        }

        // QA/QC boleh mendaftarkan welder, Inspector QC, dan WPS baru; ubah, hapus, dan kategori lain tetap milik admin.
        if ($res === 'system-parameters' && $action === 'create'
            && ! $user->hasPermission($permission)
            && $user->hasPermission('inspection.write')) {
            abort_unless(
                in_array($request->input('category'), self::QC_ADDABLE_MASTER_CATEGORIES, true),
                403,
                'QA/QC hanya boleh menambah Welder, Inspector QC, dan WPS.'
            );

            return;
        }

        abort_unless(
            $user->hasPermission($permission),
            403,
            'Akses ditolak: butuh izin '.$permission
        );
    }

    /**
     * Master yang boleh didaftarkan QA/QC sendiri (Welder List, Inspector List, WPS List).
     *
     * @var list<string>
     */
    private const QC_ADDABLE_MASTER_CATEGORIES = ['welder', 'qc_inspector', 'wps'];

    /** Kategori Material Standard untuk filler las; dipakai Filler List QA/QC dan pilihan Filler Material joint. */
    private const FILLER_CATEGORY = 'Consumable';

    /** @var list<string> */
    private const FILLER_MATERIAL_GROUPS = ['Carbon Steel', 'Stainless Steel', 'Alloy Steel', 'Duplex Steel', 'Structural Steel'];

    private function checkRead(Request $request, string $res): void
    {
        abort_unless(
            $this->canRead($request, $res),
            403,
            'Akses ditolak: butuh izin baca '.implode(' atau ', $this->readPermissions[$res] ?? [])
        );
    }

    private function canRead(Request $request, string $res): bool
    {
        $permissions = $this->readPermissions[$res] ?? null;

        if ($permissions === null) {
            return true;
        }

        $user = $request->user();

        return collect($permissions)->some(
            fn (string $permission): bool => (bool) $user?->hasPermission($permission)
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

    private function scope(Request $request, Builder $query, string $res, bool $forWrite = false): Builder
    {
        $user = $request->user();

        // Material and pipe standards are company-wide reference data for READ.
        // Write access still respects department ownership (P-8).
        if (! $forWrite && in_array($res, $this->companyWide, true)) {
            return $query;
        }

        if (! $user || $user->isSuperAdmin() || (! $forWrite && $user->role === 'project_manager')) {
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

        $cross = ($forWrite ? $this->crossDepartmentWrite : $this->crossDepartment)[$res] ?? null;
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
            if ($request->filled('project_id')) {
                // Joint lama tanpa project_id mengikuti isometric-nya.
                $q->where(fn (Builder $query) => $query
                    ->where('project_id', $request->project_id)
                    ->orWhere(fn (Builder $legacy) => $legacy
                        ->whereNull('project_id')
                        ->whereIn('drawing_no', Drawing::query()
                            ->where('project_id', $request->project_id)
                            ->select('drawing_no'))));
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
            $q->with(['project', 'pidDrawing:id,drawing_no,title,sheet,rev,scan_path', 'gaDrawing:id,drawing_no,title,sheet,rev,scan_path']);
            if ($request->filled('project_id')) {
                $q->where('project_id', $request->project_id);
            }
            if ($request->filled('drawing_type')) {
                $q->where('drawing_type', strtoupper((string) $request->drawing_type));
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
        } elseif ($res === 'test-packages') {
            // Paket selalu membawa joint anggotanya supaya layar bisa
            // menghitung kesiapan tanpa menebak dari seluruh joint project.
            $q->with([
                'project:id,job_no,name,client',
                'joints:id,drawing_no,line_no,spool_no,seq,joint_suffix,size_in,status',
            ]);
            if ($request->filled('status')) {
                $q->where('status', $request->status);
            }
            if ($request->filled('search')) {
                $s = $request->search;
                $q->where(function ($query) use ($s) {
                    $query->where('pkg_no', 'like', "%{$s}%")
                        ->orWhere('system_name', 'like', "%{$s}%")
                        ->orWhere('line_no', 'like', "%{$s}%");
                });
            }
        } elseif ($res === 'hse-hazards') {
            if ($request->filled('status')) {
                $q->where('status', $request->status);
            }
            if ($request->filled('category')) {
                $q->where('category', $request->category);
            }
            if ($request->filled('severity')) {
                $q->where('severity', $request->severity);
            }
            if ($request->boolean('overdue')) {
                $q->whereIn('status', ['OPEN', 'IN_PROGRESS', 'REOPENED'])
                    ->whereNotNull('due_date')
                    ->whereDate('due_date', '<', now(self::HSE_TIMEZONE)->toDateString());
            }
            if ($request->boolean('mine')) {
                $q->where('pic_user_id', $request->user()->id);
            }
            if ($request->filled('search')) {
                $s = $request->search;
                $q->where(function ($query) use ($s) {
                    $query->where('hazard_no', 'like', "%{$s}%")
                        ->orWhere('location', 'like', "%{$s}%")
                        ->orWhere('description', 'like', "%{$s}%")
                        ->orWhere('pic_name', 'like', "%{$s}%");
                });
            }
        } elseif ($res === 'hse-permits') {
            app(HseService::class)->expirePermits();
            if ($request->filled('status')) {
                $q->where('status', $request->status);
            }
            if ($request->filled('permit_type')) {
                $q->where('permit_type', $request->permit_type);
            }
            if ($request->filled('search')) {
                $s = $request->search;
                $q->where(function ($query) use ($s) {
                    $query->where('permit_no', 'like', "%{$s}%")
                        ->orWhere('work_location', 'like', "%{$s}%")
                        ->orWhere('applicant_name', 'like', "%{$s}%")
                        ->orWhere('work_scope', 'like', "%{$s}%");
                });
            }
        } elseif ($res === 'hse-tbm') {
            if ($request->filled('search')) {
                $s = $request->search;
                $q->where(function ($query) use ($s) {
                    $query->where('topic', 'like', "%{$s}%")
                        ->orWhere('location', 'like', "%{$s}%")
                        ->orWhere('leader_name', 'like', "%{$s}%");
                });
            }
        } elseif ($res === 'hse-manhours') {
            if ($request->filled('search')) {
                $s = $request->search;
                $q->where(function ($query) use ($s) {
                    $query->where('area', 'like', "%{$s}%")
                        ->orWhere('contractor', 'like', "%{$s}%");
                });
            }
        } elseif ($request->filled('search')) {
            $s = $request->search;
            $col = $res === 'stock' ? 'description' : 'id';
            $q->where($col, 'like', "%{$s}%");
        }

        if ($res === 'inspections' && $request->filled('project_id')) {
            $projectId = (int) $request->input('project_id');
            $q->whereHas('joint', fn (Builder $query) => $query->where('project_id', $projectId));
        } elseif ($res !== 'joints' && $request->filled('project_id') && Schema::hasColumn($q->getModel()->getTable(), 'project_id')) {
            $q->where($q->getModel()->getTable().'.project_id', $request->project_id);
        }

        $rows = $q->orderByDesc('id')->get();

        // Identitas pelapor hazard anonim hanya boleh dibaca HSE. Role lain
        // tetap melihat temuannya supaya bisa menindaklanjuti.
        if ($res === 'hse-hazards') {
            $rows->each(fn (HseHazard $hazard) => $this->maskAnonymousReporter($hazard, $request->user()));
        }

        // app.jsx memanggil api.get('/x') lalu memakai hasilnya sebagai array langsung.
        if ($res === 'joints') {
            $extents = $this->ndtSampling->extentMap($rows->pluck('project_id')->all());
            $rows->each(fn (Joint $joint) => $this->appendJointMeta($joint, $request->user(), $extents));
        }

        return response()->json($rows);
    }

    private function maskAnonymousReporter(HseHazard $hazard, ?User $user): HseHazard
    {
        if ($hazard->is_anonymous && ! ($user?->hasPermission('hse.view') || $user?->hasPermission('hse.write'))) {
            $hazard->reporter_name = 'Anonim';
            $hazard->reporter_company = null;
            $hazard->reported_by = null;
            $hazard->reporter_department_id = null;
        }

        return $hazard;
    }

    public function show(Request $request, string $res, int $id)
    {
        $this->checkRead($request, $res);
        [$model] = $this->resolve($res);
        $with = match ($res) {
            'joints' => ['inspections'],
            'test-packages' => ['project:id,job_no,name,client', 'joints'],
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
        } elseif ($res === 'hse-hazards') {
            $this->maskAnonymousReporter($item, $request->user());
        }

        return response()->json($item);
    }

    public function store(Request $request, string $res)
    {
        $this->checkWrite($request, $res, 'create');
        [$model] = $this->resolve($res);

        $data = $this->normalizeResourcePayload($res, $request->all());
        unset($data['material_items'], $data['engineering_rates'], $data['iso_material_key'], $data['needs_review']);
        $this->validateResourceInput($request, $res, $data);

        if ($res === 'material-standards' && ! $request->user()->hasPermission('drawing.write')) {
            $data = $this->fillerPayloadFromQc($data);
        }

        $newMasters = [];
        if ($res === 'drawings') {
            $data['drawing_type'] = strtoupper((string) ($data['drawing_type'] ?? 'ISOMETRIC'));
            $this->assertReferenceDrawings($data);
            $this->assertDrawingUnique((int) $data['project_id'], trim((string) $data['drawing_no']), $data['sheet'] ?? null);
            $newMasters = $this->pendingDrawingMasters($request, $data);
        }

        if ($res === 'test-packages' && ! empty($data['pkg_no'])) {
            $this->assertTestPackageUnique((int) $data['project_id'], trim((string) $data['pkg_no']));
        }

        if ($res === 'drawings') {
            // Lokasi dan nama berkas hanya ditentukan server, tidak pernah dari input klien.
            unset($data['scan_path'], $data['scan_original_name']);
        }

        if ($res === 'drawings' && $request->hasFile('file')) {
            $data['scan_path'] = $this->storeDrawingUpload($request);
            $data['scan_original_name'] = $this->drawingUploadOriginalName($request);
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
            $data['status'] = strtoupper((string) ($data['status'] ?? '')) ?: 'PLANNED';

            // Joint selalu lahir PLANNED. Progres lapangan maju lewat edit joint,
            // status mutu lewat Inspection dan Test Package.
            if ($data['status'] !== 'PLANNED') {
                throw ValidationException::withMessages([
                    'status' => "Joint baru selalu berstatus PLANNED, tidak bisa langsung {$data['status']}.",
                ]);
            }

            $this->assertFitupQcFieldsUntouched($data);
            $this->assertQcWeldingFieldsUntouched($data);
            $this->assertWeldingAfterFitup(new Joint(['status' => 'PLANNED']), $data);
        }

        if ($res === 'welding-maps') {
            $data = $this->withWeldingMapDrawing($data);
            $this->assertWeldingMapJointAvailable($data);
        }

        if ($res === 'engineering-boqs') {
            $data['source'] = 'MANUAL';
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
                'specification' => ['required', 'string', 'max:128'],
                'size' => ['required', 'string', 'max:32'],
                'stock_in' => ['nullable', 'integer', 'min:0'],
                'stock_out' => ['nullable', 'integer', 'min:0'],
                'min_stock_alert' => ['nullable', 'integer', 'min:0'],
                'unit' => ['nullable', 'string', Rule::exists('system_parameters', 'code')
                    ->where('category', 'material_unit')->where('is_active', true)],
            ] + $this->storageLocationRules($data['storage_site'], 'location_detail', true), [
                'min' => ':attribute tidak boleh negatif.',
                'integer' => ':attribute harus bilangan bulat.',
                'specification.required' => 'Spesifikasi material wajib diisi.',
                'size.required' => 'Ukuran material wajib diisi.',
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
            $data['inspection_date'] = $data['inspection_date'] ?? now()->toDateString();
            $data['inspector_name'] = ($data['inspector_name'] ?? null) ?: $request->user()->name;
            $data['item_name'] = ($data['item_name'] ?? null) ?: $receiving->item_name;
            $data['heat_no'] = ($data['heat_no'] ?? null) ?: ($receiving->heat_no ?: '-');

            if (blank($data['report_no'] ?? null)) {
                $data['report_no'] = $this->nextMaterialReportNo((int) $receiving->project_id);
            }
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

            // Server adalah penerbit nomor laporan; nilai dari klien diabaikan.
            unset($data['report_no']);

            $inspection = DB::transaction(fn () => $this->createJointInspection($data, (int) $joint->id));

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
            unset($data['total_price']);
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

        $hseResources = ['hse', 'hse-permits', 'hse-hazards', 'hse-tbm', 'hse-manhours'];

        if (in_array($res, $hseResources, true)) {
            // Validasi minimum: kolom NOT NULL tidak boleh mengandalkan form
            // frontend saja, karena API ini juga dipakai klien lain.
            $hseRules = [
                'hse' => [
                    'log_date' => ['required', 'date'],
                    'kind' => ['required', 'string', 'max:32'],
                    'description' => ['required', 'string'],
                ],
                'hse-permits' => [
                    'permit_type' => ['required', 'string', 'max:64'],
                    'work_location' => ['required', 'string', 'max:255'],
                    'work_scope' => ['required', 'string'],
                    'applicant_name' => ['required', 'string', 'max:255'],
                    'valid_from' => ['required', 'date'],
                    'valid_to' => ['required', 'date', 'after:valid_from'],
                ],
                'hse-hazards' => [
                    'location' => ['required', 'string', 'max:255'],
                    'description' => ['required', 'string'],
                    'found_date' => ['nullable', 'date'],
                    'severity' => ['nullable', 'string', 'max:32'],
                    'category' => ['nullable', 'string', 'max:32'],
                ],
                'hse-tbm' => [
                    'tbm_date' => ['required', 'date'],
                    'topic' => ['required', 'string'],
                    'shift' => ['nullable', 'string', 'max:16'],
                ],
                'hse-manhours' => [
                    'work_date' => ['required', 'date'],
                    'worker_count' => ['required', 'numeric', 'min:0'],
                    'work_hours' => ['required', 'numeric', 'min:0'],
                ],
            ];

            if ($res === 'hse-permits' && ! $request->user()->hasPermission('hse.write')
                && trim((string) ($data['applicant_name'] ?? '')) === '') {
                // Pemohon (D-4) yang tidak mengisi nama tercatat atas nama akunnya.
                $data['applicant_name'] = $request->user()->name;
                $request->merge(['applicant_name' => $data['applicant_name']]);
            }

            if (isset($hseRules[$res])) {
                $request->validate($hseRules[$res]);
            }

            $this->assertHseCodes($res, $data);

            if ($res === 'hse-hazards') {
                $this->assertHazardDueDate($data['due_date'] ?? null, $data['found_date'] ?? null);
            }

            if ($res === 'hse') {
                $data['is_lti'] = ($data['kind'] ?? null) === 'incident' && filter_var($data['is_lti'] ?? false, FILTER_VALIDATE_BOOLEAN);
            }

            if (empty($data['project_id'])) {
                throw ValidationException::withMessages([
                    'project_id' => 'Project wajib dipilih untuk data HSE.',
                ]);
            }

            $project = Project::query()->find($data['project_id']);
            if (! $project) {
                throw ValidationException::withMessages([
                    'project_id' => 'Project tidak ditemukan.',
                ]);
            }

            $jobNo = $project->job_no ?: 'PROJECT';

            if ($res === 'hse' && empty($data['log_no'])) {
                $data['log_no'] = $this->nextHseNumber(HseLog::class, 'log_no', "HSE-{$jobNo}-");
            }

            if ($res === 'hse-permits' && empty($data['permit_no'])) {
                $data['permit_no'] = $this->nextHseNumber(HsePermit::class, 'permit_no', "PTW-{$jobNo}-");
            }

            if ($res === 'hse-permits') {
                // Permit milik modul HSE walau diajukan pelaksana (D-4), supaya
                // tetap muncul di register HSE.
                $data['department_id'] = Department::query()->where('code', 'HSE')->value('id');
                // Permit baru selalu PENDING; persetujuan hanya lewat endpoint approve.
                $data['status'] = 'PENDING';
                $data['approved_by'] = null;
                $data['approved_at'] = null;
                unset($data['rejection_reason']);
            }

            if ($res === 'hse-manhours') {
                // Angka man-hours selalu dihitung server; klien tidak boleh
                // mengirim total yang berbeda dari pekerja x jam.
                $this->assertManhourSane($data, (int) $data['project_id']);
                $data['manhours'] = round(
                    (float) ($data['worker_count'] ?? 0) * (float) ($data['work_hours'] ?? 0),
                    2
                );
            }

            if ($res === 'hse-tbm' && is_string($data['attendee_list'] ?? null)) {
                $decoded = json_decode($data['attendee_list'], true);
                $data['attendee_list'] = is_array($decoded) ? $decoded : null;
            }

            if ($res === 'hse-tbm'
                && empty($data['attendees_count'])
                && is_array($data['attendee_list'] ?? null)) {
                $data['attendees_count'] = count($data['attendee_list']);
            }

            $data['created_by'] = $request->user()->id;
        }

        if ($res === 'hse' || $res === 'hse-tbm') {
            $data = $this->storeHseUpload($request, $data, 'photo_file', 'photo_path');
        }

        if ($res === 'hse-permits') {
            $data = $this->storeHseUpload($request, $data, 'attachment_file', 'attachment_path');
        }

        if ($res === 'hse-hazards') {
            $user = $request->user();

            // department_id adalah pemilik modul (HSE), bukan departemen
            // pelapor. Kalau tertukar, temuan Construction akan hilang dari
            // layar HSE karena filter departemen.
            $data['department_id'] = Department::query()->where('code', 'HSE')->value('id');
            $data['reported_by'] = $user->id;
            // Identitas pelapor dari akun login; hanya HSE boleh mencatat atas nama pekerja tanpa akun.
            $onBehalf = $user->hasPermission('hse.write') && ! empty($data['reporter_name']);
            $data['reporter_name'] = $onBehalf ? $data['reporter_name'] : $user->name;
            $data['reporter_company'] = $onBehalf ? ($data['reporter_company'] ?? null) : null;
            $data['reporter_department_id'] = $onBehalf ? null : $user->department_id;
            $data['status'] = 'OPEN';
            $data['found_date'] = $data['found_date'] ?? now(self::HSE_TIMEZONE)->toDateString();

            if (empty($data['hazard_no'])) {
                $jobNo = Project::query()->whereKey($data['project_id'])->value('job_no') ?: 'PROJECT';
                $data['hazard_no'] = $this->nextHseNumber(HseHazard::class, 'hazard_no', "HZD-{$jobNo}-");
            }

            if (array_key_exists('pic_user_id', $data) && ($data['pic_user_id'] === '' || $data['pic_user_id'] === null)) {
                // PIC eksternal (nama + perusahaan) tidak punya user_id.
                $data['pic_user_id'] = null;
                $data['pic_department_id'] = null;
            } elseif (! empty($data['pic_user_id'])) {
                $pic = User::query()->find($data['pic_user_id']);
                if (! $pic) {
                    throw ValidationException::withMessages([
                        'pic_user_id' => 'PIC tidak ditemukan.',
                    ]);
                }
                $data['pic_department_id'] = $pic->department_id;
                $data['pic_name'] = $data['pic_name'] ?? $pic->name;
            }

            unset($data['verified_by'], $data['verified_at'], $data['verification_note']);

            $data = $this->storeHseUpload($request, $data, 'photo_before_file', 'photo_before');
            $data = $this->storeHseUpload($request, $data, 'photo_after_file', 'photo_after');
        }

        if ($res === 'test-packages') {
            [$data, $testPackageJoints] = $this->prepareTestPackage($request, $data);

            // Hasil uji tidak boleh lahir tanpa melewati alur status. Status
            // READY_FOR_TEST hanya boleh lahir dari paket yang benar-benar siap;
            // DRAFT tidak diuji gate karena paket masih boleh disusun.
            if (! in_array($data['status'], ['DRAFT', 'READY_FOR_TEST'], true)) {
                throw ValidationException::withMessages([
                    'status' => 'Paket baru hanya boleh berstatus Draft atau Siap Uji.',
                ]);
            }

            $obj = DB::transaction(function () use ($model, $data, $testPackageJoints) {
                // Nomor otomatis diterbitkan di dalam transaksi dengan baris
                // project terkunci, supaya dua paket baru tidak mendapat nomor sama.
                Project::query()->whereKey($data['project_id'])->lockForUpdate()->first();
                if (blank($data['pkg_no'] ?? null)) {
                    $data['pkg_no'] = $this->nextTestPackageNo((int) $data['project_id']);
                }

                if ($data['status'] !== 'DRAFT') {
                    $this->lockJoints($testPackageJoints ?? []);
                    $this->assertTestPackageReady($data, $testPackageJoints ?? []);
                }

                try {
                    $pkg = $model::create($data);
                } catch (QueryException $exception) {
                    $this->throwDuplicateException($exception);
                }
                $pkg->joints()->sync($testPackageJoints ?? []);

                return $pkg->fresh()->load([
                    'project:id,job_no,name,client',
                    'joints:id,drawing_no,line_no,spool_no,seq,joint_suffix,size_in,status',
                ]);
            });

            return response()->json($obj, 201);
        }

        if ($res === 'budget-items') {
            unset($data['total_budget']);
            $data['total_budget'] = $this->computeBudgetTotal($data);
        }

        $numberColumn = ['hse' => 'log_no', 'hse-permits' => 'permit_no', 'hse-hazards' => 'hazard_no'][$res] ?? null;
        for ($attempt = 1; ; $attempt++) {
            try {
                $obj = $this->createRecord($model, $data, $res, $newMasters);
                break;
            } catch (QueryException $exception) {
                if ($numberColumn && $attempt < 3
                    && app(HseService::class)->isDuplicateNumber($exception, $numberColumn)) {
                    $prefix = preg_replace('/\d+$/', '', (string) $data[$numberColumn]);
                    $data[$numberColumn] = app(HseService::class)->nextNumber($model, $numberColumn, $prefix);

                    continue;
                }
                $this->throwDuplicateException($exception);
            }
        }

        if ($res === 'joints') {
            $obj->load('inspections');
            $this->appendJointMeta($obj, $request->user());
        } elseif ($res === 'hse-hazards') {
            $this->maskAnonymousReporter($obj, $request->user());
        }

        return response()->json($obj, 201);
    }

    /**
     * @param  class-string<Model>  $model
     * @param  array<string, mixed>  $data
     */
    private function createRecord(string $model, array $data, string $res, array $newMasters = []): Model
    {
        return DB::transaction(function () use ($model, $data, $res, $newMasters) {
            $created = $model::create($data);

            if ($res === 'welding-maps') {
                $this->syncWeldingMapToJoint($created);
            } elseif ($res === 'drawings') {

                $this->ensureDrawingMasters($created, $newMasters);
            }
            if (in_array($res, ['joints', 'welding-maps'], true)) {
                $this->syncDrawingTotalsByIds($this->drawingIdsOfJointRecord($created));
            }

            return $created;
        });
    }

    public function update(Request $request, string $res, int $id)
    {
        // Hazard punya aturan tulis per baris (PIC hanya baris yang ditugaskan),
        // jadi tidak bisa memakai checkWrite() generik.
        if ($res === 'hse-hazards') {
            return $this->updateHseHazard($request, $id);
        }

        $this->checkWrite($request, $res, 'update');
        [$model] = $this->resolve($res);

        $obj = $this->scope($request, $model::query(), $res, true)->findOrFail($id);

        $data = $this->normalizeResourcePayload($res, $request->all(), $id);
        if ($res === 'bill-of-materials' && $obj->iso_material_key) {
            // Spesifikasi teknis tetap milik Isometric; Qty, Satuan, Tag, dan harga dikelola langsung di BOM.
            $allowed = ['qty' => true, 'unit' => true, 'tag_number' => true, 'unit_price' => true, 'total_price' => true];
            $data = array_intersect_key($data, $allowed);
            if ($data === []) {
                throw ValidationException::withMessages(['drawing' => 'Ubah spesifikasi material melalui Isometric pemiliknya. Di BOM hanya Qty, Satuan, Tag, dan harga yang dapat diubah.']);
            }
            $validated = validator($data, [
                'qty' => ['sometimes', 'required', 'numeric', 'gt:0', 'max:99999999'],
                'unit' => ['sometimes', 'required', 'string', 'max:32', Rule::exists('system_parameters', 'code')
                    ->where('category', 'material_unit')->where('is_active', true)],
                'tag_number' => ['sometimes', 'nullable', 'string', 'max:64'],
                'unit_price' => ['sometimes', 'nullable', 'numeric', 'min:0'],
                'total_price' => ['sometimes', 'nullable', 'numeric', 'min:0'],
            ], [
                'qty.required' => 'Qty wajib diisi.',
                'qty.gt' => 'Qty harus lebih dari 0.',
                'unit.required' => 'Satuan wajib dipilih.',
                'unit.exists' => 'Satuan tidak terdaftar di Master Parameter.',
            ])->validate();
            $data = $validated;
        }
        if ($res === 'engineering-boqs' && $obj->source === 'ISO') {
            if ($request->input('status') === 'APPROVED' && ($obj->needs_review || $obj->rate_per_di <= 0)) {
                throw ValidationException::withMessages(['status' => 'Tinjau volume dari Isometric dan isi tarif project sebelum menyetujui BOQ.']);
            }
            $data = array_intersect_key($data, ['status' => true]);
        }

        unset($data['material_items'], $data['engineering_rates'], $data['iso_material_key'], $data['needs_review']);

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

        $newMasters = $res === 'drawings' ? $this->pendingDrawingMasters($request, $data) : [];

        if ($res === 'drawings') {
            $projectId = (int) ($data['project_id'] ?? $obj->project_id);
            $drawingNo = trim((string) ($data['drawing_no'] ?? $obj->drawing_no));

            if ($projectId && $drawingNo !== '') {
                $sheet = array_key_exists('sheet', $data) ? $data['sheet'] : $obj->sheet;
                $this->assertDrawingUnique($projectId, $drawingNo, $sheet, $id);
            }
        }

        if ($res === 'test-packages') {
            $projectId = (int) ($data['project_id'] ?? $obj->project_id);
            $pkgNo = trim((string) ($data['pkg_no'] ?? $obj->pkg_no));

            if ($projectId && $pkgNo !== '') {
                $this->assertTestPackageUnique($projectId, $pkgNo, $id);
            }

            return $this->updateTestPackage($request, $obj, $data);
        }

        if (in_array($res, ['hse', 'hse-permits', 'hse-tbm'], true)) {
            $this->assertHseCodes($res, $data, $obj->getAttributes());
        }

        if ($res === 'hse' && (array_key_exists('is_lti', $data) || array_key_exists('kind', $data))) {
            $kind = $data['kind'] ?? $obj->kind;
            $data['is_lti'] = $kind === 'incident'
                && filter_var($data['is_lti'] ?? $obj->is_lti, FILTER_VALIDATE_BOOLEAN);
        }

        if ($res === 'hse-permits') {
            $data = $this->prepareHsePermitUpdate($request, $obj, $data);
        }

        if ($res === 'inspections') {
            return $this->updateInspection($obj, $data);
        }

        if ($res === 'hse-manhours') {
            $merged = [
                'worker_count' => array_key_exists('worker_count', $data) ? $data['worker_count'] : $obj->worker_count,
                'work_hours' => array_key_exists('work_hours', $data) ? $data['work_hours'] : $obj->work_hours,
                'work_date' => array_key_exists('work_date', $data)
                    ? $data['work_date']
                    : optional($obj->work_date)->toDateString(),
                'area' => array_key_exists('area', $data) ? $data['area'] : $obj->area,
                'contractor' => array_key_exists('contractor', $data) ? $data['contractor'] : $obj->contractor,
            ];

            $this->assertManhourSane($merged, (int) $obj->project_id, (int) $obj->id);

            // Total man-hours selalu hasil hitung server, tidak pernah dari klien.
            unset($data['manhours']);

            if (array_key_exists('worker_count', $data) || array_key_exists('work_hours', $data)) {
                $data['manhours'] = round(
                    (float) $merged['worker_count'] * (float) $merged['work_hours'],
                    2
                );
            }
        }

        if ($res === 'hse' || $res === 'hse-tbm') {
            // Pembuat catatan tidak boleh diganti lewat edit.
            unset($data['created_by']);

            if ($res === 'hse-tbm' && is_string($data['attendee_list'] ?? null)) {
                $decoded = json_decode($data['attendee_list'], true);
                $data['attendee_list'] = is_array($decoded) ? $decoded : null;
            }
            // Sama dengan saat membuat: jumlah kosong diisi dari daftar hadir.
            if ($res === 'hse-tbm'
                && empty($data['attendees_count'])
                && is_array($data['attendee_list'] ?? null)) {
                $data['attendees_count'] = count($data['attendee_list']);
            }
            $data = $this->storeHseUpload($request, $data, 'photo_file', 'photo_path');
        }

        if ($res === 'hse-permits') {
            $data = $this->storeHseUpload($request, $data, 'attachment_file', 'attachment_path');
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

                if ($this->isJointIdentityLocked($obj)) {
                    $this->assertJointIdentityUnchanged(
                        $obj,
                        $payload,
                        'Joint sudah masuk uji tekan atau berstatus TESTED.'
                    );
                }

                $this->assertFitupQcFieldsUntouched($payload, $obj);
                $this->assertQcWeldingFieldsUntouched($payload, $obj);
                $this->assertWeldingAfterFitup($obj, $payload);

                if (array_key_exists('status', $payload)) {
                    $payload['status'] = strtoupper((string) $payload['status']) ?: $obj->status;
                    $this->validateJointStatusTransition($obj, (string) $payload['status'], $request->user());
                }

                if ($obj->repair_status === 'CUT_OUT') {
                    unset($payload['repair_status']);
                } elseif ($obj->status === 'REPAIR' && $obj->repair_no
                    && in_array($payload['status'] ?? null, ['WELDED', 'FITUP_OK'], true)) {
                    // Pengelasan ulang menutup siklus repair; kegagalan
                    // berikutnya dihitung sebagai repair baru.
                    $payload['repair_status'] = 'CLOSED';
                }

                $payload = $this->assignRepairNumber($obj, $payload);
                $drawingsBefore = $this->drawingIdsOfJointRecord($obj);

                try {
                    $obj->update($payload);
                } catch (QueryException $exception) {
                    $this->throwDuplicateException($exception);
                }
                $this->syncDrawingTotalsByIds([...$drawingsBefore, ...$this->drawingIdsOfJointRecord($obj)]);

                return $obj->fresh()->load('inspections');
            });

            $this->appendJointMeta($joint, $request->user());

            return response()->json($joint);
        }
        if ($res === 'drawings') {
            // Lokasi dan nama berkas hanya ditentukan server, tidak pernah dari input klien.
            unset($data['scan_path'], $data['scan_original_name']);
            $data['drawing_type'] = strtoupper((string) ($data['drawing_type'] ?? $obj->drawing_type ?? 'ISOMETRIC'));
            $this->assertReferenceDrawings($data, (int) $obj->project_id);
        }
        if ($res === 'drawings' && $request->hasFile('file')) {
            $oldPath = (string) ($obj->scan_path ?? '');
            $data['scan_path'] = $this->storeDrawingUpload($request);
            $data['scan_original_name'] = $this->drawingUploadOriginalName($request);
            if (str_starts_with($oldPath, 'drawings/')) {
                Storage::disk('local')->delete($oldPath);
            }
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

        if ($res === 'bill-of-materials' && $obj->activeIssuings()->exists()) {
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

            unset($data['report_no'], $data['project_id'], $data['department_id']);

            $isLatest = ! MaterialInspection::query()
                ->where('material_receiving_id', $obj->material_receiving_id)
                ->where('id', '>', $obj->id)
                ->exists();
            $resultChanged = (array_key_exists('result', $data)
                    && strtoupper((string) $data['result']) !== strtoupper((string) $obj->result))
                || (array_key_exists('accepted_qty', $data)
                    && abs((float) $data['accepted_qty'] - (float) $obj->accepted_qty) > 0.0001);

            // Laporan lama adalah riwayat. Kalau diterapkan ulang, stok yang
            // sudah dibuat laporan terbaru ikut terhapus.
            if (! $isLatest && $resultChanged) {
                throw ValidationException::withMessages([
                    'result' => 'Hanya laporan inspeksi terbaru yang hasilnya bisa diubah.',
                ]);
            }

            $obj = DB::transaction(function () use ($obj, $data, $request, $isLatest) {
                $obj->update($data);
                if ($isLatest) {
                    $this->materialFlow->applyInspection($obj->fresh(), $request->user());
                }

                return $obj->fresh()->load('receiving');
            });

            return response()->json($obj);
        }

        if ($res === 'material-issuings') {
            $obj = $this->materialFlow->updateIssuing($obj, $data, $request->user());

            return response()->json($obj);
        }

        if ($res === 'bill-of-materials') {
            unset($data['total_price']);
            $data = $this->recalculateBom($obj, $data);
        }

        if ($res === 'engineering-boqs') {
            unset($data['source']);
            $this->assertBoqEditable($obj, $data);
        }

        if ($res === 'welding-maps') {
            if (array_key_exists('iso_drawing_no', $data) && ! array_key_exists('drawing_id', $data)
                && (string) $data['iso_drawing_no'] !== (string) $obj->iso_drawing_no) {
                $data = $this->withWeldingMapDrawing($data + ['project_id' => $obj->project_id]);
            }
            $this->assertWeldingMapJointAvailable($data, $obj);
        }

        if ($res === 'drawings') {
            // Kolom wajib yang dikosongkan di form memakai nilai lamanya.
            $data = array_filter(
                $data,
                fn ($value, string $field): bool => $value !== null || ! in_array($field, ['drawing_no', 'rev', 'status', 'total_spools'], true),
                ARRAY_FILTER_USE_BOTH
            );
            $this->assertDrawingCanMoveProject($obj, $data);
        }

        if ($res === 'project-milestones') {
            $user = $request->user();
            $isManager = $user->isSuperAdmin() || $user->role === 'project_manager';
            if (! $isManager && (int) $obj->user_id !== (int) $user->id) {
                abort(403, 'Akses ditolak: hanya pemilik milestone atau Super Admin yang dapat mengubah.');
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

        if ($res === 'budget-items') {
            unset($data['total_budget']);
            $data['total_budget'] = $this->computeBudgetTotal($data, $obj);
        }

        try {
            DB::transaction(function () use ($obj, $data, $res, $newMasters) {
                $before = clone $obj;
                $obj->update($data);

                if ($res === 'welding-maps') {
                    $this->syncWeldingMapToJoint($obj->fresh(), $before);
                    $this->syncDrawingTotalsByIds([...$this->drawingIdsOfJointRecord($before), ...$this->drawingIdsOfJointRecord($obj)]);
                } elseif ($res === 'engineering-boqs' && $obj->source === 'ISO' && $obj->drawing_id) {
                    app(IsometricEngineeringService::class)->sync(Drawing::findOrFail($obj->drawing_id));
                } elseif ($res === 'drawings') {
                    $this->renameDrawingReferences($before, $obj);
                    $this->ensureDrawingMasters($obj, $newMasters);

                    $this->syncDrawingTotals($obj->fresh());
                }
            });
        } catch (QueryException $exception) {
            $this->throwDuplicateException($exception);
        }

        return response()->json($obj);
    }

    /**
     * Hazard ditulis oleh dua pihak dengan hak berbeda:
     * - PIC (user yang ditugaskan) hanya boleh mengisi corrective action,
     *   foto after, dan status IN_PROGRESS/RESOLVED pada barisnya sendiri.
     * - HSE (hse.write / hse.approve) boleh mengubah seluruh baris, menutup
     *   (CLOSED) setelah verifikasi, atau membuka kembali (REOPENED).
     */
    private function updateHseHazard(Request $request, int $id)
    {
        $user = $request->user();
        $hazard = $this->scope($request, HseHazard::query(), 'hse-hazards')->findOrFail($id);

        $isHse = $user->hasPermission('hse.write') || $user->hasPermission('hse.approve');
        $canVerify = $user->hasPermission('hse.approve');
        $isPic = $hazard->pic_user_id !== null
            && (int) $hazard->pic_user_id === (int) $user->id
            && $user->hasPermission('hse.hazard.respond');

        abort_unless(
            $isHse || $isPic,
            403,
            'Akses ditolak: hanya PIC yang ditugaskan atau HSE yang dapat mengubah temuan ini.'
        );

        $data = $this->normalizeResourcePayload($res, $request->all());
        unset($data['material_items'], $data['engineering_rates'], $data['iso_material_key'], $data['needs_review']);

        unset(
            $data['project_id'], $data['hazard_no'], $data['reported_by'],
            $data['reporter_name'], $data['reporter_company'], $data['reporter_department_id'],
            $data['is_anonymous'], $data['department_id'], $data['found_date'],
            $data['verified_by'], $data['verified_at']
        );

        if (! $isHse) {
            // Identitas temuan tetap milik pelapor/HSE.
            $data = array_intersect_key($data, array_flip([
                'corrective_action', 'status', 'photo_after_file',
            ]));
        } else {
            $this->assertHseCodes('hse-hazards', $data, $hazard->getAttributes());
            if (array_key_exists('due_date', $data)) {
                $this->assertHazardDueDate($data['due_date'], $hazard->found_date);
            }
        }

        $nextStatus = $data['status'] ?? null;
        if ($nextStatus === $hazard->status) {
            $nextStatus = null;
            unset($data['status']);
        }

        if ($nextStatus !== null
            && ! in_array($nextStatus, ['OPEN', 'IN_PROGRESS', 'RESOLVED', 'CLOSED', 'REOPENED'], true)) {
            throw ValidationException::withMessages(['status' => 'Status temuan tidak dikenal.']);
        }

        if (! $isHse && $hazard->status === 'CLOSED') {
            throw ValidationException::withMessages([
                'status' => 'Temuan sudah ditutup HSE; hanya HSE yang boleh membukanya kembali.',
            ]);
        }

        if ($nextStatus !== null && ! $isHse && ! in_array($nextStatus, ['IN_PROGRESS', 'RESOLVED'], true)) {
            abort(403, 'PIC hanya dapat memulai atau menyelesaikan tindakan perbaikan.');
        }

        // Penutupan dan pembukaan kembali hanya lewat verifikasi HSE, setelah
        // PIC menandai temuan selesai (Resolved) beserta bukti perbaikan.
        if (in_array($nextStatus, ['CLOSED', 'REOPENED'], true)) {
            abort_unless($canVerify, 403, 'Hanya HSE dengan hak verifikasi yang dapat menutup atau membuka kembali temuan.');
        }
        if ($nextStatus === 'CLOSED' && $hazard->status !== 'RESOLVED') {
            throw ValidationException::withMessages([
                'status' => 'Temuan hanya bisa ditutup setelah PIC menandai Resolved.',
            ]);
        }
        if ($nextStatus === 'REOPENED' && ! in_array($hazard->status, ['RESOLVED', 'CLOSED'], true)) {
            throw ValidationException::withMessages([
                'status' => 'Hanya temuan Resolved atau Closed yang bisa dibuka kembali.',
            ]);
        }

        if (in_array($nextStatus, ['RESOLVED', 'CLOSED'], true)) {
            $action = trim((string) ($data['corrective_action'] ?? $hazard->corrective_action));
            if ($action === '') {
                throw ValidationException::withMessages([
                    'corrective_action' => 'Isi tindakan perbaikan sebelum menandai temuan selesai.',
                ]);
            }
        }

        if ($isHse && $nextStatus === 'CLOSED' && $hazard->status !== 'CLOSED') {
            $data['verified_by'] = $user->id;
            $data['verified_at'] = now();
        }

        if ($isHse && $nextStatus === 'REOPENED') {
            $data['verified_by'] = null;
            $data['verified_at'] = null;
        }

        if ($isHse && array_key_exists('pic_user_id', $data)) {
            if ($data['pic_user_id'] === '' || $data['pic_user_id'] === null) {
                // Form mengirim string kosong saat PIC eksternal dipilih.
                // Tanpa normalisasi ini kolom bigint menerima '' dan MySQL
                // strict mode menolak simpanan.
                $data['pic_user_id'] = null;
                $data['pic_department_id'] = null;
            } else {
                $pic = User::query()->find($data['pic_user_id']);
                if (! $pic) {
                    throw ValidationException::withMessages([
                        'pic_user_id' => 'PIC tidak ditemukan.',
                    ]);
                }
                $data['pic_department_id'] = $pic->department_id;
                if (empty($data['pic_name'])) {
                    $data['pic_name'] = $pic->name;
                }
            }
        }

        // Foto before adalah bukti temuan; PIC hanya boleh menambah foto after.
        if ($isHse) {
            $data = $this->storeHseUpload($request, $data, 'photo_before_file', 'photo_before');
        } else {
            unset($data['photo_before']);
        }
        $data = $this->storeHseUpload($request, $data, 'photo_after_file', 'photo_after');

        $hazard->update($data);

        return response()->json($this->maskAnonymousReporter($hazard->fresh(), $user));
    }

    /**
     * Persetujuan permit mengikat lingkup, lokasi, dan masa berlakunya.
     *
     * @param  array<string, mixed>  $data
     * @return array<string, mixed>
     */
    private function prepareHsePermitUpdate(Request $request, HsePermit $permit, array $data): array
    {
        if ($permit->status === 'CLOSED') {
            throw ValidationException::withMessages([
                'status' => 'Permit yang sudah ditutup tidak bisa diubah.',
            ]);
        }

        $request->validate([
            'valid_from' => ['sometimes', 'required', 'date'],
            'valid_to' => ['sometimes', 'required', 'date'],
            'status' => ['sometimes', 'in:PENDING,APPROVED,REJECTED,CLOSED'],
        ]);

        // D-4 (a): pemohon hanya mengubah permit miliknya. Isi permit bisa
        // diubah selama belum disetujui; setelah disetujui pemohon hanya
        // boleh menutupnya ketika pekerjaan selesai.
        if (! $request->user()->hasPermission('hse.write')) {
            $this->assertOwnPermit($request, $permit);
            $closing = ($data['status'] ?? null) === 'CLOSED';
            if (! $closing && ! in_array($permit->status, ['PENDING', 'REJECTED'], true)) {
                throw ValidationException::withMessages([
                    'status' => 'Permit yang sudah disetujui tidak bisa diubah pemohon. Ajukan permit baru bila lingkup berubah.',
                ]);
            }
            if ($closing) {
                $data = ['status' => 'CLOSED'];
            }
        }

        unset($data['approved_by'], $data['approved_at'], $data['permit_no'], $data['created_by']);

        $validFrom = Carbon::parse($data['valid_from'] ?? $permit->valid_from);
        $validTo = Carbon::parse($data['valid_to'] ?? $permit->valid_to);
        if ($validTo->lte($validFrom)) {
            throw ValidationException::withMessages([
                'valid_to' => 'Berlaku sampai harus setelah berlaku mulai.',
            ]);
        }

        $decisionBlock = app(HseService::class)->permitDecisionBlock($request->user(), $permit);
        $canApprove = $decisionBlock === null;
        $next = $data['status'] ?? $permit->status;

        if ($next !== $permit->status && in_array($next, ['APPROVED', 'REJECTED'], true) && ! $canApprove) {
            abort(403, $decisionBlock);
        }

        if ($next === 'APPROVED' && ! in_array($permit->status, ['PENDING', 'APPROVED'], true)) {
            throw ValidationException::withMessages([
                'status' => 'Permit hanya bisa disetujui dari status menunggu persetujuan.',
            ]);
        }

        if ($next === 'CLOSED' && ! in_array($permit->status, HseService::PERMIT_LIVE, true)) {
            throw ValidationException::withMessages([
                'status' => 'Permit hanya bisa ditutup setelah disetujui.',
            ]);
        }

        // Permit ditolak yang diperbaiki, atau permit kedaluwarsa yang
        // diperpanjang, kembali menunggu persetujuan HSE.
        if (! array_key_exists('status', $data)
            && ($permit->status === 'REJECTED' || ($permit->status === 'EXPIRED' && $validTo->isFuture()))) {
            $next = 'PENDING';
            $data['rejection_reason'] = null;
        }

        $termsChanged = ! $validFrom->equalTo(Carbon::parse($permit->valid_from))
            || ! $validTo->equalTo(Carbon::parse($permit->valid_to))
            || collect(['permit_type', 'work_location', 'line_no', 'work_scope'])->contains(
                fn (string $field): bool => array_key_exists($field, $data)
                    && trim((string) $data[$field]) !== trim((string) $permit->{$field})
            );

        if ($permit->status === 'APPROVED' && $next === 'APPROVED' && $termsChanged
            && (! $canApprove || ! array_key_exists('status', $data))) {
            $next = 'PENDING';
        }

        if ($next === 'APPROVED' && ($permit->status !== 'APPROVED' || $termsChanged)) {
            $data['approved_by'] = $request->user()->id;
            $data['approved_at'] = now();
            $data['rejection_reason'] = null;
        } elseif (in_array($next, ['PENDING', 'REJECTED'], true)) {
            $data['approved_by'] = null;
            $data['approved_at'] = null;
        }

        $data['status'] = $next;

        return $data;
    }

    /**
     * Bandingkan nilai form dengan nilai DB tanpa tertipu format:
     * "15" vs "15.00" dan "2026-11-17T08:00" vs "2026-11-17 08:00:00" dianggap sama.
     */
    private function fieldChanged(mixed $incoming, mixed $stored): bool
    {
        $incoming = trim((string) $incoming);
        $stored = trim((string) $stored);

        if ($incoming === $stored) {
            return false;
        }
        if (is_numeric($incoming) && is_numeric($stored)) {
            return (float) $incoming !== (float) $stored;
        }
        if (preg_match('/^\d{4}-\d{2}-\d{2}/', $incoming) && preg_match('/^\d{4}-\d{2}-\d{2}/', $stored)) {
            return strtotime($incoming) !== strtotime($stored);
        }

        return true;
    }

    public function approveHsePermit(Request $request, int $id)
    {
        abort_unless(
            $request->user()->hasPermission('hse.approve'),
            403,
            'Akses ditolak: butuh izin hse.approve'
        );

        $permit = $this->scope($request, HsePermit::query(), 'hse-permits')->findOrFail($id);

        if ($permit->status !== 'PENDING') {
            throw ValidationException::withMessages([
                'status' => 'Permit hanya bisa disetujui dari status menunggu persetujuan.',
            ]);
        }

        $this->assertPermitDecision($request, $permit);

        $permit->update([
            'status' => 'APPROVED',
            'approved_by' => $request->user()->id,
            'approved_at' => now(),
            'rejection_reason' => null,
        ]);

        return response()->json($permit->fresh());
    }

    /**
     * Tenggat perbaikan hazard tidak boleh sebelum tanggal temuan; kalau
     * lolos, temuan langsung tercatat "lewat tenggat" sejak dibuat.
     */
    private function assertHazardDueDate(mixed $dueDate, mixed $foundDate): void
    {
        if (blank($dueDate)) {
            return;
        }

        try {
            $due = Carbon::parse($dueDate)->toDateString();
        } catch (\Throwable) {
            throw ValidationException::withMessages(['due_date' => 'Format due date tidak valid.']);
        }

        $found = blank($foundDate)
            ? now(self::HSE_TIMEZONE)->toDateString()
            : Carbon::parse($foundDate)->toDateString();

        if ($due < $found) {
            throw ValidationException::withMessages([
                'due_date' => 'Due date perbaikan tidak boleh sebelum tanggal temuan ('.Carbon::parse($found)->format('d/m/Y').').',
            ]);
        }
    }

    private function assertPermitDecision(Request $request, HsePermit $permit): void
    {
        $block = app(HseService::class)->permitDecisionBlock($request->user(), $permit);
        abort_if($block !== null, 403, $block ?? '');
    }

    public function rejectHsePermit(Request $request, int $id)
    {
        abort_unless(
            $request->user()->hasPermission('hse.approve'),
            403,
            'Akses ditolak: butuh izin hse.approve'
        );

        $validated = $request->validate([
            'rejection_reason' => ['required', 'string', 'max:1000'],
        ]);

        $permit = $this->scope($request, HsePermit::query(), 'hse-permits')->findOrFail($id);

        if (! in_array($permit->status, ['PENDING', 'APPROVED'], true)) {
            throw ValidationException::withMessages([
                'status' => "Permit berstatus {$permit->status} tidak bisa ditolak.",
            ]);
        }

        $this->assertPermitDecision($request, $permit);

        $permit->update([
            'status' => 'REJECTED',
            'approved_by' => null,
            'approved_at' => null,
            'rejection_reason' => $validated['rejection_reason'],
        ]);

        return response()->json($permit->fresh());
    }

    /**
     * Pilihan PIC untuk form hazard. Daftar user lengkap ada di area admin,
     * yang tidak boleh dibuka HSE; endpoint ini hanya mengembalikan identitas
     * minimum yang dibutuhkan untuk menugaskan tindakan perbaikan.
     */
    public function hsePicOptions(Request $request)
    {
        abort_unless(
            $request->user()->hasPermission('hse.write')
                || $request->user()->hasPermission('hse.approve'),
            403,
            'Akses ditolak: butuh izin hse.write atau hse.approve'
        );

        // PIC dibatasi ke anggota project bila project punya daftar anggota.
        // Email ikut dikirim supaya dua akun bernama sama bisa dibedakan.
        $projectId = $request->filled('project_id') ? (int) $request->project_id : null;
        $memberIds = $projectId
            ? ProjectMember::query()->where('project_id', $projectId)->pluck('user_id')
            : collect();

        return response()->json(
            User::query()
                ->where('is_active', true)
                ->when($memberIds->isNotEmpty(), fn ($query) => $query->whereIn('id', $memberIds))
                ->with('department:id,code,name')
                ->orderBy('name')
                ->get(['id', 'name', 'email', 'role', 'department_id'])
        );
    }

    /**
     * Daftar pilihan HSE dari master (system_parameters), dipakai form dan
     * validasi server agar keduanya selalu sama.
     */
    public function hseOptions(Request $request)
    {
        $user = $request->user();
        abort_unless(
            $user && collect(['hse.view', 'hse.write', 'hse.hazard.report', 'hse.permit.request'])
                ->some(fn ($permission) => $user->hasPermission($permission)),
            403,
            'Akses ditolak: butuh akses modul HSE.'
        );

        return response()->json(app(HseService::class)->options());
    }

    /**
     * @param  array<string, mixed>  $data
     * @param  array<string, mixed>  $current
     */
    private function assertHseCodes(string $res, array $data, array $current = []): void
    {
        $fields = [
            'hse' => ['kind' => 'log_kinds'],
            'hse-permits' => ['permit_type' => 'permit_types'],
            'hse-hazards' => ['category' => 'hazard_categories', 'severity' => 'hazard_severities'],
            'hse-tbm' => ['shift' => 'shifts'],
        ][$res] ?? [];

        if ($fields) {
            app(HseService::class)->assertCodes($data, $fields, $current);
        }
    }

    private function assertOwnPermit(Request $request, HsePermit $permit): void
    {
        $user = $request->user();
        if ($user->hasPermission('hse.write')) {
            return;
        }

        abort_unless(
            (int) $permit->created_by === (int) $user->id,
            403,
            'Akses ditolak: pemohon hanya dapat mengelola permit yang diajukannya sendiri.'
        );
    }

    /**
     * KPI HSE dihitung dari baris database, bukan konstanta. Angka nol berarti
     * memang belum ada data, bukan "zero accident" karangan.
     */
    public function hseSummary(Request $request)
    {
        $user = $request->user();
        abort_unless(
            $user && ($user->hasPermission('hse.view') || $user->hasPermission('hse.hazard.report')),
            403,
            'Akses ditolak: butuh izin hse.view atau hse.hazard.report'
        );

        $projectId = $request->filled('project_id') ? (int) $request->project_id : null;
        $withProject = function ($query) use ($projectId) {
            return $projectId
                ? $query->where($query->getModel()->getTable().'.project_id', $projectId)
                : $query;
        };

        $service = app(HseService::class);
        $service->expirePermits($projectId);

        $summary = $service->summary(
            $withProject($this->scope($request, HseHazard::query(), 'hse-hazards')),
            $withProject($this->scope($request, HsePermit::query(), 'hse-permits')),
            $withProject($this->scope($request, HseTbm::query(), 'hse-tbm')),
            $withProject($this->scope($request, HseManhour::query(), 'hse-manhours')),
            $withProject($this->scope($request, HseLog::query(), 'hse')),
        );

        return response()->json(['project_id' => $projectId, 'generated_at' => now()->toIso8601String()] + $summary);
    }

    private function nextHseNumber(string $modelClass, string $column, string $prefix): string
    {
        return app(HseService::class)->nextNumber($modelClass, $column, $prefix);
    }

    public function downloadDrawingFile(Request $request, int $id): StreamedResponse
    {
        $this->checkRead($request, 'drawings');

        // Siapa pun yang melihat drawing di daftar boleh membuka berkasnya.
        $drawing = $this->scope($request, Drawing::query(), 'drawings')->findOrFail($id);

        return $this->drawingFileResponse($drawing, 'attachment');
    }

    /**
     * Berkas ISO lewat link bertanda tangan dari laporan Excel (tanpa login, berlaku terbatas).
     * Tanda tangan dicek oleh middleware `signed:relative`.
     */
    public function signedDrawingFile(int $id): StreamedResponse
    {
        return $this->drawingFileResponse(Drawing::query()->findOrFail($id), 'inline');
    }

    /** Hanya PDF dan gambar yang dibuka di browser; jenis lain (mis. HTML, CAD) selalu diunduh. */
    private const INLINE_DRAWING_TYPES = ['pdf', 'png', 'jpg', 'jpeg', 'webp'];

    private function drawingFileResponse(Drawing $drawing, string $disposition): StreamedResponse
    {
        $scanPath = (string) ($drawing->scan_path ?? '');
        abort_if($scanPath === '' || str_contains($scanPath, '..'), 404, 'Berkas drawing tidak ditemukan.');

        $safeBase = preg_replace('/[^A-Za-z0-9._-]+/', '-', (string) ($drawing->drawing_no ?: 'drawing-'.$drawing->id));
        $ext = pathinfo($scanPath, PATHINFO_EXTENSION) ?: 'pdf';
        $fileName = trim($safeBase, '-').'.'.$ext;
        $headers = ['X-Content-Type-Options' => 'nosniff'];
        if (! in_array(strtolower($ext), self::INLINE_DRAWING_TYPES, true)) {
            $disposition = 'attachment';
        }

        if (str_starts_with($scanPath, 'drawings/') && Storage::disk('local')->exists($scanPath)) {
            return Storage::disk('local')->response($scanPath, $fileName, $headers, $disposition);
        }

        if (str_starts_with($scanPath, '/storage/drawings/')) {
            $rel = ltrim(substr($scanPath, strlen('/storage/')), '/');
            if (Storage::disk('public')->exists($rel)) {
                return Storage::disk('public')->response($rel, $fileName, $headers, $disposition);
            }
        }

        abort(404, 'Berkas drawing tidak ditemukan.');
    }

    /**
     * Kolom welding map yang diisi dari form isometrik (bagian Joint & Welding).
     */
    private const JOINT_SHEET_MAP_FIELDS = [
        'spool_no', 'joint_no', 'location', 'joint_type', 'size', 'joint_size', 'dia_inch', 'length_mm', 'thickness', 'mat_a_key', 'mat_b_key',
        'mat_a_item', 'mat_a_group', 'mat_a_category', 'mat_a_spec', 'mat_a_size', 'mat_a_sch', 'mat_a_class',
        'mat_b_item', 'mat_b_group', 'mat_b_category', 'mat_b_spec', 'mat_b_size', 'mat_b_sch', 'mat_b_class',
    ];

    /**
     * Baris Joint & Welding milik satu isometrik: welding map + data pelaksanaan joint-nya.
     */
    public function drawingJointSheet(Request $request, int $id): JsonResponse
    {
        abort_unless($request->user()->hasPermission('drawing.write'), 403, 'Akses ditolak: butuh izin drawing.write');
        $drawing = $this->scope($request, Drawing::query(), 'drawings', true)->findOrFail($id);

        return response()->json($this->jointSheetRows($drawing));
    }

    /**
     * Unduh laporan Excel satu isometrik (kop drawing, material, Joint & Welding).
     * Hak baca sama dengan data drawing itu sendiri.
     */
    public function exportDrawingExcel(Request $request, int $id, DrawingExcelExport $export): Response
    {
        $this->checkRead($request, 'drawings');
        $drawing = $this->scope($request, Drawing::query(), 'drawings')
            ->with(['project', 'pidDrawing:id,drawing_no,title,sheet,rev,scan_path', 'gaDrawing:id,drawing_no,title,sheet,rev,scan_path'])
            ->findOrFail($id);

        return response($export->build($drawing, $this->jointSheetRows($drawing)), 200, [
            'Content-Type' => 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
            'Content-Disposition' => 'attachment; filename="'.$export->fileName($drawing).'"',
            'Cache-Control' => 'no-store',
        ]);
    }

    /**
     * Laporan satu project per isometrik: tiap ISO beserta seluruh joint-nya (preview).
     * Hak baca mengikuti drawing; tiap role hanya melihat ISO yang boleh ia baca.
     * Penyaringan dilakukan di Excel (AutoFilter), bukan di server.
     */
    public function projectIsoReport(Request $request, int $id, ProjectIsoReport $report): JsonResponse
    {
        $project = $this->projectForIsoReport($request, $id);

        return response()->json(['project' => $project->only(['id', 'job_no', 'name'])] + $report->build(
            $this->scope($request, Drawing::query(), 'drawings')->where('project_id', $project->id)->where('drawing_type', 'ISOMETRIC'),
            $project->id,
            $request->getSchemeAndHttpHost(),
        ));
    }

    public function exportProjectIsoReport(Request $request, int $id, ProjectIsoReport $report, ProjectIsoExcelExport $export): Response
    {
        $project = $this->projectForIsoReport($request, $id);
        $data = $report->build(
            $this->scope($request, Drawing::query(), 'drawings')->where('project_id', $project->id)->where('drawing_type', 'ISOMETRIC'),
            $project->id,
            $request->getSchemeAndHttpHost(),
        );

        return response($export->build($project, $data), 200, [
            'Content-Type' => 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
            'Content-Disposition' => 'attachment; filename="'.$export->fileName($project).'"',
            'Cache-Control' => 'no-store',
        ]);
    }

    public function exportWeldingMap(Request $request, int $id, WeldingMapExcelExport $export): Response
    {
        $this->checkRead($request, 'welding-maps');
        $project = Project::query()->findOrFail($id);
        $query = $this->scope($request, WeldingMap::query(), 'welding-maps')->where('project_id', $id)->with('drawing');
        $filters = $request->validate([
            'drawing_id' => ['nullable', 'integer'], 'spool_no' => ['nullable', 'string', 'max:64'],
            'location' => ['nullable', 'in:Shop,Field'], 'search' => ['nullable', 'string', 'max:128'],
            'sort' => ['nullable', 'in:iso,size_asc,size_desc'],
        ]);
        foreach (['drawing_id', 'spool_no', 'location'] as $field) {
            if (! empty($filters[$field])) {
                $query->where($field, $filters[$field]);
            }
        }
        if (! empty($filters['search'])) {
            $term = $filters['search'];
            $query->where(fn (Builder $q) => $q->where('iso_drawing_no', 'like', "%{$term}%")
                ->orWhere('joint_no', 'like', "%{$term}%")->orWhere('line_no', 'like', "%{$term}%")
                ->orWhere('spool_no', 'like', "%{$term}%")->orWhere('size', 'like', "%{$term}%")
                ->orWhere('mat_a_item', 'like', "%{$term}%")->orWhere('mat_b_item', 'like', "%{$term}%")
                ->orWhere('mat_a_spec', 'like', "%{$term}%")->orWhere('mat_b_spec', 'like', "%{$term}%"));
        }
        $maps = $query->orderBy('drawing_id')->orderBy('spool_no')->orderBy('joint_no')->get();
        $sort = $filters['sort'] ?? 'iso';
        if ($sort === 'size_asc' || $sort === 'size_desc') {
            $calc = app(TdiCalculator::class);
            $dir = $sort === 'size_desc' ? -1 : 1;
            $maps = $maps->sort(function (WeldingMap $a, WeldingMap $b) use ($calc, $dir) {
                $sizesA = $calc->parseSizes($a->size);
                $sizesB = $calc->parseSizes($b->size);
                $inchA = count($sizesA) ? max($sizesA) : 0.0;
                $inchB = count($sizesB) ? max($sizesB) : 0.0;

                return (($inchA <=> $inchB) * $dir)
                    ?: strnatcasecmp((string) $a->iso_drawing_no, (string) $b->iso_drawing_no)
                    ?: strnatcasecmp((string) $a->spool_no, (string) $b->spool_no)
                    ?: strnatcasecmp((string) $a->joint_no, (string) $b->joint_no);
            })->values();
        }
        $joints = $this->canRead($request, 'joints')
            ? $this->scope($request, Joint::query(), 'joints')->where('project_id', $id)->get()
                ->keyBy(fn (Joint $joint) => $joint->drawing_id.'|'.$joint->spool_no.'|'.$joint->seq.':'.strtoupper(trim((string) $joint->joint_suffix)))
            : collect();
        $maps->each(function (WeldingMap $map) use ($joints) {
            $identity = $this->weldingMapJointIdentity($map->joint_no);
            $joint = $identity
                ? $joints->get($map->drawing_id.'|'.$map->spool_no.'|'.$identity['key'])
                : null;
            $map->setAttribute('current_status', $joint?->status);
            $map->setAttribute('current_wps', $joint?->wps);
        });

        return response($export->build($project, $maps), 200, [
            'Content-Type' => 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
            'Content-Disposition' => 'attachment; filename="'.$export->fileName($project).'"',
            'Cache-Control' => 'no-store',
        ]);
    }

    public function engineeringRates(Request $request, int $id): JsonResponse
    {
        abort_unless($request->user()->hasPermission('drawing.write'), 403);
        $project = Project::query()->findOrFail($id);
        if ($request->isMethod('put')) {
            $payload = $request->validate(['rates' => ['required', 'array', 'max:100'], 'rates.*' => ['nullable', 'numeric', 'min:0', 'max:9999999999']]);
            foreach (array_keys($payload['rates']) as $code) {
                if (! preg_match('/^ISO-[a-f0-9]{12}$/', $code)) {
                    throw ValidationException::withMessages(['rates' => 'Kode lingkup tarif tidak valid.']);
                }
            }
            DB::transaction(function () use ($project, $payload, $request) {
                $project = Project::query()->lockForUpdate()->findOrFail($project->id);
                $project->forceFill(['engineering_rates' => $payload['rates']])->save();
                $this->scope($request, Drawing::query(), 'drawings', true)->where('project_id', $project->id)->get()
                    ->each(fn (Drawing $drawing) => app(IsometricEngineeringService::class)->sync($drawing));
            });
        }

        return response()->json(['rates' => $project->fresh()->engineering_rates ?? []]);
    }

    private function projectForIsoReport(Request $request, int $id): Project
    {
        $this->checkRead($request, 'drawings');

        return Project::query()->findOrFail($id);
    }

    /**
     * Simpan seluruh baris Joint & Welding satu isometrik dalam satu transaksi.
     * Baris welding map yang tidak dikirim lagi dihapus (dengan aturan hapus yang sama
     * seperti menu Welding Map). Status joint tidak pernah diubah di sini.
     */
    public function saveDrawingJointSheet(Request $request, int $id): JsonResponse
    {
        abort_unless($request->user()->hasPermission('drawing.write'), 403, 'Akses ditolak: butuh izin drawing.write');
        $drawing = $this->scope($request, Drawing::query(), 'drawings', true)->findOrFail($id);

        $text = ['nullable', 'string', 'max:128'];
        $payload = $request->validate([
            'joints' => ['present', 'array', 'max:500'],
            'joints.*.id' => ['nullable', 'integer'],
            'joints.*.joint_id' => ['nullable', 'integer'],
            'removed_joint_ids' => ['sometimes', 'array', 'max:500'],
            'removed_joint_ids.*' => ['integer'],
            'joints.*.spool_no' => ['required', 'string', 'max:64'],
            'joints.*.joint_no' => ['required', 'string', 'max:64'],
            // Welding Joint di form kertas = lokasi pengelasan (Shop/Field).
            'joints.*.location' => ['required', 'in:Shop,Field'],
            'joints.*.joint_type' => ['required', 'string', 'max:32'],
            'joints.*.size' => ['nullable', 'string', 'max:64'],
            'joints.*.joint_size' => ['nullable', 'string', 'max:32'],
            'joints.*.dia_inch' => ['nullable', 'numeric', 'min:0'],
            'joints.*.length_mm' => ['nullable', 'numeric', 'min:0'],
            'joints.*.thickness' => ['nullable', 'string', 'max:32'],
            'joints.*.mat_a_key' => ['nullable', 'string', 'max:64'],
            'joints.*.mat_b_key' => ['nullable', 'string', 'max:64'],
            'materials' => ['sometimes', 'array', 'max:500'],
            'materials.*.key' => ['required', 'string', 'max:64', 'distinct'],
            'materials.*.bom_id' => ['nullable', 'integer', 'distinct'],
            'materials.*.material_standard_id' => ['nullable', 'integer', 'exists:material_standards,id'],
            'materials.*.component_type' => ['required', 'string', 'max:64'],
            'materials.*.material_spec' => ['required', 'string', 'max:128'],
            'materials.*.size' => ['required', 'string', 'max:32'],
            'materials.*.schedule' => ['nullable', 'string', 'max:32'],
            'materials.*.class' => ['nullable', 'string', 'max:32'],
            'materials.*.material_group' => ['nullable', 'string', 'max:64'],
            'materials.*.category' => ['nullable', 'string', 'max:64'],
            'materials.*.spool_no' => ['nullable', 'string', 'max:64'],
            'materials.*.qty' => ['nullable', 'numeric', 'min:0', 'max:99999999'],
            'materials.*.unit' => ['nullable', 'string', 'max:32'],
            'joints.*.mat_a_item' => $text, 'joints.*.mat_a_group' => $text, 'joints.*.mat_a_category' => $text,
            'joints.*.mat_a_spec' => $text, 'joints.*.mat_a_size' => $text, 'joints.*.mat_a_sch' => $text, 'joints.*.mat_a_class' => $text,
            'joints.*.mat_b_item' => $text, 'joints.*.mat_b_group' => $text, 'joints.*.mat_b_category' => $text,
            'joints.*.mat_b_spec' => $text, 'joints.*.mat_b_size' => $text, 'joints.*.mat_b_sch' => $text, 'joints.*.mat_b_class' => $text,
        ], [
            'joints.*.location.required' => 'Pilih Welding Joint (Shop atau Field).',
            'joints.*.location.in' => 'Welding Joint harus Shop atau Field.',
            'joints.*.joint_type.required' => 'Pilih Type sambungan.',
            'joints.*.spool_no.required' => 'Pilih spool.',
            'joints.*.joint_no.required' => 'Isi nomor joint.',
        ]);

        $rows = array_values($payload['joints']);
        $this->assertJointSheetUnique($rows);
        if (! array_key_exists('materials', $payload) && $drawing->material_items !== null) {
            $payload['materials'] = $drawing->material_items;
        }
        if (array_key_exists('materials', $payload)) {
            $payload['materials'] = $this->normalizeMaterialGroups($payload['materials']);
            $this->assertMaterialClasses($payload['materials']);
            $rows = app(IsometricEngineeringService::class)->resolveMaterials($rows, $payload['materials']);
            $tdiCalculator = app(TdiCalculator::class);
            $existingMaps = WeldingMap::query()->where('drawing_id', $drawing->id)->get()->keyBy('id');
            foreach ($rows as $index => &$row) {
                $sizes = array_values(array_unique(array_filter([$row['mat_a_size'] ?? null, $row['mat_b_size'] ?? null])));
                $existingMap = isset($row['id']) ? $existingMaps->get((int) $row['id']) : null;
                $existingJoint = $existingMap ? $this->jointOfWeldingMap($existingMap) : null;
                $isLocked = $existingJoint && ($existingJoint->inspections()->exists() || $this->isJointIdentityLocked($existingJoint));
                // Jangan memicu error perubahan size pada joint terkunci jika material/tipe tidak diubah user.
                if ($isLocked && $this->weldingMapMaterialUnchanged($existingMap, $row)) {
                    $row['joint_size'] = $existingMap->joint_size;
                    $row['size'] = $existingMap->size ?: implode(' x ', $sizes);
                    $row['dia_inch'] = $existingMap->dia_inch;

                    continue;
                }

                $npsOptions = $tdiCalculator->extractJointNpsOptions($row);
                $requiresManual = $tdiCalculator->needsManualJointSize($row);
                $chosenSize = trim((string) ($row['joint_size'] ?? ''));
                $chosenInch = $chosenSize !== '' ? $tdiCalculator->parseInch($chosenSize) : null;
                $chosenInOptions = $chosenInch !== null && collect($npsOptions)->contains(
                    fn (string $opt) => ($optInch = $tdiCalculator->parseInch($opt)) !== null && abs($optInch - $chosenInch) <= 0.0001
                );

                if ($requiresManual) {
                    if ($chosenSize === '') {
                        throw ValidationException::withMessages([
                            "joints.{$index}.joint_size" => 'Item memiliki 2 ukuran atau lebih; wajib pilih Ukuran Joint (NPS) yang disambung.',
                        ]);
                    }
                    if (! $chosenInOptions) {
                        throw ValidationException::withMessages([
                            "joints.{$index}.joint_size" => 'Ukuran Joint (NPS) harus dipilih dari ukuran Material A atau Material B.',
                        ]);
                    }
                } elseif ((! $chosenInOptions || $chosenSize === '') && count($npsOptions) === 1) {
                    $chosenSize = $npsOptions[0];
                }

                $row['joint_size'] = $chosenSize !== '' ? $chosenSize : null;
                $row['size'] = $chosenSize !== '' ? $chosenSize : implode(' x ', $sizes);
                $row['dia_inch'] = $tdiCalculator->calculateJointDiaInch($row);
            }
            unset($row);
        }
        $this->assertFlangeClasses($rows);

        DB::transaction(function () use ($drawing, $rows, $payload) {
            $drawing = Drawing::query()->lockForUpdate()->findOrFail($drawing->id);
            if (array_key_exists('materials', $payload)) {
                $drawing->forceFill(['material_items' => $payload['materials'], 'fitup_specs' => $payload['materials']])->save();
            }
            $existing = WeldingMap::query()->where('drawing_id', $drawing->id)->get()->keyBy('id');
            $keptIds = collect($rows)->pluck('id')->filter()->map(fn ($value) => (int) $value);

            foreach ($keptIds as $index => $mapId) {
                if (! $existing->has($mapId)) {
                    throw ValidationException::withMessages([
                        "joints.{$index}.joint_no" => 'Baris joint ini bukan milik drawing ini. Muat ulang form.',
                    ]);
                }
            }

            // Hapus dulu supaya nomor joint yang dibebaskan bisa dipakai baris baru.
            foreach ($existing->except($keptIds->all()) as $map) {
                $this->deleteJointOfWeldingMap($map);
                $map->delete();
            }
            $this->adoptUnmappedJoints($drawing, $rows, $payload['removed_joint_ids'] ?? []);

            foreach ($rows as $index => $row) {
                try {
                    $this->saveJointSheetRow($drawing, $row, isset($row['id']) ? $existing->get((int) $row['id']) : null);
                } catch (ValidationException $exception) {
                    throw ValidationException::withMessages(collect($exception->errors())
                        ->mapWithKeys(fn (array $messages, string $field) => ["joints.{$index}.{$field}" => $messages])
                        ->all());
                }
            }
            $this->syncDrawingTotals($drawing);
            app(IsometricEngineeringService::class)->sync($drawing->fresh());
        });

        return response()->json($this->jointSheetRows($drawing->fresh()));
    }

    /**
     * Total spool, joint, dan dia-inch drawing selalu mengikuti joint yang ada (tidak ada lagi
     * estimasi manual); spool_data ikut diisi per spool untuk layar yang membacanya.
     */
    private function syncDrawingTotals(Drawing $drawing): void
    {
        $perSpool = [];
        foreach (WeldingMap::query()->where('drawing_id', $drawing->id)->pluck('spool_no') as $spool) {
            $perSpool[trim((string) $spool)] = ($perSpool[trim((string) $spool)] ?? 0) + 1;
        }
        unset($perSpool['']);
        uksort($perSpool, 'strnatcasecmp');
        $totals = app(IsometricDetailData::class)->build([], WeldingMap::query()->where('drawing_id', $drawing->id)->get(['spool_no', 'dia_inch']));

        $drawing->forceFill([
            'spool_data' => array_map(fn (string $spool, int $count) => ['spool_no' => $spool, 'joints_count' => $count], array_keys($perSpool), $perSpool),
            'total_spools' => $totals['spools'],
            'total_joints' => $totals['joints'],
            'total_dia_inch' => $totals['dia_inch'],
        ])->save();
    }

    /**
     * Hitung ulang total semua drawing dari joint nyata. Dipakai migrasi pembersihan
     * angka estimasi lama (drawing yang form isometriknya belum pernah disimpan ulang).
     */
    public function syncAllDrawingTotals(): void
    {
        Drawing::query()->orderBy('id')->each(fn (Drawing $drawing) => $this->syncDrawingTotals($drawing));
    }

    /**
     * Joint atau welding map berubah di luar form isometrik (Fabrication, Welding Map, hapus):
     * total spool/joint/dia-inch drawing pemiliknya dihitung ulang dari data nyata, supaya
     * Engineering, QA-QC, dan laporan project menampilkan angka yang sama.
     *
     * @param  list<int>  $drawingIds
     */
    private function syncDrawingTotalsByIds(array $drawingIds): void
    {
        $ids = array_values(array_unique(array_filter($drawingIds)));
        if ($ids === []) {
            return;
        }

        Drawing::query()->whereIn('id', $ids)->get()
            ->each(fn (Drawing $drawing) => $this->syncDrawingTotals($drawing));
    }

    /**
     * Drawing pemilik joint atau welding map: lewat drawing_id, atau nomor drawing dalam project
     * (joint lama tanpa project mengikuti semua drawing bernomor sama).
     *
     * @return list<int>
     */
    private function drawingIdsOfJointRecord(Model $record): array
    {
        if ($record instanceof WeldingMap) {
            if ($record->drawing_id) {
                return [(int) $record->drawing_id];
            }
            [$drawingNo, $projectId] = [$record->iso_drawing_no, $record->project_id];
        } elseif ($record instanceof Joint) {
            if ($record->drawing_id) {
                return [(int) $record->drawing_id];
            }
            [$drawingNo, $projectId] = [$record->drawing_no, $record->project_id];
        } else {
            return [];
        }

        if (blank($drawingNo)) {
            return [];
        }

        return Drawing::query()
            ->where('drawing_no', $drawingNo)
            ->when($projectId, fn (Builder $query) => $query->where('project_id', $projectId))
            ->pluck('id')
            ->map(fn ($id) => (int) $id)
            ->all();
    }

    /** Item material Flange dan Valve punya Class (master flange_class) di samping Schedule. */
    public static function hasClassItem(?string $item): bool
    {
        $item = strtolower((string) $item);

        return str_contains($item, 'flange') || str_contains($item, 'valve');
    }

    /**
     * Class hanya untuk item Flange/Valve di daftar material ISO dan harus ada di master.
     *
     * @param  array<int, array<string, mixed>>  $materials
     */
    private function assertMaterialClasses(array &$materials): void
    {
        $classes = SystemParameter::query()->where('category', 'flange_class')->where('is_active', true)->pluck('name')
            ->map(fn ($name) => strtolower(trim((string) $name)))->flip();
        $errors = [];
        foreach ($materials as $index => $material) {
            if (! self::hasClassItem($material['component_type'] ?? null)) {
                $materials[$index]['class'] = null;

                continue;
            }
            $value = trim((string) ($material['class'] ?? ''));
            if ($value !== '' && ! $classes->has(strtolower($value))) {
                $errors["materials.{$index}.class"] = "Class {$value} tidak ada di Master Parameter > Class Flange / Valve.";
            }
        }
        if ($errors !== []) {
            throw ValidationException::withMessages($errors);
        }
    }

    /**
     * Class hanya untuk item Flange/Valve dan harus ada di master; item lain Class-nya dikosongkan.
     *
     * @param  array<int, array<string, mixed>>  $rows
     */
    private function assertFlangeClasses(array &$rows): void
    {
        $classes = SystemParameter::query()->where('category', 'flange_class')->where('is_active', true)->pluck('name')
            ->map(fn ($name) => strtolower(trim((string) $name)))->flip();
        $errors = [];
        foreach ($rows as $index => $row) {
            foreach (['a', 'b'] as $side) {
                if (! self::hasClassItem($row["mat_{$side}_item"] ?? null)) {
                    $rows[$index]["mat_{$side}_class"] = null;

                    continue;
                }
                $value = trim((string) ($row["mat_{$side}_class"] ?? ''));
                if ($value !== '' && ! $classes->has(strtolower($value))) {
                    $errors["joints.{$index}.mat_{$side}_class"] = "Class {$value} tidak ada di Master Parameter > Class Flange / Valve.";
                }
            }
        }
        if ($errors !== []) {
            throw ValidationException::withMessages($errors);
        }
    }

    /**
     * Joint tanpa welding map yang tampil di form. Yang dihapus pengguna (removed_joint_ids)
     * ikut dihapus bila belum dikerjakan; yang disimpan menyesuaikan spool/nomor dan project-nya
     * supaya welding map baru menempel ke joint yang sama, bukan membuat joint ganda. Joint yang
     * tidak disebut sama sekali (mis. dibuat Fabrication setelah form dibuka) dibiarkan.
     *
     * @param  array<int, array<string, mixed>>  $rows
     * @param  array<int, int>  $removedIds
     */
    private function adoptUnmappedJoints(Drawing $drawing, array $rows, array $removedIds): void
    {
        $kept = collect($rows)
            ->filter(fn (array $row) => empty($row['id']) && ! empty($row['joint_id']))
            ->keyBy(fn (array $row) => (int) $row['joint_id']);

        foreach ($this->unmappedJointsOfDrawing($drawing) as $joint) {
            $locked = $joint->inspections()->exists() || $this->isJointIdentityLocked($joint);
            $label = $this->formatJointNo($joint->seq, $joint->joint_suffix) ?: "#{$joint->id}";
            $row = $kept->get($joint->id);

            if (! $row && ! in_array($joint->id, array_map('intval', $removedIds), true)) {
                continue;
            }
            if (! $row) {
                if ($locked || ! $this->isJointDeletable($joint)) {
                    throw ValidationException::withMessages([
                        'joints' => "Joint {$joint->spool_no} {$label} sudah dikerjakan di lapangan ({$joint->status}); tidak bisa dihapus dari drawing.",
                    ]);
                }
                $joint->delete();

                continue;
            }

            $updates = [];
            if ($joint->project_id === null && $drawing->project_id) {
                $updates['project_id'] = $drawing->project_id;
            }
            $identity = $this->weldingMapJointIdentity($row['joint_no'] ?? null);
            $seq = $identity['seq'] ?? null;
            $suffix = $identity['suffix'] ?? '';
            if (trim((string) $row['spool_no']) !== trim((string) $joint->spool_no)
                || $seq !== $joint->seq
                || $suffix !== strtoupper(trim((string) $joint->joint_suffix))) {
                if ($locked) {
                    throw ValidationException::withMessages([
                        'joints' => "Joint {$joint->spool_no} {$label} sudah diinspeksi atau diuji; spool dan nomornya tidak bisa diubah.",
                    ]);
                }
                $updates += ['spool_no' => trim((string) $row['spool_no']), 'seq' => $seq, 'joint_suffix' => $suffix];
            }
            if ($updates !== []) {
                $joint->update($updates);
            }
        }
    }

    /**
     * @param  array<int, array<string, mixed>>  $rows
     */
    private function assertJointSheetUnique(array $rows): void
    {
        $seen = [];

        foreach ($rows as $index => $row) {
            $identity = $this->weldingMapJointIdentity($row['joint_no'] ?? null);
            if ($identity === null) {
                throw ValidationException::withMessages([
                    "joints.{$index}.joint_no" => 'Nomor joint harus memuat angka, misalnya J-01.',
                ]);
            }

            $key = strtoupper(trim((string) $row['spool_no'])).'|'.$identity['key'];
            if (isset($seen[$key])) {
                throw ValidationException::withMessages([
                    "joints.{$index}.joint_no" => "Joint {$row['joint_no']} ganda pada spool {$row['spool_no']}.",
                ]);
            }
            $seen[$key] = true;
        }
    }

    /**
     * @param  array<string, mixed>  $row
     */
    private function saveJointSheetRow(Drawing $drawing, array $row, ?WeldingMap $map): void
    {
        $mapData = array_intersect_key($row, array_flip(self::JOINT_SHEET_MAP_FIELDS)) + [
            'project_id' => $drawing->project_id,
            'drawing_id' => $drawing->id,
            'iso_drawing_no' => $drawing->drawing_no,
            'line_no' => $drawing->line_no,
            'sheet' => $drawing->sheet ?: 'Sheet 1 of 1',
        ];
        // Kolom NOT NULL di welding_maps: size diturunkan dari size material A/B.
        $sizes = array_values(array_unique(array_filter([$mapData['mat_a_size'] ?? null, $mapData['mat_b_size'] ?? null])));
        $mapData['size'] = ($mapData['size'] ?? '') ?: implode(' x ', $sizes);
        $mapData['dia_inch'] = $mapData['dia_inch'] ?? 0;

        $this->assertWeldingMapJointAvailable($mapData, $map);

        if ($map) {
            $before = clone $map;
            $map->update($mapData);
            $this->syncWeldingMapToJoint($map->fresh(), $before);
        } else {
            $map = WeldingMap::create($mapData + [
                'status' => 'PLANNED',
                // Default kolom 'WPS-01' adalah tebakan; WPS diisi di menu Welding Map.
                // Welding map baru untuk joint yang sudah ada memakai WPS joint itu.
                'wps_no' => (string) ($this->jointOfWeldingMap(new WeldingMap($mapData))?->wps ?? ''),
                'department_id' => $drawing->department_id,
            ]);
            $this->syncWeldingMapToJoint($map);
        }
    }

    /**
     * @return array<int, array<string, mixed>>
     */
    private function jointSheetRows(Drawing $drawing): array
    {
        $date = fn ($value) => $value instanceof \DateTimeInterface ? $value->format('Y-m-d') : ($value ? substr((string) $value, 0, 10) : null);
        $fieldData = fn (?Joint $joint): array => [
            'joint_id' => $joint?->id,
            'joint_status' => $joint?->status,
            'joint_locked' => $joint ? ($joint->inspections()->exists() || $this->isJointIdentityLocked($joint)) : false,
            'joint_deletable' => ! $joint || $this->isJointDeletable($joint),
            'fit_date' => $date($joint?->fit_date),
            'weld_date' => $date($joint?->weld_date),
            'welding_process' => $joint?->welding_process,
            'welder' => $joint?->welder,
            'fitup_qc_status' => $joint?->fitup_qc_status,
            'fitup_qc_note' => $joint?->fitup_qc_note,
            'fitup_approved' => $joint ? $this->isFitupApproved($joint) : false,
        ];

        $mapped = WeldingMap::query()
            ->where('drawing_id', $drawing->id)
            ->get()
            ->map(fn (WeldingMap $map): array => array_merge(
                ['id' => $map->id],
                $map->only(self::JOINT_SHEET_MAP_FIELDS),
                $fieldData($this->jointOfWeldingMap($map)),
            ));

        // Joint tanpa welding map ikut tampil agar form sama dengan detail dan laporan;
        // welding map-nya dibuat saat drawing disimpan.
        $unmapped = $this->unmappedJointsOfDrawing($drawing)->map(function (Joint $joint) use ($fieldData): array {
            $size = $joint->size_in !== null ? rtrim(rtrim(number_format((float) $joint->size_in, 3, '.', ''), '0'), '.').'"' : null;
            $location = ucfirst(strtolower((string) $joint->shop_field));

            return array_merge(
                ['id' => null],
                array_fill_keys(self::JOINT_SHEET_MAP_FIELDS, null),
                [
                    'spool_no' => $joint->spool_no,
                    'joint_no' => $this->formatJointNo($joint->seq, $joint->joint_suffix),
                    'location' => in_array($location, ['Shop', 'Field'], true) ? $location : null,
                    'joint_type' => $joint->joint_type,
                    'dia_inch' => $joint->size_in,
                    'mat_a_item' => $joint->item_a, 'mat_a_spec' => $joint->spec_a, 'mat_a_size' => $size,
                    'mat_b_item' => $joint->item_b, 'mat_b_spec' => $joint->spec_b, 'mat_b_size' => $size,
                ],
                $fieldData($joint),
            );
        });

        return $mapped->concat($unmapped)
            ->sortBy(function (array $row): string {
                $id = $this->weldingMapJointIdentity($row['joint_no'] ?? null);

                return sprintf('%s|%06d|%s', $row['spool_no'], $id['seq'] ?? 0, $id['suffix'] ?? '');
            }, SORT_NATURAL)
            ->values()
            ->all();
    }

    /**
     * Urutan status joint untuk ringkasan progres isometrik (lihat jointTransitionMap).
     */
    private const JOINT_STATUS_RANK = [
        'PLANNED' => 0, 'RECEIVED' => 1, 'ISSUED' => 2, 'FITUP_OK' => 3, 'WELDED' => 4,
        'VISUAL_OK' => 5, 'NDT_OK' => 6, 'TESTED' => 7, 'REINSTATED' => 8,
    ];

    /**
     * Detail lengkap satu isometrik untuk modal Engineering: line service,
     * welding map, progres joint, BOM, riwayat dokumen, dan test package.
     * Bagian yang tidak boleh dibaca user bernilai null, tidak pernah 403.
     */
    public function drawingDetail(Request $request, int $id): JsonResponse
    {
        $this->checkRead($request, 'drawings');

        $drawing = $this->scope($request, Drawing::query(), 'drawings')
            ->with(['project', 'pidDrawing:id,drawing_no,title,sheet,rev,scan_path', 'gaDrawing:id,drawing_no,title,sheet,rev,scan_path'])
            ->findOrFail($id);
        $projectId = $drawing->project_id;

        // Joint lama tanpa project_id mengikuti isometric-nya (sama dengan index /joints).
        $jointsOfDrawing = fn (Builder $query): Builder => $this->whereJointOfDrawing($query, $drawing);

        $lineService = null;
        if ($drawing->line_no && $this->canRead($request, 'line-services')) {
            $lineService = $this->scope($request, LineService::query(), 'line-services')
                ->where('line_no', $drawing->line_no)
                ->where(fn (Builder $q) => $q->where('project_id', $projectId)->orWhereNull('project_id'))
                ->orderByRaw('project_id IS NULL')
                ->first(['line_no', 'service_name', 'fluid_code', 'piping_class', 'design_press', 'design_temp',
                    'operating_press', 'operating_temp', 'test_press', 'test_medium', 'insulation']);
        }

        $weldingMap = $this->canRead($request, 'welding-maps')
            ? $this->scope($request, WeldingMap::query(), 'welding-maps')
                ->where('drawing_id', $drawing->id)
                ->orderBy('spool_no')->orderBy('joint_no')
                ->get(['id', 'spool_no', 'joint_no', 'joint_type', 'size', 'dia_inch', 'thickness', 'length_mm',
                    'location', 'wps_no', 'mat_a_item', 'mat_a_spec', 'mat_a_size', 'mat_a_sch', 'mat_a_class', 'mat_b_item', 'mat_b_spec', 'mat_b_size', 'mat_b_sch', 'mat_b_class', 'status'])
            : null;

        $joints = null;
        $progress = null;
        if ($this->canRead($request, 'joints')) {
            $joints = $jointsOfDrawing($this->scope($request, Joint::query(), 'joints'))
                ->with(['inspections' => fn ($q) => $q->select(['id', 'joint_id', 'kind', 'result', 'defect_type', 'report_no', 'insp_date'])->orderBy('insp_date')])
                ->orderBy('spool_no')->orderBy('seq')->orderBy('joint_suffix')
                ->get(['id', 'project_id', 'line_no', 'spool_no', 'seq', 'joint_suffix', 'joint_type', 'shop_field', 'erection_type', 'size_in',
                    'welder', 'wps', 'fit_date', 'weld_date', 'status', 'repair_no', 'repair_status', 'repair_defect', 'ndt_selected']);
            $extents = $this->ndtSampling->extentMap([$projectId]);
            $joints->each(fn (Joint $joint) => $joint->setAttribute('ndt_required', $this->ndtSampling->isRequired($joint, $extents)));
            $progress = $this->drawingJointProgress($joints);
        }

        $bom = $this->canRead($request, 'bill-of-materials')
            ? $this->scope($request, BillOfMaterial::query(), 'bill-of-materials')
                ->where('drawing_id', $drawing->id)
                ->orderBy('spool_no')->orderBy('item_no')
                ->get(['id', 'spool_no', 'item_no', 'component_type', 'description', 'size', 'rating_sch', 'class',
                    'material_spec', 'qty', 'unit', 'tag_number', 'source', 'needs_review'])
            : null;

        $documents = $this->canRead($request, 'document-controls')
            ? $this->scope($request, DocumentControl::query(), 'document-controls')
                ->where(fn (Builder $q) => $q->where('drawing_id', $drawing->id)
                    ->orWhere(fn (Builder $legacy) => $legacy->whereNull('drawing_id')
                        ->where('drawing_no', $drawing->drawing_no)->where('project_id', $projectId)))
                ->orderByDesc('issued_date')->orderByDesc('id')
                ->get(['id', 'document_no', 'title', 'rev_no', 'status_doc', 'incoming_date', 'issued_date',
                    'distributed_to', 'receiver_name', 'transmittal_no', 'remarks'])
            : null;

        $testPackages = $this->canRead($request, 'test-packages')
            ? $this->scope($request, TestPackage::query(), 'test-packages')
                ->whereHas('joints', $jointsOfDrawing)
                ->withCount(['joints as drawing_joints_count' => $jointsOfDrawing])
                ->orderBy('pkg_no')
                ->get(['id', 'pkg_no', 'system_name', 'line_no', 'test_kind', 'test_pressure_bar', 'schedule_date', 'status'])
            : null;

        $materials = $drawing->material_items ?? $drawing->fitup_specs ?? [];
        $isoMaps = WeldingMap::query()->where('drawing_id', $drawing->id)->get(['spool_no', 'dia_inch']);
        $isoSummary = app(IsometricDetailData::class)->build($materials, $isoMaps);

        return response()->json([
            'iso_materials' => $materials,
            'iso_actual' => $isoSummary,
            'drawing' => $drawing,
            'line_service' => $lineService,
            'welding_map' => $weldingMap,
            'joints' => $joints,
            'progress' => $progress,
            'actual' => $this->drawingActualTotals($drawing),
            'bom' => $bom,
            'documents' => $documents,
            'test_packages' => $testPackages,
        ]);
    }

    /**
     * @return array{total: int, fitup: int, welded: int, visual: int, ndt: int, ndt_required: int, tested: int, repair_open: int}
     */
    private function drawingJointProgress(Collection $joints): array
    {
        $progress = ['total' => $joints->count(), 'fitup' => 0, 'welded' => 0, 'visual' => 0,
            'ndt' => 0, 'ndt_required' => 0, 'tested' => 0, 'repair_open' => 0];

        foreach ($joints as $joint) {
            $status = strtoupper((string) $joint->status);
            $isBolted = strtoupper((string) $joint->joint_type) === 'BOLTED';
            // Joint REPAIR sudah pernah fit-up dan dilas; dihitung di dua tahap itu.
            $rank = $status === 'REPAIR' ? 4 : (self::JOINT_STATUS_RANK[$status] ?? 0);

            $progress['fitup'] += $rank >= 3 ? 1 : 0;
            $progress['welded'] += ! $isBolted && $rank >= 4 ? 1 : 0;
            $progress['visual'] += $rank >= 5 ? 1 : 0;
            // Wajib NDT mengikuti D-8 (persen per line + sampel), dihitung di drawingDetail().
            if ($joint->ndt_required) {
                $progress['ndt_required']++;
                $progress['ndt'] += $rank >= 6 ? 1 : 0;
            }
            $progress['tested'] += $rank >= 7 ? 1 : 0;
            $progress['repair_open'] += $status === 'REPAIR' ? 1 : 0;
        }

        return $progress;
    }

    /**
     * Foto dan lampiran HSE disimpan privat; berkas lama di disk publik tetap
     * bisa dibuka lewat jalur ini.
     */
    public function downloadHseFile(Request $request, string $res, int $id, string $field): StreamedResponse
    {
        abort_unless(in_array($field, self::HSE_FILE_FIELDS[$res] ?? [], true), 404, 'Berkas HSE tidak dikenal.');
        $this->checkRead($request, $res);

        [$model] = $this->resolve($res);
        $record = $this->scope($request, $model::query(), $res)->findOrFail($id);
        $path = (string) $record->{$field};
        $disk = 'local';

        if (str_starts_with($path, '/storage/hse/')) {
            $path = substr($path, strlen('/storage/'));
            $disk = 'public';
        }

        abort_unless(
            str_starts_with($path, 'hse/') && ! str_contains($path, '..') && Storage::disk($disk)->exists($path),
            404,
            'Berkas HSE tidak ditemukan.'
        );

        $extension = strtolower(pathinfo($path, PATHINFO_EXTENSION));
        $mime = [
            'pdf' => 'application/pdf', 'png' => 'image/png', 'webp' => 'image/webp',
            'jpg' => 'image/jpeg', 'jpeg' => 'image/jpeg',
        ][$extension] ?? 'application/octet-stream';

        return Storage::disk($disk)->download($path, "{$res}-{$id}-{$field}.{$extension}", [
            'Content-Type' => $mime,
            'X-Content-Type-Options' => 'nosniff',
        ]);
    }

    private function storeDrawingUpload(Request $request): string
    {
        $request->validate([
            'file' => ['required', 'file', 'max:20480'],
        ]);

        $file = $request->file('file');
        $ext = strtolower((string) $file->getClientOriginalExtension());
        $allowedExt = ['pdf', 'dwg', 'dxf', 'png', 'jpg', 'jpeg', 'webp', 'xlsx', 'xls', 'docx', 'doc', 'zip'];
        $forbiddenExt = ['php', 'phtml', 'phar', 'html', 'htm', 'svg', 'js', 'mjs', 'exe', 'bat', 'cmd', 'sh', 'asp', 'aspx', 'jsp', 'cgi'];

        if ($ext === '' || in_array($ext, $forbiddenExt, true) || ! in_array($ext, $allowedExt, true)) {
            throw ValidationException::withMessages([
                'file' => 'Format berkas tidak diizinkan. Gunakan PDF, DWG, DXF, PNG, JPG, WEBP, XLS/XLSX, DOC/DOCX, atau ZIP.',
            ]);
        }

        $mime = strtolower((string) $file->getMimeType());
        $blockedMimes = [
            'text/html',
            'application/xhtml+xml',
            'image/svg+xml',
            'text/x-php',
            'application/x-php',
            'application/x-httpd-php',
            'application/javascript',
            'text/javascript',
            'application/x-msdownload',
            'application/x-sh',
        ];
        if (in_array($mime, $blockedMimes, true)) {
            throw ValidationException::withMessages([
                'file' => 'Tipe MIME berkas terdeteksi berbahaya dan ditolak.',
            ]);
        }

        $strictMimes = [
            'pdf' => ['application/pdf'],
            'png' => ['image/png'],
            'jpg' => ['image/jpeg'],
            'jpeg' => ['image/jpeg'],
            'webp' => ['image/webp'],
        ];
        if (isset($strictMimes[$ext]) && ! in_array($mime, $strictMimes[$ext], true)) {
            throw ValidationException::withMessages([
                'file' => 'Isi berkas tidak sesuai dengan ekstensi .'.$ext.'.',
            ]);
        }

        $safeName = Str::uuid()->toString().'.'.$ext;

        return app(AttachmentStorageService::class)->storeCompressed(
            $file,
            'drawings',
            'local',
            $safeName,
            $ext,
        )['path'];
    }

    /**
     * Nama asli berkas hanya untuk ditampilkan; tidak pernah dipakai sebagai path.
     */
    private function drawingUploadOriginalName(Request $request): ?string
    {
        $name = trim(basename((string) $request->file('file')?->getClientOriginalName()));
        $name = preg_replace('/[\x00-\x1F\x7F]+/u', '', $name) ?? '';

        return $name === '' ? null : Str::limit($name, 250, '');
    }

    private function storeHseUpload(Request $request, array $data, string $fileField, string $column): array
    {
        // Lokasi berkas hanya ditentukan server, tidak pernah dari input klien.
        unset($data[$fileField], $data[$column]);

        if ($request->hasFile($fileField)) {
            $request->validate([
                $fileField => ['file', 'max:10240', 'mimes:pdf,jpg,jpeg,png,webp'],
            ]);
            $file = $request->file($fileField);
            // Ekstensi mengikuti isi berkas, bukan nama yang dikirim pengguna.
            $ext = [
                'application/pdf' => 'pdf', 'image/jpeg' => 'jpg', 'image/png' => 'png', 'image/webp' => 'webp',
            ][$file->getMimeType()] ?? throw ValidationException::withMessages([
                $fileField => 'Berkas harus berupa PDF, JPG, PNG, atau WEBP.',
            ]);
            $data[$column] = app(AttachmentStorageService::class)->storeCompressed(
                $file,
                'hse/'.now()->format('Y/m'),
                'local',
                Str::uuid()->toString().'.'.$ext,
                $ext,
            )['path'];
        }

        return $data;
    }

    /**
     * Man-hours adalah angka KPI, jadi nilainya harus wajar dan tidak boleh
     * dobel. Tanpa penjagaan ini satu baris bisa dikirim berkali-kali dan
     * "safe man-hours" naik tanpa ada pekerjaan tambahan.
     */
    private function assertManhourSane(array $data, int $projectId, ?int $ignoreId = null): void
    {
        $workers = (int) ($data['worker_count'] ?? 0);
        $hours = (float) ($data['work_hours'] ?? 0);

        if ($workers < 1 || $workers > 5000) {
            throw ValidationException::withMessages([
                'worker_count' => 'Jumlah pekerja harus antara 1 dan 5.000 orang.',
            ]);
        }

        if ($hours <= 0 || $hours > 24) {
            throw ValidationException::withMessages([
                'work_hours' => 'Jam kerja per orang harus lebih dari 0 dan maksimal 24 jam per hari.',
            ]);
        }

        $date = substr((string) ($data['work_date'] ?? ''), 0, 10);
        if ($date === '') {
            throw ValidationException::withMessages([
                'work_date' => 'Tanggal kerja wajib diisi.',
            ]);
        }

        $area = trim((string) ($data['area'] ?? ''));
        $contractor = trim((string) ($data['contractor'] ?? ''));

        $duplicate = HseManhour::query()
            ->where('project_id', $projectId)
            ->whereDate('work_date', $date)
            ->whereRaw("TRIM(COALESCE(area, '')) = ?", [$area])
            ->whereRaw("TRIM(COALESCE(contractor, '')) = ?", [$contractor])
            ->when($ignoreId, fn ($query) => $query->whereKeyNot($ignoreId))
            ->first();

        if ($duplicate) {
            throw ValidationException::withMessages([
                'work_date' => "Sudah ada man-hours untuk tanggal, area, dan kontraktor yang sama (baris #{$duplicate->id}). "
                    .'Ubah baris itu, atau bedakan area/kontraktor bila memang pekerjaannya terpisah.',
            ]);
        }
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
        $existingRows = BillOfMaterial::where('drawing_id', $drawing->id)->get();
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

            // Baris hasil generate memakai nama lebih rinci ('Elbow 90 LR') dan
            // format ukuran berbeda, jadi dicocokkan setelah dinormalisasi.
            $existing = $existingRows->first(function (BillOfMaterial $bom) use ($compType, $size, $schedule): bool {
                $sameComponent = stripos((string) $bom->component_type, $compType) !== false
                    || ($bom->component_type && stripos($compType, (string) $bom->component_type) !== false);
                $bomSchedule = PipeSchedule::normalizeSchedule($bom->rating_sch) ?? strtoupper(trim((string) $bom->rating_sch));
                $specSchedule = PipeSchedule::normalizeSchedule($schedule) ?? strtoupper($schedule);

                return $sameComponent
                    && MaterialText::sizeMatches($bom->size, $size)
                    && ($bomSchedule === $specSchedule || $bomSchedule === '' || $specSchedule === '');
            });

            if ($existing) {
                // Perbarui jika ada perubahan spesifikasi material
                if ($materialSpec && empty($existing->material_spec)) {
                    $existing->update(['material_spec' => $materialSpec]);
                }

                continue;
            }

            $itemNo++;
            $qty = ! empty($spec['qty']) ? (float) $spec['qty'] : (stripos($compType, 'pipe') !== false ? 6.0 : 1.0);
            $unit = ! empty($spec['unit']) ? $spec['unit'] : (stripos($compType, 'pipe') !== false ? 'meter' : 'pcs');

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
                'size' => MaterialText::bomSize($size),
                'rating_sch' => mb_substr($schedule, 0, 32),
                'material_spec' => $materialSpec ?: ($matchedStd?->specification ?? 'ASTM A106 Gr. B'),
                'qty' => $qty,
                'unit' => MaterialText::unit($unit),
                'unit_price' => $unitPrice,
                'total_price' => round($qty * $unitPrice, 2),
                'tag_number' => $spec['tag_number'] ?? null,
                'department_id' => $drawing->department_id,
                'source' => 'FITUP_AUTO',
            ];

            $bomData = PipeSchedule::enrichBom($bomData);
            $bomData = FittingStandard::enrichBom($bomData);

            $existingRows->push(BillOfMaterial::create($bomData));
        }
    }

    public function destroy(Request $request, string $res, int $id)
    {
        $this->checkWrite($request, $res, 'delete');
        [$model] = $this->resolve($res);

        $obj = $this->scope($request, $model::query(), $res, true)->findOrFail($id);

        if ($res === 'projects') {
            $this->assertProjectEmpty($obj);
        }

        if ($res === 'joints') {
            $this->assertJointDeletable($obj);
        }

        if ($res === 'drawings') {
            $this->assertDrawingDeletable($obj);
        }
        if ($res === 'bill-of-materials' && $obj->iso_material_key) {
            throw ValidationException::withMessages(['drawing' => 'Hapus material melalui Isometric pemiliknya.']);
        }
        if ($res === 'engineering-boqs' && $obj->source === 'ISO') {
            throw ValidationException::withMessages(['drawing' => 'Volume BOQ mengikuti Isometric dan tidak bisa dihapus terpisah.']);
        }

        if ($res === 'inspections') {
            return $this->destroyInspection($obj);
        }

        if ($res === 'hse-permits') {
            if (in_array($obj->status, ['APPROVED', 'EXPIRED', 'CLOSED'], true)) {
                throw ValidationException::withMessages([
                    'status' => 'Permit yang sudah disetujui atau ditutup tidak bisa dihapus.',
                ]);
            }
            $this->assertOwnPermit($request, $obj);
        }

        if ($res === 'hse-hazards' && $obj->status === 'CLOSED') {
            throw ValidationException::withMessages([
                'status' => 'Temuan yang sudah diverifikasi dan ditutup tidak bisa dihapus. Buka kembali bila perlu dikoreksi.',
            ]);
        }

        if ($res === 'welding-maps') {
            DB::transaction(function () use ($obj) {
                $drawingIds = $this->drawingIdsOfJointRecord($obj);
                $this->deleteJointOfWeldingMap($obj);
                $obj->delete();
                $this->syncDrawingTotalsByIds($drawingIds);
            });

            return response()->json(['message' => 'OK']);
        }

        if ($res === 'material-issuings') {
            $this->materialFlow->cancelIssuing($obj, $request->user());

            return response()->json(['message' => 'OK']);
        }

        if ($res === 'bill-of-materials' && $obj->activeIssuings()->exists()) {
            throw ValidationException::withMessages([
                'bom' => 'BOM sudah dipakai pada pengeluaran material; tidak bisa dihapus.',
            ]);
        }

        if ($res === 'engineering-boqs' && $obj->status === 'APPROVED') {
            throw ValidationException::withMessages([
                'status' => 'BOQ yang sudah APPROVED tidak bisa dihapus. Ubah statusnya ke ESTIMATED dulu.',
            ]);
        }

        if ($res === 'material-inspections') {
            $stock = $obj->receiving?->storing;

            if ($stock && $stock->status !== 'VOID') {
                throw ValidationException::withMessages([
                    'inspection' => 'Laporan inspeksi sudah membuat stok; batalkan stok terlebih dahulu.',
                ]);
            }

            // Tanpa laporan terakhir, penerimaan kembali menunggu inspeksi.
            $isLatest = ! $obj->receiving?->inspections()->where('id', '>', $obj->id)->exists();
            if ($isLatest && in_array($obj->receiving?->status, ['HOLD', 'REJECTED'], true)) {
                DB::transaction(function () use ($obj) {
                    $obj->receiving->update(['status' => 'REQUESTED']);
                    $obj->delete();
                });

                return response()->json(['message' => 'OK']);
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
            abort_unless(
                $request->user()->hasPermission('stock.opening'),
                403,
                'Penghapusan stok manual hanya untuk pengguna dengan izin Input Stok Awal.'
            );

            if ($obj->receiving_id || $obj->issuings()->exists()
                || MaterialAdjustment::query()->where('material_storing_id', $obj->id)->exists()
                || MaterialReturn::query()->where('material_storing_id', $obj->id)->exists()) {
                throw ValidationException::withMessages([
                    'stock' => 'Stok sudah punya riwayat transaksi; tidak bisa dihapus.',
                ]);
            }

            DB::transaction(function () use ($obj) {
                $obj->movements()->delete();
                $obj->delete();
            });

            return response()->json(['message' => 'OK']);
        }

        if ($res === 'test-packages') {
            // Paket yang sudah diuji adalah rekaman mutu; hanya paket yang
            // belum masuk tahap uji yang boleh dihapus.
            $status = $this->normaliseTestPackageStatus($obj->status);
            if (in_array($status, ['TEST_IN_PROGRESS', 'PASSED', 'FAILED', 'REINSTATED', 'CLOSED'], true)) {
                throw ValidationException::withMessages([
                    'test_package' => 'Paket yang sudah masuk tahap uji tidak bisa dihapus; tutup atau biarkan sebagai rekaman.',
                ]);
            }

            $obj->joints()->detach();
        }

        if ($res === 'joints') {
            DB::transaction(function () use ($obj) {
                $drawingIds = $this->drawingIdsOfJointRecord($obj);
                $obj->delete();
                $this->syncDrawingTotalsByIds($drawingIds);
            });

            return response()->json(['message' => 'OK']);
        }

        $obj->delete();

        return response()->json(['message' => 'OK']);
    }

    private function assertProjectEmpty(Project $project): void
    {
        $tables = [
            'drawings' => 'drawing', 'joints' => 'joint', 'welding_maps' => 'welding map',
            'bill_of_materials' => 'BOM', 'engineering_boqs' => 'BOQ', 'document_controls' => 'dokumen',
            'line_services' => 'line service', 'material_receivings' => 'penerimaan material',
            'material_inspections' => 'inspeksi material', 'material_storings' => 'stok',
            'material_issuings' => 'pengeluaran material', 'test_packages' => 'test package',
            'hse_logs' => 'log HSE', 'hse_permits' => 'permit', 'hse_hazards' => 'temuan hazard',
            'hse_tbm' => 'toolbox meeting', 'hse_manhours' => 'man-hours', 'scopes' => 'scope kontrak',
            'daily_progress' => 'progres harian', 'project_milestones' => 'milestone', 'budget_items' => 'budget',
        ];
        $used = collect($tables)
            ->map(fn (string $label, string $table): int => DB::table($table)->where('project_id', $project->id)->count())
            ->filter()
            ->map(fn (int $count, string $table): string => "{$count} {$tables[$table]}");

        if ($used->isNotEmpty()) {
            throw ValidationException::withMessages([
                'project' => 'Project tidak bisa dihapus karena masih punya data: '.$used->take(5)->implode(', ').'.',
            ]);
        }
    }

    /**
     * Joint milik satu drawing. Joint lama tanpa project_id hanya dihitung bila
     * nomor drawing itu tidak dipakai project lain.
     */
    private function jointsOfDrawing(Drawing $drawing, string $drawingNo): Builder
    {
        return $this->whereJointOfDrawing(Joint::query(), $drawing, $drawingNo);
    }

    /**
     * Batasi query joint ke satu drawing (aturan sama dengan jointsOfDrawing), untuk query
     * yang sudah di-scope hak baca atau dipakai di whereHas.
     */
    private function whereJointOfDrawing(Builder $query, Drawing $drawing, ?string $drawingNo = null): Builder
    {
        $drawingNo ??= (string) $drawing->drawing_no;
        $others = Drawing::query()
            ->where('drawing_no', $drawingNo)
            ->whereKeyNot($drawing->id)
            ->get(['id', 'project_id']);
        $usedElsewhere = $others->isNotEmpty();
        // Joint tanpa drawing_id (data lama) hanya diakui bila nomornya tidak dipakai
        // sheet lain di project yang sama; kalau dipakai, joint itu tidak bisa ditebak sheet-nya.
        $sharedInProject = $others->contains(fn (Drawing $other) => (int) $other->project_id === (int) $drawing->project_id);

        return $query->where(fn (Builder $owned) => $owned
            ->where('joints.drawing_id', $drawing->id)
            ->when(! $sharedInProject, fn (Builder $withLegacy) => $withLegacy->orWhere(fn (Builder $legacy) => $legacy
                ->whereNull('joints.drawing_id')
                ->where('joints.drawing_no', $drawingNo)
                ->where(fn (Builder $inner) => $inner
                    ->where('joints.project_id', $drawing->project_id)
                    ->when(! $usedElsewhere, fn (Builder $noProject) => $noProject->orWhereNull('joints.project_id'))))));
    }

    /**
     * Joint drawing yang belum punya baris welding map (dibuat lewat jalur lain, mis. Fabrication).
     *
     * @return Collection<int, Joint>
     */
    private function unmappedJointsOfDrawing(Drawing $drawing): Collection
    {
        $mapped = WeldingMap::query()->where('drawing_id', $drawing->id)->get(['spool_no', 'joint_no'])
            ->map(function (WeldingMap $map): string {
                $id = $this->weldingMapJointIdentity($map->joint_no);

                return strtoupper(trim((string) $map->spool_no)).'|'.($id['key'] ?? '');
            })
            ->flip();

        return $this->jointsOfDrawing($drawing, (string) $drawing->drawing_no)
            ->orderBy('spool_no')->orderBy('seq')->orderBy('joint_suffix')
            ->get()
            ->reject(fn (Joint $joint) => $mapped->has(strtoupper(trim((string) $joint->spool_no)).'|'.$joint->seq.':'.strtoupper(trim((string) $joint->joint_suffix))))
            ->values();
    }

    /**
     * Jumlah nyata spool, joint, dan dia-inch drawing: welding map ditambah joint tanpa welding map.
     *
     * @return array{spools: int, joints: int, dia_inch: float}
     */
    private function drawingActualTotals(Drawing $drawing): array
    {
        $maps = WeldingMap::query()->where('drawing_id', $drawing->id)->get(['spool_no', 'dia_inch']);
        $extra = $this->unmappedJointsOfDrawing($drawing);
        $spools = $maps->pluck('spool_no')->merge($extra->pluck('spool_no'))
            ->map(fn ($spool) => strtoupper(trim((string) $spool)))->filter()->unique();

        return [
            'spools' => $spools->count(),
            'joints' => $maps->count() + $extra->count(),
            'dia_inch' => round((float) $maps->sum('dia_inch') + (float) $extra->sum('size_in'), 2),
        ];
    }

    private function weldingMapsOfDrawing(Drawing $drawing, string $drawingNo): Builder
    {
        return WeldingMap::query()->where(fn (Builder $query) => $query
            ->where('drawing_id', $drawing->id)
            ->orWhere(fn (Builder $legacy) => $legacy
                ->whereNull('drawing_id')
                ->where('project_id', $drawing->project_id)
                ->where('iso_drawing_no', $drawingNo)));
    }

    /**
     * @return array<int, string>
     */
    private function drawingDependents(Drawing $drawing): array
    {
        return array_keys(array_filter([
            'joint' => $this->jointsOfDrawing($drawing, $drawing->drawing_no)->exists(),
            'welding map' => $this->weldingMapsOfDrawing($drawing, $drawing->drawing_no)->exists(),
            'BOM' => $drawing->billOfMaterials()->exists(),
            'pengeluaran material' => $drawing->materialIssuings()->exists(),
        ]));
    }

    private function assertDrawingDeletable(Drawing $drawing): void
    {
        $dependents = $this->drawingDependents($drawing);

        if ($dependents !== []) {
            throw ValidationException::withMessages([
                'drawing' => 'Drawing tidak bisa dihapus karena masih dipakai: '.implode(', ', $dependents).'.',
            ]);
        }
    }

    /**
     * @param  array<string, mixed>  $data
     */
    private function assertDrawingCanMoveProject(Drawing $drawing, array $data): void
    {
        if (empty($data['project_id']) || ! $drawing->project_id
            || (int) $data['project_id'] === (int) $drawing->project_id) {
            return;
        }

        $dependents = $this->drawingDependents($drawing);

        if ($dependents !== []) {
            throw ValidationException::withMessages([
                'project_id' => 'Drawing tidak bisa dipindah project karena sudah punya: '.implode(', ', $dependents).'.',
            ]);
        }
    }

    /**
     * Joint, welding map, issuing, dan dokumen menyimpan nomor drawing sebagai
     * teks; semuanya harus ikut saat nomor drawing diganti.
     */
    private function renameDrawingReferences(Drawing $before, Drawing $after): void
    {
        if ($before->drawing_no === $after->drawing_no) {
            return;
        }

        $this->jointsOfDrawing($before, $before->drawing_no)->update(['drawing_no' => $after->drawing_no]);
        $this->weldingMapsOfDrawing($before, $before->drawing_no)->update(['iso_drawing_no' => $after->drawing_no]);
        MaterialIssuing::query()->where('drawing_id', $after->id)->update(['drawing_no' => $after->drawing_no]);
        DocumentControl::query()->where('drawing_id', $after->id)->update(['drawing_no' => $after->drawing_no]);
    }

    private function assertJointDeletable(Joint $joint): void
    {
        if ($joint->status === 'TESTED' || $joint->inspections()->exists() || $joint->testPackages()->exists()) {
            throw ValidationException::withMessages([
                'joint' => 'Joint sudah punya inspeksi atau masuk test package; tidak bisa dihapus.',
            ]);
        }
    }

    /**
     * Nilai turunan BOM (total harga, berat, OD, tebal) dihitung ulang dari
     * gabungan data lama dan perubahan yang dikirim.
     *
     * @param  array<string, mixed>  $data
     * @return array<string, mixed>
     */
    private function recalculateBom(BillOfMaterial $bom, array $data): array
    {
        $merged = array_merge($bom->only([
            'component_type', 'description', 'size', 'rating_sch', 'material_spec', 'qty', 'unit_price',
        ]), $data);

        if (array_key_exists('qty', $data) || array_key_exists('unit_price', $data)) {
            $data['total_price'] = round((float) $merged['qty'] * (float) $merged['unit_price'], 2);
        }

        if (collect(['component_type', 'size', 'rating_sch', 'material_spec', 'qty'])->doesntContain(
            fn (string $field): bool => array_key_exists($field, $data) && (string) $data[$field] !== (string) $bom->{$field}
        )) {
            return $data;
        }

        $enriched = FittingStandard::enrichBom(PipeSchedule::enrichBom(
            array_diff_key($merged, array_flip(['od_mm', 'wall_mm', 'weight_kg']))
        ));

        if (isset($enriched['weight_kg'])) {
            return array_merge($data, array_intersect_key($enriched, array_flip(['od_mm', 'wall_mm', 'weight_kg'])));
        }

        // Komponen di luar master: berat mengikuti perubahan qty.
        if (! array_key_exists('weight_kg', $data) && (float) $bom->qty > 0 && $bom->weight_kg !== null) {
            $data['weight_kg'] = round((float) $bom->weight_kg / (float) $bom->qty * (float) $merged['qty'], 2);
        }

        return $data;
    }

    private function nextMaterialReportNo(int $projectId): string
    {
        $jobNo = Project::query()->whereKey($projectId)->value('job_no') ?: 'PROJECT';

        return $this->nextHseNumber(MaterialInspection::class, 'report_no', "MIR-{$jobNo}-");
    }

    /**
     * Hasil inspeksi FAIL mengembalikan joint ke REPAIR dengan nomor repair
     * baru. Setelah dua kali repair, sambungan harus dipotong (CUT_OUT).
     */
    /**
     * Buat laporan inspeksi joint: cek tahap joint, terbitkan nomor laporan, lalu
     * naikkan status joint (VISUAL_OK/NDT_OK) atau tandai REPAIR bila FAIL.
     * Dipanggil di dalam transaksi (POST /inspections dan lembar QC isometrik).
     *
     * @param  array<string, mixed>  $data
     */
    private function createJointInspection(array $data, int $jointId): Inspection
    {
        // Kunci baris joint: dua laporan untuk joint yang sama, atau
        // laporan yang bersamaan dengan paket uji menjadi PASSED, harus
        // antre supaya status joint dan nomor laporan tidak balapan.
        $joint = Joint::query()->lockForUpdate()->findOrFail($jointId);
        $kind = strtoupper((string) ($data['kind'] ?? 'VISUAL'));

        $isBolted = strtoupper((string) $joint->joint_type) === 'BOLTED';
        $currentStatus = strtoupper((string) ($joint->status ?: 'PLANNED'));
        // Joint REPAIR harus dikerjakan ulang (kembali ke WELDED/FITUP_OK)
        // sebelum diperiksa lagi, dan NDT selalu didahului visual.
        $builtStatus = $isBolted ? 'FITUP_OK' : 'WELDED';
        $allowedFrom = in_array($kind, self::NDT_KINDS, true)
            ? ['VISUAL_OK', 'NDT_OK']
            : [$builtStatus, 'VISUAL_OK', 'NDT_OK'];

        if (! in_array($currentStatus, $allowedFrom, true)) {
            $minimum = in_array($kind, self::NDT_KINDS, true) ? 'VISUAL_OK' : $builtStatus;

            throw ValidationException::withMessages([
                'joint_id' => "Joint berstatus {$currentStatus}. Inspeksi {$kind} baru boleh dilakukan setelah status minimal {$minimum}.",
            ]);
        }

        $drawing = ($joint->drawing_id ? Drawing::query()->find($joint->drawing_id) : null)
            ?? Drawing::query()
                ->where('project_id', $joint->project_id)
                ->where('drawing_no', $joint->drawing_no)
                ->first()
            ?? Drawing::query()->where('drawing_no', $joint->drawing_no)->first();

        $project = $drawing?->project;
        $projectCode = strtoupper((string) preg_replace('/[^A-Za-z0-9-]/', '', (string) ($project?->job_no ?: $project?->code ?: 'PROJECT'))) ?: 'PROJECT';
        $drawingCode = strtoupper((string) preg_replace('/[^A-Za-z0-9]/i', '', $drawing?->drawing_no ?: $joint->drawing_no ?: 'ISO'));
        $kindCode = in_array($kind, ['RT', 'PT', 'UT', 'MT', 'PMI'], true) ? $kind : 'VT';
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

        try {
            $inspection = Inspection::create($data);
        } catch (QueryException $exception) {
            $this->throwDuplicateException($exception);
        }

        if ($inspection->result === 'FAIL') {
            $this->markJointForRepair($joint, $inspection);
            $this->ndtSampling->applyProgressiveSampling($joint, $inspection);
        } elseif ($kind === 'VISUAL' && $currentStatus === $builtStatus) {
            $joint->update(['status' => 'VISUAL_OK']);
        } elseif (in_array($kind, self::NDT_KINDS, true) && $currentStatus === 'VISUAL_OK' && ! $isBolted) {
            $joint->update(['status' => 'NDT_OK']);
        }

        return $inspection->fresh();
    }

    private function markJointForRepair(Joint $joint, Inspection $inspection): void
    {
        $defect = strtoupper((string) $inspection->defect_type) === 'NONE' ? '' : (string) $inspection->defect_type;

        try {
            $payload = $this->assignRepairNumber($joint, ['status' => 'REPAIR', 'repair_defect' => $defect]);
        } catch (ValidationException) {
            $payload = ['status' => 'REPAIR', 'repair_status' => 'CUT_OUT', 'repair_defect' => $defect];
        }

        if (($payload['repair_defect'] ?? '') === '') {
            unset($payload['repair_defect']);
        }

        $joint->update($payload);
    }

    private function assertInspectionEditable(?Joint $joint): void
    {
        $isTested = $joint && ($joint->status === 'TESTED' || $joint->testPackages()
            ->pluck('test_packages.status')
            ->contains(fn ($status): bool => in_array(
                $this->normaliseTestPackageStatus($status),
                ['TEST_IN_PROGRESS', ...self::TESTED_PACKAGE_STATUSES],
                true
            )));

        if ($isTested) {
            throw ValidationException::withMessages([
                'inspection' => 'Joint sudah masuk uji tekan; laporan inspeksinya menjadi rekaman mutu dan tidak bisa diubah.',
            ]);
        }
    }

    /**
     * @param  array<string, mixed>  $data
     */
    private function updateInspection(Inspection $inspection, array $data): JsonResponse
    {
        $joint = $inspection->joint;
        $this->assertInspectionEditable($joint);

        if ((array_key_exists('joint_id', $data) && (int) $data['joint_id'] !== (int) $inspection->joint_id)
            || (array_key_exists('kind', $data) && strtoupper((string) $data['kind']) !== $inspection->kind)) {
            throw ValidationException::withMessages([
                'joint_id' => 'Joint dan jenis inspeksi tidak bisa diganti; hapus laporan ini lalu buat yang baru.',
            ]);
        }

        // Nomor laporan diterbitkan server dan tidak berubah.
        unset($data['report_no'], $data['joint_id'], $data['kind'], $data['department_id']);

        if (array_key_exists('result', $data)) {
            $data['result'] = strtoupper((string) $data['result']);
        }

        DB::transaction(function () use ($inspection, $data, $joint) {
            $joint = $joint ? Joint::query()->lockForUpdate()->find($joint->id) : null;
            $previousResult = $inspection->result;
            $resultChanges = array_key_exists('result', $data) && $data['result'] !== $previousResult;

            if ($joint && $resultChanges) {
                $this->assertInspectionResultCorrectable($inspection, $joint, deleting: false);
            }

            $inspection->update($data);

            if ($joint && $resultChanges) {
                if ($inspection->result === 'FAIL') {
                    $this->markJointForRepair($joint, $inspection);
                    $this->ndtSampling->applyProgressiveSampling($joint, $inspection);
                } else {
                    if ($previousResult === 'FAIL') {
                        $this->revertRepairCycle($joint);
                    }
                    $this->recomputeJointStatus($joint, true);
                }
            }
        });

        return response()->json($inspection->fresh());
    }

    private function destroyInspection(Inspection $inspection): JsonResponse
    {
        $joint = $inspection->joint;
        $this->assertInspectionEditable($joint);

        DB::transaction(function () use ($inspection, $joint) {
            $joint = $joint ? Joint::query()->lockForUpdate()->find($joint->id) : null;
            $wasFail = $inspection->result === 'FAIL';

            if ($joint) {
                $this->assertInspectionResultCorrectable($inspection, $joint, deleting: true);
            }

            $inspection->delete();

            if ($joint) {
                if ($wasFail) {
                    $this->revertRepairCycle($joint);
                }
                $this->recomputeJointStatus($joint, $wasFail);
            }
        });

        return response()->json(['message' => 'OK']);
    }

    /**
     * Hasil laporan QC hanya boleh dikoreksi selama belum ada pekerjaan yang
     * bergantung padanya.
     *
     * - Mengubah hasil (PASS/FAIL) hanya pada laporan terakhir joint itu.
     * - Laporan FAIL hanya boleh dihapus atau dikoreksi selama joint masih
     *   menunggu repair dari FAIL tersebut. Begitu joint dilas ulang, FAIL itu
     *   menjadi rekaman repair; kalau dihapus, laporan PASS lama akan
     *   menaikkan joint hasil las ulang tanpa diinspeksi ulang.
     */
    private function assertInspectionResultCorrectable(Inspection $inspection, Joint $joint, bool $deleting): void
    {
        if (! $deleting) {
            $latestId = (int) $joint->inspections()->max('id');
            if ((int) $inspection->id !== $latestId) {
                throw ValidationException::withMessages([
                    'result' => 'Hasil hanya bisa dikoreksi pada laporan terakhir joint ini. Laporan lama sudah diikuti laporan sesudahnya.',
                ]);
            }
        }

        if ($inspection->result !== 'FAIL') {
            return;
        }

        $lastFailId = (int) $joint->inspections()->where('result', 'FAIL')->max('id');
        $awaitingRepair = strtoupper((string) $joint->status) === 'REPAIR'
            && strtoupper((string) $joint->repair_status) !== 'CLOSED';

        if ((int) $inspection->id !== $lastFailId || ! $awaitingRepair) {
            throw ValidationException::withMessages([
                'result' => 'Joint sudah dikerjakan ulang setelah laporan FAIL ini, jadi laporan ini menjadi rekaman repair dan tidak bisa '
                    .($deleting ? 'dihapus' : 'diubah hasilnya').'. Catat hasil terbaru sebagai laporan inspeksi baru.',
            ]);
        }
    }

    /**
     * FAIL yang dikoreksi atau dihapus berarti siklus repair yang dibukanya
     * tidak pernah terjadi: kembalikan penghitung repair joint.
     */
    private function revertRepairCycle(Joint $joint): void
    {
        $status = strtoupper((string) $joint->repair_status);

        if ($status === 'CUT_OUT') {
            // CUT_OUT lahir dari FAIL ketiga tanpa membuka siklus baru.
            $joint->update(['repair_status' => 'CLOSED']);

            return;
        }

        if ($status !== 'OPEN') {
            return;
        }

        $joint->update((int) $joint->repair_cycle > 1
            ? ['repair_cycle' => (int) $joint->repair_cycle - 1, 'repair_status' => 'CLOSED']
            : ['repair_no' => null, 'repair_status' => null, 'repair_defect' => null, 'repair_cycle' => 1]);
    }

    /**
     * Hitung ulang status mutu joint dari laporan yang tersisa. Laporan sebelum
     * FAIL terakhir tidak berlaku lagi karena sambungannya sudah dikerjakan
     * ulang. Status hanya boleh naik bila FAIL-nya sendiri yang dikoreksi.
     */
    private function recomputeJointStatus(Joint $joint, bool $failCorrected): void
    {
        $isBolted = strtoupper((string) $joint->joint_type) === 'BOLTED';
        $ranks = [($isBolted ? 'FITUP_OK' : 'WELDED') => 1, 'VISUAL_OK' => 2, 'NDT_OK' => 3];
        $current = strtoupper((string) $joint->status);

        if (! isset($ranks[$current]) && ! ($current === 'REPAIR' && $failCorrected)) {
            return;
        }

        $inspections = $joint->inspections()->orderBy('id')->get();
        $lastFailId = (int) $inspections->where('result', 'FAIL')->max('id');
        $valid = $inspections->where('id', '>', $lastFailId);
        $hasVisual = $valid->contains('kind', 'VISUAL');
        $hasNdt = $valid->whereIn('kind', self::NDT_KINDS)->isNotEmpty();

        $next = match (true) {
            $hasVisual && $hasNdt && ! $isBolted => 'NDT_OK',
            $hasVisual => 'VISUAL_OK',
            $current === 'REPAIR' && $lastFailId > 0 => 'REPAIR',
            default => array_key_first($ranks),
        };

        if ($failCorrected || $ranks[$next] < $ranks[$current]) {
            $joint->update(['status' => $next]);
        }
    }

    /**
     * Lengkapi payload joint dari sisi server: project mengikuti drawing,
     * shop/field mengikuti jenis pekerjaan erection, dan seq harus unik.
     *
     * @param  array<string, mixed>  $data
     * @return array<string, mixed>
     */
    /**
     * Kolom joint yang nilainya wajib berasal dari Master Parameter.
     *
     * @var array<string, array{category: string, label: string, master: string}>
     */
    private const JOINT_MASTER_FIELDS = [
        'welder' => ['category' => 'welder', 'label' => 'Welder', 'master' => 'Welder'],
        'repair_welder' => ['category' => 'welder', 'label' => 'Welder repair', 'master' => 'Welder'],
        'wps' => ['category' => 'wps', 'label' => 'WPS', 'master' => 'WPS'],
        'welding_process' => ['category' => 'welding_process', 'label' => 'Proses pengelasan', 'master' => 'Proses Las'],
        'fitup_inspector' => ['category' => 'qc_inspector', 'label' => 'Inspector QC', 'master' => 'Inspector QC'],
    ];

    /**
     * Tolak welder, WPS, proses las, dan inspector QC yang tidak terdaftar
     * aktif di Master Parameter. Nilai lama yang tidak diubah tetap diterima
     * supaya joint lama masih bisa disimpan tanpa harus diisi ulang.
     *
     * @param  array<string, mixed>  $data
     */
    private function validateJointMasters(array $data, ?Joint $joint): void
    {
        $errors = [];

        foreach (self::JOINT_MASTER_FIELDS as $field => $rule) {
            if (! array_key_exists($field, $data)) {
                continue;
            }

            $value = trim((string) ($data[$field] ?? ''));
            if ($value === '') {
                continue;
            }

            if ($joint !== null && $value === trim((string) $joint->getAttribute($field))) {
                continue;
            }

            $registered = SystemParameter::query()
                ->where('category', $rule['category'])
                ->where('name', $value)
                ->where('is_active', true)
                ->exists();

            if (! $registered) {
                $errors[$field] = "{$rule['label']} \"{$value}\" belum terdaftar. Tambahkan di Admin > Master Parameter ({$rule['master']}).";
            }
        }

        if ($errors !== []) {
            throw ValidationException::withMessages($errors);
        }
    }

    /**
     * Jenis pekerjaan lapangan yang joint-nya dibuat Fabrication sendiri dan
     * materialnya wajib diambil dari BOM isometrik.
     */
    private const FIELD_ERECTION_TYPES = ['FILL_WELD', 'ASSEMBLY', 'BOLTED'];

    /**
     * Material A/B joint diambil dari BOM drawing yang sama lewat bom_a_id dan
     * bom_b_id, bukan dari ketikan bebas. Joint lapangan baru wajib memilih
     * keduanya; item, spec, dan ukuran diisi server dari baris BOM.
     *
     * @param  array<string, mixed>  $data
     * @return array<string, mixed>
     */
    private function applyJointBomMaterials(array $data, ?Joint $joint, ?Drawing $drawing, ?string $erectionType): array
    {
        $picks = ['a' => $data['bom_a_id'] ?? null, 'b' => $data['bom_b_id'] ?? null];
        unset($data['bom_a_id'], $data['bom_b_id']);

        $mustPick = $joint === null && in_array($erectionType, self::FIELD_ERECTION_TYPES, true);
        $hasPick = collect($picks)->contains(fn ($id) => $id !== null && $id !== '');

        if (! $mustPick && ! $hasPick) {
            return $data;
        }

        $errors = [];
        $rows = [];
        foreach ($picks as $side => $id) {
            $label = 'Material '.strtoupper($side);
            if ($id === null || $id === '') {
                if ($mustPick) {
                    $errors["bom_{$side}_id"] = "{$label} wajib dipilih dari BOM.";
                }

                continue;
            }

            $row = $drawing
                ? BillOfMaterial::query()->whereKey((int) $id)->where('drawing_id', $drawing->id)->first()
                : null;

            if (! $row) {
                $errors["bom_{$side}_id"] = "{$label} tidak terdaftar di BOM {$data['drawing_no']}.";

                continue;
            }

            $rows[$side] = $row;
        }

        if ($errors !== []) {
            throw ValidationException::withMessages($errors);
        }

        foreach ($rows as $side => $row) {
            $data["item_{$side}"] = $row->component_type;
            $data["spec_{$side}"] = $row->material_spec;
        }

        $sizeSource = $rows['a'] ?? $rows['b'] ?? null;
        if ($sizeSource) {
            $data['size_in'] = $this->parseInchSize((string) $sizeSource->size);
        }

        return $data;
    }

    /**
     * Ubah ukuran BOM seperti 4", 1/2", atau 1-1/2" menjadi inci desimal.
     */
    private function parseInchSize(string $size): ?float
    {
        $clean = trim(str_replace(['"', '”', 'inch', 'in'], '', strtolower($size)));
        if (preg_match('/^(\d+)[-\s]+(\d+)\/(\d+)$/', $clean, $m) && (int) $m[3] > 0) {
            return (int) $m[1] + (int) $m[2] / (int) $m[3];
        }
        if (preg_match('/^(\d+)\/(\d+)$/', $clean, $m) && (int) $m[2] > 0) {
            return (int) $m[1] / (int) $m[2];
        }
        if (is_numeric($clean)) {
            return (float) $clean;
        }

        return null;
    }

    private function prepareJointPayload(array $data, ?Joint $joint = null): array
    {
        $erectionTypes = ['SHOP_WELD', 'FILL_WELD', 'ASSEMBLY', 'BOLTED'];

        // Hasil visual adalah keputusan QC, bukan isian pelaksana.
        if (! request()->user()?->hasPermission('inspection.write')) {
            unset($data['visual']);
        }

        $this->validateJointMasters($data, $joint);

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

        // drawing_id menunjuk sheet tertentu; nomor drawing diambil darinya.
        $chosenDrawing = null;
        $drawingIdProvided = ! empty($data['drawing_id']);
        if ($drawingIdProvided) {
            $chosenDrawing = Drawing::query()->find((int) $data['drawing_id']);
            if (! $chosenDrawing) {
                throw ValidationException::withMessages([
                    'drawing_id' => 'Drawing isometric tidak ditemukan.',
                ]);
            }
            $data['drawing_no'] = $chosenDrawing->drawing_no;
        }
        unset($data['drawing_id']);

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
        $resolvedDrawing = null;
        if ($joint === null || $drawingProvided || $projectProvided) {
            $drawingQuery = Drawing::query()->where('drawing_no', $drawingNo)
                ->when($drawingIdProvided, fn (Builder $query) => $query->whereKey((int) $chosenDrawing->id));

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
                $oneProject = $drawings->pluck('project_id')->unique()->count() === 1;
                // Joint lama yang sudah menunjuk salah satu sheet tetap di sheet itu.
                $keep = $oneProject && $joint?->drawing_id ? $drawings->firstWhere('id', $joint->drawing_id) : null;

                if (! $keep) {
                    throw ValidationException::withMessages($oneProject
                        ? ['drawing_id' => "Drawing {$drawingNo} punya beberapa sheet; pilih sheet-nya."]
                        : ['project_id' => "Drawing {$drawingNo} terdaftar di beberapa project; pilih project terlebih dahulu."]);
                }
                $drawings = collect([$keep]);
            }

            $data['project_id'] = (int) $drawings->first()->project_id;
            $data['drawing_id'] = (int) $drawings->first()->id;
            $resolvedDrawing = $drawings->first();

            // Joint baru mengikuti line di register drawing, bukan ketikan bebas.
            $drawingLine = trim((string) $drawings->first()->line_no);
            if ($joint === null && $drawingLine !== '') {
                $data['line_no'] = $drawingLine;
            }
        } else {
            unset($data['project_id']);
        }

        $data = $this->applyJointBomMaterials(
            $data,
            $joint,
            $resolvedDrawing ?? ($joint?->drawing_id ? Drawing::query()->find($joint->drawing_id) : null) ?? Drawing::query()
                ->where('drawing_no', $drawingNo)
                ->where('project_id', $joint?->project_id)
                ->first(),
            $erectionType
        );

        // repair_cycle ditentukan server saat nomor repair dibuat.
        unset($data['repair_cycle']);

        // Seq + sufiks unik per project + drawing + spool (dijaga juga oleh unique index
        // joints_identity_sheet_unique). Diperiksa setiap kali salah satunya berubah.
        $identityTouched = array_key_exists('seq', $data)
            || array_key_exists('joint_suffix', $data)
            || array_key_exists('spool_no', $data)
            || $drawingProvided
            || $projectProvided;
        if ($joint === null || $identityTouched) {
            $seq = array_key_exists('seq', $data) ? $data['seq'] : $joint?->seq;
            $suffix = strtoupper(trim((string) (array_key_exists('joint_suffix', $data) ? $data['joint_suffix'] : ($joint?->joint_suffix ?? ''))));
            if (array_key_exists('joint_suffix', $data) || $joint === null) {
                $data['joint_suffix'] = $suffix;
            }
            if ($seq !== null && $seq !== '') {
                $spool = $data['spool_no'] ?? $joint?->spool_no;
                $projectIdForSeq = $data['project_id'] ?? $joint?->project_id;
                $drawingIdForSeq = $data['drawing_id'] ?? $joint?->drawing_id;
                $duplicate = Joint::query()
                    ->where('drawing_no', $drawingNo)
                    ->when($drawingIdForSeq, fn (Builder $query) => $query->where('drawing_id', $drawingIdForSeq))
                    ->when($projectIdForSeq, fn (Builder $query) => $query->where('project_id', $projectIdForSeq))
                    ->where('seq', (int) $seq)
                    ->where('joint_suffix', $suffix)
                    ->when(
                        $spool !== null && $spool !== '',
                        fn (Builder $query) => $query->where('spool_no', $spool),
                        fn (Builder $query) => $query->whereNull('spool_no')
                    )
                    ->when($joint?->id, fn (Builder $query) => $query->whereKeyNot($joint->id))
                    ->exists();

                if ($duplicate) {
                    throw ValidationException::withMessages([
                        'seq' => "Joint seq {$seq}{$suffix} sudah terdaftar pada drawing {$drawingNo}.",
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

        $data['repair_no'] = $this->nextRepairNumber($joint);
        $data['repair_cycle'] = $cycle;
        $data['repair_status'] = 'OPEN';

        return $data;
    }

    private function nextRepairNumber(Joint $joint): string
    {
        $used = Joint::query()
            ->where('drawing_no', $joint->drawing_no)
            ->where('project_id', $joint->project_id)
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

    /** Kolom keputusan fit-up QC; hanya diisi lewat persetujuan fit-up (D-9 b). */
    private const FITUP_QC_FIELDS = ['fitup_inspector', 'fitup_inspection_date', 'fitup_qc_status', 'fitup_qc_note'];

    /** Welder Stamp dan Welding Method ditentukan QA/QC di lembar QC isometrik (keputusan user 2026-12-15). */
    private const QC_WELDING_FIELDS = ['welder' => 'Welder Stamp', 'welding_process' => 'Welding Method'];

    /**
     * Form joint boleh mengirim ulang nilai yang sama, tetapi tidak mengubahnya.
     *
     * @param  array<string, mixed>  $payload
     */
    private function assertQcWeldingFieldsUntouched(array $payload, ?Joint $joint = null): void
    {
        foreach (self::QC_WELDING_FIELDS as $field => $label) {
            if (array_key_exists($field, $payload)
                && trim((string) ($payload[$field] ?? '')) !== trim((string) ($joint?->{$field} ?? ''))) {
                throw ValidationException::withMessages([
                    $field => "{$label} ditentukan QA/QC lewat lembar QC isometrik.",
                ]);
            }
        }
    }

    /** Kolom pengelasan yang baru boleh diisi setelah fit-up disetujui QC. */
    private const WELDING_AFTER_FITUP_FIELDS = ['welder' => 'Welder Stamp', 'weld_date' => 'Welding Date'];

    /**
     * Form joint boleh mengirim ulang nilai keputusan QC yang sudah ada, tetapi tidak mengubahnya.
     *
     * @param  array<string, mixed>  $payload
     */
    private function assertFitupQcFieldsUntouched(array $payload, ?Joint $joint = null): void
    {
        foreach (self::FITUP_QC_FIELDS as $field) {
            if (! array_key_exists($field, $payload)) {
                continue;
            }
            $current = $joint?->{$field};
            $current = $current instanceof \DateTimeInterface ? $current->format('Y-m-d') : (string) ($current ?? '');
            if (substr((string) ($payload[$field] ?? ''), 0, 10) !== substr($current, 0, 10)) {
                throw ValidationException::withMessages([
                    $field => 'Data pemeriksaan fit-up diisi QA/QC lewat Persetujuan Fit-up.',
                ]);
            }
        }
    }

    /** Fit-up dianggap disetujui bila status sudah melewati FITUP_OK atau joint sedang repair. */
    private function isFitupApproved(Joint $joint): bool
    {
        $status = strtoupper((string) ($joint->status ?: 'PLANNED'));

        return $status === 'REPAIR' || (self::JOINT_STATUS_RANK[$status] ?? 0) >= self::JOINT_STATUS_RANK['FITUP_OK'];
    }

    /**
     * Welder dan Welding Date baru boleh diisi atau diubah setelah QC menyetujui fit-up.
     * Nilai yang tidak berubah (atau dikosongkan) tidak diperiksa.
     *
     * @param  array<string, mixed>  $payload
     */
    private function assertWeldingAfterFitup(Joint $joint, array $payload): void
    {
        if ($this->isFitupApproved($joint)) {
            return;
        }

        foreach (self::WELDING_AFTER_FITUP_FIELDS as $field => $label) {
            if (! array_key_exists($field, $payload) || blank($payload[$field])) {
                continue;
            }
            $current = $joint->{$field};
            $current = $current instanceof \DateTimeInterface ? $current->format('Y-m-d') : (string) ($current ?? '');
            if (substr((string) $payload[$field], 0, 10) === substr($current, 0, 10)) {
                continue;
            }

            throw ValidationException::withMessages([
                $field => "{$label} baru bisa diisi setelah QA/QC menyetujui fit-up joint ini.",
            ]);
        }
    }

    /**
     * D-9 (b): QA/QC menyetujui atau menolak fit-up yang diajukan Fabrication.
     * Setuju: joint ISSUED dengan Fit Up Date menjadi FITUP_OK. Tolak: status tetap, catatan wajib.
     */
    public function approveJointFitup(Request $request, int $id): JsonResponse
    {
        abort_unless($request->user()->hasPermission('inspection.write'), 403, 'Hanya QA/QC yang boleh menyetujui fit-up.');

        $validated = $request->validate([
            'decision' => ['required', 'in:APPROVED,REJECTED'],
            'fitup_inspector' => ['required', 'string', 'max:64'],
            'fitup_inspection_date' => ['required', 'date'],
            'fitup_qc_note' => ['nullable', 'required_if:decision,REJECTED', 'string', 'max:255'],
        ], [
            'decision.*' => 'Pilih keputusan: setujui atau tolak.',
            'fitup_inspector.required' => 'Pilih Inspector QC.',
            'fitup_inspection_date.required' => 'Isi tanggal pemeriksaan fit-up.',
            'fitup_qc_note.required_if' => 'Alasan penolakan wajib diisi.',
        ]);

        $joint = DB::transaction(function () use ($request, $id, $validated) {
            $joint = $this->scope($request, Joint::query(), 'joints')->lockForUpdate()->findOrFail($id);
            $status = strtoupper((string) ($joint->status ?: 'PLANNED'));

            if ($status !== 'ISSUED') {
                throw ValidationException::withMessages([
                    'decision' => $this->isFitupApproved($joint)
                        ? 'Fit-up joint ini sudah disetujui.'
                        : "Joint masih {$status}; material harus ISSUED dulu sebelum fit-up diperiksa.",
                ]);
            }
            if (! $joint->fit_date) {
                throw ValidationException::withMessages([
                    'decision' => 'Fabrication belum mengisi Fit Up Date; fit-up belum diajukan.',
                ]);
            }
            if (substr((string) $joint->fit_date, 0, 10) > substr($validated['fitup_inspection_date'], 0, 10)) {
                throw ValidationException::withMessages([
                    'fitup_inspection_date' => 'Tanggal pemeriksaan tidak boleh sebelum Fit Up Date.',
                ]);
            }
            $this->validateJointMasters(['fitup_inspector' => $validated['fitup_inspector']], $joint);

            $joint->forceFill([
                'fitup_inspector' => $validated['fitup_inspector'],
                'fitup_inspection_date' => $validated['fitup_inspection_date'],
                'fitup_qc_status' => $validated['decision'],
                'fitup_qc_note' => $validated['fitup_qc_note'] ?? null,
            ] + ($validated['decision'] === 'APPROVED' ? ['status' => 'FITUP_OK'] : []))->save();

            return $joint->fresh()->load('inspections');
        });

        return response()->json($this->appendJointMeta($joint, $request->user()));
    }

    /** Status joint yang masih menunggu pemeriksaan QC sebelum las (keputusan user 2026-12-15). */
    private const QC_PRE_WELD_STATUSES = ['PLANNED', 'RECEIVED', 'ISSUED'];

    /** Jenis sambungan yang boleh dipilih QC (Welding Type). */
    private const QC_JOINT_TYPES = ['BW', 'SW', 'FW', 'THD', 'BOLTED'];

    /** Jenis pemeriksaan sesudah las selain visual. */
    private const QC_NDT_CHOICES = ['RT', 'MT', 'PT', 'UT', 'PMI'];

    /**
     * Lembar QC satu isometrik: semua joint beserta tahap QC-nya.
     */
    public function drawingQcSheet(Request $request, int $id): JsonResponse
    {
        $this->checkRead($request, 'inspections');
        $drawing = Drawing::query()->findOrFail($id);

        return response()->json($this->qcSheetRows($request, $drawing));
    }

    /**
     * Simpan lembar QC: keputusan sebelum las (welder, jenis sambungan, metode) dan
     * hasil sesudah las (visual, RT/MT/PT/UT/PMI). Satu transaksi; satu baris gagal = semua batal.
     */
    public function saveDrawingQcSheet(Request $request, int $id): JsonResponse
    {
        abort_unless($request->user()->hasPermission('inspection.write'), 403, 'Hanya QA/QC yang boleh mengisi lembar QC.');
        $drawing = Drawing::query()->findOrFail($id);

        $payload = $request->validate([
            'rows' => ['required', 'array', 'min:1', 'max:500'],
            'rows.*.joint_id' => ['required', 'integer'],
            'rows.*.pre' => ['sometimes', 'array'],
            'rows.*.pre.decision' => ['required_with:rows.*.pre', 'in:APPROVED,REJECTED'],
            'rows.*.pre.joint_type' => ['nullable', 'in:'.implode(',', self::QC_JOINT_TYPES)],
            'rows.*.pre.welder' => ['nullable', 'string', 'max:64'],
            'rows.*.pre.welding_process' => ['nullable', 'string', 'max:64'],
            'rows.*.pre.wps' => ['nullable', 'string', 'max:64'],
            'rows.*.pre.inspector' => ['required_with:rows.*.pre', 'string', 'max:64'],
            'rows.*.pre.date' => ['required_with:rows.*.pre', 'date'],
            'rows.*.pre.note' => ['nullable', 'string', 'max:255'],
            'rows.*.visual' => ['sometimes', 'array'],
            'rows.*.visual.result' => ['required_with:rows.*.visual', 'in:PASS,FAIL'],
            'rows.*.visual.date' => ['required_with:rows.*.visual', 'date'],
            'rows.*.visual.inspector' => ['required_with:rows.*.visual', 'string', 'max:64'],
            'rows.*.ndt' => ['sometimes', 'array', 'max:'.count(self::QC_NDT_CHOICES)],
            'rows.*.ndt.*.kind' => ['required', 'distinct', 'in:'.implode(',', self::QC_NDT_CHOICES)],
            'rows.*.ndt.*.result' => ['required', 'in:PASS,FAIL'],
            'rows.*.ndt.*.date' => ['required', 'date'],
            'rows.*.ndt.*.inspector' => ['required', 'string', 'max:64'],
        ], [
            'rows.*.pre.decision.*' => 'Pilih Setujui atau Tolak.',
            'rows.*.pre.inspector.required_with' => 'Pilih Inspector.',
            'rows.*.pre.date.required_with' => 'Isi tanggal periksa.',
            'rows.*.visual.result.*' => 'Pilih hasil Visual: OK atau Reject.',
            'rows.*.visual.date.required_with' => 'Isi tanggal Visual.',
            'rows.*.visual.inspector.required_with' => 'Pilih Inspector Visual.',
            'rows.*.ndt.*.kind.*' => 'Jenis NDT tidak dikenal atau diisi dua kali.',
            'rows.*.ndt.*.result.*' => 'Pilih hasil NDT: OK atau Reject.',
            'rows.*.ndt.*.date.required' => 'Isi tanggal NDT.',
            'rows.*.ndt.*.inspector.required' => 'Pilih Inspector NDT.',
        ]);

        $user = $request->user();
        $departmentId = $user->isSuperAdmin()
            ? Department::query()->where('code', 'QAQC')->value('id')
            : $user->department_id;

        DB::transaction(function () use ($request, $drawing, $payload, $departmentId) {
            foreach (array_values($payload['rows']) as $index => $row) {
                try {
                    $joint = $this->whereJointOfDrawing($this->scope($request, Joint::query(), 'joints'), $drawing)
                        ->lockForUpdate()
                        ->find($row['joint_id']);
                    if (! $joint) {
                        throw ValidationException::withMessages(['joint_id' => 'Joint tidak ditemukan di isometrik ini.']);
                    }
                    if (isset($row['pre'])) {
                        $this->applyQcPreWeld($drawing, $joint, $row['pre']);
                    }
                    // Visual dulu, lalu tiap jenis NDT; hasil Reject paling akhir agar hasil OK
                    // jenis lain di baris yang sama tetap tercatat sebelum joint masuk REPAIR.
                    $ndtEntries = collect($row['ndt'] ?? [])->sortBy(fn (array $entry) => $entry['result'] === 'FAIL' ? 1 : 0)->values();
                    if ($ndtEntries->where('result', 'FAIL')->count() + (($row['visual']['result'] ?? null) === 'FAIL' ? 1 : 0) > 1) {
                        throw ValidationException::withMessages(['ndt' => 'Satu joint hanya boleh satu hasil Reject per simpan.']);
                    }
                    if (($row['visual']['result'] ?? null) === 'FAIL' && $ndtEntries->isNotEmpty()) {
                        throw ValidationException::withMessages(['ndt' => 'Visual Reject: NDT diisi setelah joint dilas ulang dan Visual OK.']);
                    }
                    $entries = collect(isset($row['visual']) ? [['visual', 'VISUAL', $row['visual']]] : [])
                        ->merge($ndtEntries->map(fn (array $entry) => ['ndt', $entry['kind'], $entry]));
                    foreach ($entries as [$key, $kind, $entry]) {
                        try {
                            $this->validateJointMasters(['fitup_inspector' => $entry['inspector']], null);
                        } catch (ValidationException) {
                            throw ValidationException::withMessages([
                                "{$key}.inspector" => "Inspector \"{$entry['inspector']}\" belum terdaftar di Master Parameter (Inspector QC).",
                            ]);
                        }
                        $this->createJointInspection([
                            'joint_id' => $joint->id,
                            'kind' => $kind,
                            'result' => $entry['result'],
                            'insp_date' => $entry['date'],
                            'inspector' => $entry['inspector'],
                            'department_id' => $departmentId,
                        ], (int) $joint->id);
                    }
                } catch (ValidationException $exception) {
                    throw ValidationException::withMessages(collect($exception->errors())
                        ->mapWithKeys(fn (array $messages, string $key) => ["rows.{$index}.{$key}" => $messages])
                        ->all());
                }
            }
        });

        return response()->json($this->qcSheetRows($request, $drawing));
    }

    /**
     * QC sebelum las: QC langsung memeriksa (tanpa menunggu status material / Fit Up Date
     * dari Fabrication). Disetujui = FITUP_OK dan tanggal periksa menjadi Fit Up Date.
     *
     * @param  array<string, mixed>  $pre
     */
    private function applyQcPreWeld(Drawing $drawing, Joint $joint, array $pre): void
    {
        $status = strtoupper((string) ($joint->status ?: 'PLANNED'));
        $approved = $pre['decision'] === 'APPROVED';

        if (! in_array($status, [...self::QC_PRE_WELD_STATUSES, 'FITUP_OK'], true)) {
            throw ValidationException::withMessages(['pre.decision' => "Joint sudah {$status}; pemeriksaan sebelum las sudah lewat."]);
        }
        if ($status === 'FITUP_OK' && ! $approved) {
            throw ValidationException::withMessages(['pre.decision' => 'Fit-up sudah disetujui dan diteruskan ke Fabrication.']);
        }
        if (! $approved && blank($pre['note'] ?? null)) {
            throw ValidationException::withMessages(['pre.note' => 'Alasan penolakan wajib diisi.']);
        }

        $jointType = ($pre['joint_type'] ?? null) ?: $joint->joint_type;
        $isBolted = strtoupper((string) $jointType) === 'BOLTED';
        $welding = [
            'welder' => ($pre['welder'] ?? null) ?: null,
            'welding_process' => ($pre['welding_process'] ?? null) ?: null,
        ];
        // WPS milik QA/QC sejak Fabrication hanya membaca (2026-12-17); klien lama yang
        // tidak mengirim kunci ini tidak mengosongkan WPS yang sudah ada.
        if (array_key_exists('wps', $pre)) {
            $welding['wps'] = $isBolted ? null : (($pre['wps'] ?? null) ?: null);
        }
        if ($approved && ! $isBolted) {
            $missing = array_filter([
                'pre.welder' => $welding['welder'] ? null : 'Pilih Welder Stamp.',
                'pre.welding_process' => $welding['welding_process'] ? null : 'Pilih Welding Method.',
                'pre.joint_type' => $jointType ? null : 'Pilih Welding Type.',
            ]);
            if ($missing !== []) {
                throw ValidationException::withMessages($missing);
            }
        }

        try {
            $this->validateJointMasters($welding + ['fitup_inspector' => $pre['inspector']], $joint);
        } catch (ValidationException $exception) {
            throw ValidationException::withMessages(collect($exception->errors())
                ->mapWithKeys(fn (array $messages, string $key) => ["pre.{$key}" => $messages])->all());
        }

        $date = substr((string) $pre['date'], 0, 10);
        if ($approved && $joint->fit_date && substr((string) $joint->fit_date, 0, 10) > $date) {
            throw ValidationException::withMessages(['pre.date' => 'Tanggal periksa tidak boleh sebelum Fit Up Date.']);
        }

        $joint->forceFill($welding + [
            'joint_type' => $jointType,
            'fitup_inspector' => $pre['inspector'],
            'fitup_inspection_date' => $date,
            'fitup_qc_status' => $pre['decision'],
            'fitup_qc_note' => $approved ? null : $pre['note'],
        ] + ($approved ? ['status' => 'FITUP_OK', 'fit_date' => $joint->fit_date ?: $date] : []))->save();

        // Welding Type juga milik rencana Engineering (welding map) agar form isometrik tetap sama.
        WeldingMap::query()
            ->where('drawing_id', $drawing->id)
            ->where('spool_no', $joint->spool_no)
            ->get()
            ->filter(function (WeldingMap $map) use ($joint): bool {
                $id = $this->weldingMapJointIdentity($map->joint_no);

                return $id !== null
                    && $id['seq'] === (int) $joint->seq
                    && $id['suffix'] === strtoupper(trim((string) $joint->joint_suffix));
            })
            ->each(fn (WeldingMap $map) => $map->update(['joint_type' => $jointType]));
    }

    /**
     * Tahap QC joint: pre (periksa sebelum las), weld (menunggu las Fabrication),
     * post (visual / NDT), repair (kembali ke Fabrication), done.
     */
    private function qcStage(Joint $joint, bool $ndtRequired): string
    {
        $status = strtoupper((string) ($joint->status ?: 'PLANNED'));
        $isBolted = strtoupper((string) $joint->joint_type) === 'BOLTED';

        return match (true) {
            in_array($status, self::QC_PRE_WELD_STATUSES, true) => 'pre',
            $status === 'FITUP_OK' => $isBolted ? 'post' : 'weld',
            $status === 'WELDED' => 'post',
            $status === 'VISUAL_OK' => ! $isBolted && $ndtRequired ? 'post' : 'done',
            $status === 'REPAIR' => 'repair',
            default => 'done',
        };
    }

    /**
     * @return array{drawing: array<string, mixed>, rows: array<int, array<string, mixed>>}
     */
    private function qcSheetRows(Request $request, Drawing $drawing): array
    {
        $date = fn ($value) => $value instanceof \DateTimeInterface ? $value->format('Y-m-d') : ($value ? substr((string) $value, 0, 10) : null);
        $maps = WeldingMap::query()->where('drawing_id', $drawing->id)->get()
            ->keyBy(function (WeldingMap $map): string {
                $id = $this->weldingMapJointIdentity($map->joint_no);

                return strtoupper(trim((string) $map->spool_no)).'|'.($id['key'] ?? '');
            });
        $joints = $this->whereJointOfDrawing($this->scope($request, Joint::query(), 'joints'), $drawing)
            ->with('inspections')
            ->get()
            // Urutan sama dengan form isometrik Engineering (jointSheetRows): spool, lalu nomor joint + sufiks.
            ->sortBy(fn (Joint $joint) => sprintf('%s|%06d|%s', $joint->spool_no, (int) $joint->seq, $joint->joint_suffix ?? ''), SORT_NATURAL)
            ->values();
        $extents = $this->ndtSampling->extentMap($joints->pluck('project_id')->all());

        $inspection = fn (?Inspection $row) => $row ? [
            'kind' => $row->kind,
            'result' => $row->result,
            'date' => $date($row->insp_date),
            'inspector' => $row->inspector,
            'report_no' => $row->report_no,
        ] : null;

        $rows = $joints->map(function (Joint $joint) use ($maps, $date, $inspection, $extents): array {
            $map = $maps->get(strtoupper(trim((string) $joint->spool_no)).'|'.$joint->seq.':'.strtoupper(trim((string) $joint->joint_suffix)));
            $size = $joint->size_in !== null ? rtrim(rtrim(number_format((float) $joint->size_in, 2, '.', ''), '0'), '.').'"' : null;
            $material = fn (string $side) => $map ? [
                'item' => $map->{"mat_{$side}_item"}, 'spec' => $map->{"mat_{$side}_spec"}, 'size' => $map->{"mat_{$side}_size"},
                'sch' => $map->{"mat_{$side}_sch"}, 'class' => $map->{"mat_{$side}_class"},
            ] : [
                'item' => $joint->{"item_{$side}"}, 'spec' => $joint->{"spec_{$side}"}, 'size' => $size, 'sch' => null, 'class' => null,
            ];
            $ndtRequired = $this->ndtSampling->isRequired($joint, $extents);
            $byDate = $joint->inspections->sortBy(fn (Inspection $row) => [$date($row->insp_date), $row->id]);

            return [
                'joint_id' => $joint->id,
                'spool_no' => $joint->spool_no,
                'joint_no' => $this->formatJointNo((int) $joint->seq, $joint->joint_suffix),
                'status' => strtoupper((string) ($joint->status ?: 'PLANNED')),
                'stage' => $this->qcStage($joint, $ndtRequired),
                'location' => $joint->shop_field,
                'joint_type' => $joint->joint_type,
                'welder' => $joint->welder,
                'welding_process' => $joint->welding_process,
                'wps' => $joint->wps,
                'fit_date' => $date($joint->fit_date),
                'weld_date' => $date($joint->weld_date),
                'fitup_qc_status' => $joint->fitup_qc_status,
                'fitup_qc_note' => $joint->fitup_qc_note,
                'fitup_inspector' => $joint->fitup_inspector,
                'fitup_inspection_date' => $date($joint->fitup_inspection_date),
                'ndt_required' => $ndtRequired,
                'repair_no' => $joint->repair_no,
                'material_a' => $material('a'),
                'material_b' => $material('b'),
                'visual' => $inspection($byDate->where('kind', 'VISUAL')->last()),
                'ndt' => $inspection($byDate->whereIn('kind', self::QC_NDT_CHOICES)->last()),
                // Hasil terakhir tiap jenis: kolom RT/UT/PT/MT/PMI di lembar Post-Weld Test.
                'ndt_tests' => collect(self::QC_NDT_CHOICES)
                    ->mapWithKeys(fn (string $kind) => [$kind => $inspection($byDate->where('kind', $kind)->last())])
                    ->all(),
                'inspection_count' => $joint->inspections->count(),
            ];
        })->all();

        return [
            'drawing' => [
                'id' => $drawing->id,
                'drawing_no' => $drawing->drawing_no,
                'sheet' => $drawing->sheet,
                'line_no' => $drawing->line_no,
                'project_id' => $drawing->project_id,
            ],
            'rows' => $rows,
        ];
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

        if ($current === 'REPAIR' && $joint->repair_status === 'CUT_OUT') {
            throw ValidationException::withMessages([
                'status' => 'Joint ini sudah dua kali repair; sambungan harus di cut-out dan dibuat joint baru.',
            ]);
        }

        $structural = $this->jointTransitionMap($joint)[$current] ?? [];
        if (in_array($next, $structural, true)) {
            $message = in_array($next, ['VISUAL_OK', 'NDT_OK'], true)
                ? 'Status Visual/NDT hanya boleh diubah lewat Inspection.'
                : ($next === 'FITUP_OK'
                    ? 'Fit-up OK hanya bisa dinyatakan QA/QC lewat persetujuan fit-up.'
                : ($next === 'TESTED'
                    ? 'Status TESTED hanya boleh diubah oleh Test Package.'
                    : 'Role Anda tidak memiliki izin untuk transisi status ini.'));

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
            'FITUP_OK' => $isBolted ? ['VISUAL_OK'] : ['WELDED'],
            'WELDED' => $isBolted ? [] : ['VISUAL_OK'],
            // Sambungan baut tidak punya tahap NDT.
            'VISUAL_OK' => [$isBolted ? 'TESTED' : 'NDT_OK', 'REPAIR'],
            'NDT_OK' => ['TESTED', 'REPAIR'],
            'REPAIR' => $joint->repair_status === 'CUT_OUT' ? [] : [$isBolted ? 'FITUP_OK' : 'WELDED'],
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
            function (string $next) use ($user, $current): bool {
                // Visual dan NDT hanya lahir dari laporan Inspection.
                if (in_array($next, ['VISUAL_OK', 'NDT_OK'], true)) {
                    return false;
                }
                if ($next === 'TESTED') {
                    return $user->hasPermission('testpackage.write');
                }
                // D-9 (b): fit-up pertama (ISSUED -> FITUP_OK) hanya lewat persetujuan QC.
                if ($next === 'FITUP_OK' && $current === 'ISSUED') {
                    return false;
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

    /**
     * @param  array<string, int>|null  $ndtExtents  persen NDT per line (NdtSamplingService::extentMap)
     */
    private function appendJointMeta(Joint $joint, $user, ?array $ndtExtents = null): Joint
    {
        $joint->setAttribute('allowed_transitions', $this->allowedJointTransitions($joint, $user));
        $joint->setAttribute('status_stepper', $this->jointStatusStepper($joint));
        // D-8: apakah joint ini wajib lolos RT/UT/PT, dan persen NDT line-nya.
        $joint->setAttribute('ndt_percent', $this->ndtSampling->percentFor($joint, $ndtExtents));
        $joint->setAttribute('ndt_required', $this->ndtSampling->isRequired($joint, $ndtExtents));

        return $joint;
    }

    /**
     * Validasi input kritis. Field lain tetap fleksibel agar payload UI lama
     * tidak putus, tetapi referensi dan angka yang merusak laporan ditolak.
     *
     * @param  array<string, mixed>  $data
     */
    /**
     * Master baru yang diketik manual di form isometrik (Line Service, Plant
     * Area). Divalidasi sebelum transaksi, dibuat di transaksi simpan drawing.
     *
     * @param  array<string, mixed>  $data
     * @return array{line_service?: array{line_no: string, service_name: string}, parameters?: array<string, string>}
     */
    private function pendingDrawingMasters(Request $request, array &$data): array
    {
        $masters = [];
        $line = $this->pendingLineService($request, $data);
        if ($line !== null) {
            $masters['line_service'] = $line;
        }
        foreach (self::DRAWING_PARAMETER_FIELDS as $category => [$flag, $field, $label]) {
            $name = $this->pendingParameter($request, $data, $flag, $field, $label);
            if ($name !== null) {
                $masters['parameters'][$category] = $name;
            }
        }

        return $masters;
    }

    /**
     * Master Parameter yang boleh bertambah dari form isometrik:
     * kategori => [flag request, kolom drawing, label pesan].
     */
    private const DRAWING_PARAMETER_FIELDS = [
        'plant_area' => ['create_plant_area', 'area', 'Plant Area'],
        'distribution_target' => ['create_distribution_target', 'distributed_to', 'Distribution Target'],
    ];

    /**
     * Nilai yang diketik manual (flag=1) ikut masuk master Parameter saat
     * drawing disimpan. Lewat jalur ini Engineer (drawing.write) hanya bisa
     * menambah nama; kode, urutan, dan status tetap dikelola di Administrasi.
     *
     * @param  array<string, mixed>  $data
     */
    private function pendingParameter(Request $request, array &$data, string $flag, string $field, string $label): ?string
    {
        $wanted = $request->boolean($flag);
        unset($data[$flag]);
        if (! $wanted) {
            return null;
        }

        $name = trim((string) ($data[$field] ?? ''));
        if ($name === '') {
            throw ValidationException::withMessages([$field => "{$label} wajib diisi untuk data baru."]);
        }
        if (mb_strlen($name) > 128) {
            throw ValidationException::withMessages([$field => "{$label} maksimal 128 karakter."]);
        }
        $data[$field] = $name;

        return $name;
    }

    /** @param  array{line_service?: array{line_no: string, service_name: string}, parameters?: array<string, string>}  $masters */
    private function ensureDrawingMasters(Drawing $drawing, array $masters): void
    {
        $this->ensureLineService($drawing, $masters['line_service'] ?? null);

        foreach ($masters['parameters'] ?? [] as $category => $name) {
            $this->ensureParameter($category, $name);
        }
    }

    private function ensureParameter(string $category, string $name): void
    {
        $rows = SystemParameter::query()->where('category', $category)->lockForUpdate()->get(['name', 'code', 'sort_order']);
        if ($rows->contains(fn ($row) => mb_strtolower(trim((string) $row->name)) === mb_strtolower($name))) {
            return;
        }

        $base = substr(trim((string) preg_replace('/[^A-Z0-9]+/', '_', strtoupper($name)), '_') ?: 'PARAM', 0, 60);
        $used = $rows->pluck('code')->filter()->map(fn ($code) => strtoupper((string) $code))->all();
        $code = $base;
        for ($i = 2; in_array($code, $used, true); $i++) {
            $code = $base.'_'.$i;
        }

        SystemParameter::create([
            'category' => $category,
            'code' => $code,
            'name' => $name,
            'sort_order' => ((int) $rows->max('sort_order')) + 1,
            'is_active' => true,
        ]);
    }

    /**
     * Form isometrik boleh mengetik Line No yang belum ada di master Line
     * Service (create_line_service=1). Line itu ikut ditambahkan ke master
     * saat drawing disimpan; data lain dilengkapi kemudian di menu Line Service.
     *
     * @param  array<string, mixed>  $data
     * @return array{line_no: string, service_name: string}|null
     */
    private function pendingLineService(Request $request, array &$data): ?array
    {
        $wanted = $request->boolean('create_line_service');
        unset($data['create_line_service'], $data['line_service_id']);
        if (! $wanted) {
            return null;
        }

        $this->checkWrite($request, 'line-services', 'create');

        $lineNo = strtoupper(trim((string) ($data['line_no'] ?? '')));
        $serviceName = trim((string) ($data['line_service'] ?? ''));
        $errors = [];
        if ($lineNo === '') {
            $errors['line_no'] = 'Line Number wajib diisi untuk line service baru.';
        } elseif (mb_strlen($lineNo) > 64) {
            $errors['line_no'] = 'Line Number line service maksimal 64 karakter.';
        }
        if ($serviceName === '') {
            $errors['line_service'] = 'Service Name wajib diisi untuk line service baru.';
        } elseif (mb_strlen($serviceName) > 128) {
            $errors['line_service'] = 'Service Name maksimal 128 karakter.';
        }
        if ($errors) {
            throw ValidationException::withMessages($errors);
        }

        $data['line_no'] = $lineNo;
        $data['line_service'] = $serviceName;

        return ['line_no' => $lineNo, 'service_name' => $serviceName];
    }

    /** @param  array{line_no: string, service_name: string}|null  $line */
    private function ensureLineService(Drawing $drawing, ?array $line): void
    {
        if ($line === null || ! $drawing->project_id) {
            return;
        }

        $exists = LineService::query()
            ->where('project_id', $drawing->project_id)
            ->where('line_no', $line['line_no'])
            ->lockForUpdate()
            ->exists();

        if (! $exists) {
            LineService::create([
                'project_id' => $drawing->project_id,
                'line_no' => $line['line_no'],
                'service_name' => $line['service_name'],
                'department_id' => $drawing->department_id,
            ]);
        }
    }

    private function validateResourceInput(Request $request, string $res, array $data, ?int $id = null): void
    {
        $required = $id === null ? 'required' : 'sometimes';

        match ($res) {
            'drawings' => $request->validate([
                'project_id' => [$required, 'integer', 'exists:projects,id'],
                'drawing_type' => ['nullable', 'in:ISOMETRIC,GA,PID'],
                'pid_drawing_id' => ['nullable', 'integer', 'exists:drawings,id'],
                'ga_drawing_id' => ['nullable', 'integer', 'exists:drawings,id'],
                'drawing_no' => [$required, 'string', 'max:128'],
                'line_no' => ['nullable', 'string', 'max:128'],
                'total_dia_inch' => ['nullable', 'numeric', 'min:0'],
                'total_joints' => ['nullable', 'integer', 'min:0'],
                'total_spools' => ['nullable', 'integer', 'min:0'],
            ]),
            'joints' => $request->validate([
                'project_id' => ['nullable', 'integer', 'exists:projects,id'],
                'drawing_id' => ['nullable', 'integer', 'exists:drawings,id'],
                'drawing_no' => [$required, 'string', 'max:128'],
                'spool_no' => ['nullable', 'string', 'max:64'],
                'seq' => ['nullable', 'integer', 'min:1'],
                'joint_suffix' => ['nullable', 'string', 'max:16', 'regex:/^[A-Za-z]*$/'],
                'size_in' => ['nullable', 'numeric', 'min:0.01'],
                'status' => ['nullable', 'string', 'max:32'],
            ]),
            'inspections' => $request->validate([
                'joint_id' => [$required, 'integer', 'exists:joints,id'],
                'kind' => [$required, 'in:VISUAL,RT,PT,UT,MT,PMI'],
                'result' => [$required, 'in:PASS,FAIL'],
                'insp_date' => ['nullable', 'date'],
                'inspector' => ['nullable', 'string', 'max:255'],
            ]),
            'test-packages' => $request->validate([
                'project_id' => [$required, 'integer', 'exists:projects,id'],
                // Nomor paket dibuat server bila kosong (prepareTestPackage).
                'pkg_no' => ['nullable', 'string', 'max:64'],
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
            'bill-of-materials' => Validator::make($this->normalizeResourcePayload('bill-of-materials', $request->all(), $id), [
                'project_id' => ['nullable', 'integer', 'exists:projects,id'],
                'drawing_id' => ['nullable', 'integer', 'exists:drawings,id'],
                'item_no' => ['nullable', 'string', 'max:32'],
                'component_type' => [$required, 'string', 'max:64'],
                'size' => [$required, 'string', 'max:32'],
                'material_spec' => [$required, 'string', 'max:128'],
                'qty' => [$required, 'numeric', 'min:0.01'],
                'unit' => ['nullable', 'string', 'max:32', Rule::exists('system_parameters', 'code')
                    ->where('category', 'material_unit')->where('is_active', true)],
                'unit_price' => ['nullable', 'numeric', 'min:0'],
            ], [
                'unit.exists' => 'Satuan tidak terdaftar di Master Parameter.',
            ])->validate(),
            'piping-class-templates' => Validator::make($this->normalizeResourcePayload('piping-class-templates', $request->all(), $id), [
                'piping_class' => [$required, 'string', 'max:64'],
                'component_type' => [$required, 'string', 'max:64'],
                'unit' => [$required, 'string', 'max:32', Rule::exists('system_parameters', 'code')
                    ->where('category', 'material_unit')->where('is_active', true)],
            ], [
                'unit.exists' => 'Satuan tidak terdaftar di Master Parameter.',
            ])->validate(),
            'material-inspections' => $request->validate([
                'result' => [$required, 'in:ACCEPTED,HOLD,REJECTED'],
                'accepted_qty' => ['nullable', 'numeric', 'min:0'],
                'inspection_date' => ['nullable', 'date'],
                'report_no' => ['nullable', 'string', 'max:64'],
            ]),
            'system-parameters' => $this->validateQcMasterInput($request, $id),
            'material-standards' => $this->validateFillerInput($request, $id),
            'projects' => $request->validate([
                'job_no' => ['nullable', 'string', 'max:255'],
                'name' => [$required, 'string', 'max:255'],
            ]),
            'scopes' => $request->validate([
                'project_id' => ['nullable', 'integer', 'exists:projects,id'],
                'scope' => [$required, 'string', 'max:255'],
                'contract_qty' => ['nullable', 'numeric', 'min:0'],
                'cumulative_qty' => ['nullable', 'numeric', 'min:0'],
            ]),
            'progress', 'daily-progress' => $request->validate([
                'project_id' => ['nullable', 'integer', 'exists:projects,id'],
                'prog_date' => [$required, 'date'],
                'scope' => [$required, 'string', 'max:255'],
                'qty' => [$required, 'numeric', 'min:0'],
            ]),
            'budget-items' => $request->validate([
                'project_id' => ['nullable', 'integer', 'exists:projects,id'],
                'item_code' => [$required, 'string', 'max:64'],
                'scope_description' => [$required, 'string', 'max:255'],
                'contract_qty' => ['nullable', 'numeric', 'min:0'],
                'unit_price' => ['nullable', 'numeric', 'min:0'],
                'labor_cost' => ['nullable', 'numeric', 'min:0'],
                'equipment_cost' => ['nullable', 'numeric', 'min:0'],
                'consumable_cost' => ['nullable', 'numeric', 'min:0'],
                'total_budget' => ['nullable', 'numeric', 'min:0'],
                'actual_cost' => ['nullable', 'numeric', 'min:0'],
            ]),
            'project-milestones' => $request->validate([
                'project_id' => ['nullable', 'integer', 'exists:projects,id'],
                'name' => [$required, 'string', 'max:255'],
                'start_date' => ['nullable', 'date'],
                'target_date' => ['nullable', 'date', ...($request->filled('start_date') ? ['after_or_equal:start_date'] : [])],
                'weight_pct' => ['nullable', 'numeric', 'min:0', 'max:100'],
                'estimated_days' => ['nullable', 'integer', 'min:0'],
                'work_hours_per_day' => ['nullable', 'numeric', 'min:0', 'max:24'],
            ]),
            'welding-maps' => $request->validate([
                'project_id' => ['nullable', 'integer', 'exists:projects,id'],
                'drawing_id' => ['nullable', 'integer', 'exists:drawings,id'],
                'iso_drawing_no' => [$required, 'string', 'max:128'],
                'spool_no' => [$required, 'string', 'max:64'],
                'joint_no' => [$required, 'string', 'max:64'],
                'dia_inch' => ['nullable', 'numeric', 'min:0'],
                'length_mm' => ['nullable', 'numeric', 'min:0'],
            ]),
            'engineering-boqs' => $request->validate([
                'project_id' => ['nullable', 'integer', 'exists:projects,id'],
                'dia_inch_total' => ['nullable', 'numeric', 'min:0'],
                'rate_per_di' => ['nullable', 'numeric', 'min:0'],
                'joints_count' => ['nullable', 'integer', 'min:0'],
                'spools_count' => ['nullable', 'integer', 'min:0'],
                'weight_kg' => ['nullable', 'numeric', 'min:0'],
                'welding_cost_total' => ['nullable', 'numeric', 'min:0'],
                'total_amount' => ['nullable', 'numeric', 'min:0'],
            ]),
            default => null,
        };
    }

    /**
     * Baris BOQ APPROVED adalah angka yang sudah disepakati: isinya terkunci.
     * Yang boleh hanya mengubah status (misalnya kembali ke ESTIMATED).
     *
     * @param  array<string, mixed>  $data
     */
    private function assertBoqEditable(EngineeringBoq $boq, array $data): void
    {
        if ($boq->status !== 'APPROVED') {
            return;
        }

        $changed = collect($data)
            ->except(['status', 'project_id', 'department_id'])
            ->filter(fn ($value, string $field): bool => in_array($field, $boq->getFillable(), true)
                && $this->fieldChanged($value, $boq->getRawOriginal($field)))
            ->keys();

        if ($changed->isNotEmpty()) {
            throw ValidationException::withMessages([
                'status' => 'BOQ yang sudah APPROVED terkunci ('.$changed->implode(', ').'). Ubah statusnya ke ESTIMATED dulu.',
            ]);
        }
    }

    /**
     * Nomor drawing boleh sama dalam satu project asal sheet-nya berbeda
     * (dijaga juga oleh unique index drawings_project_drawing_sheet_unique).
     */
    private function assertDrawingUnique(int $projectId, string $drawingNo, ?string $sheet, ?int $ignoreId = null): void
    {
        $sheetKey = Drawing::sheetKey($sheet);
        $exists = Drawing::query()
            ->where('project_id', $projectId)
            ->where('drawing_no', $drawingNo)
            ->where('sheet_key', $sheetKey)
            ->when($ignoreId, fn (Builder $query) => $query->whereKeyNot($ignoreId))
            ->exists();

        if ($exists) {
            throw ValidationException::withMessages([
                'drawing_no' => $sheetKey === ''
                    ? "Drawing {$drawingNo} sudah terdaftar pada project ini. Isi Sheet yang berbeda (mis. 2 of 2) untuk sheet lain."
                    : "Drawing {$drawingNo} Sheet {$sheetKey} sudah terdaftar pada project ini.",
            ]);
        }
    }

    /**
     * Pastikan referensi P&ID dan General Arrangement berada pada project yang sama dan bertipe sesuai.
     *
     * @param  array<string, mixed>  $data
     */
    private function assertReferenceDrawings(array $data, ?int $fallbackProjectId = null): void
    {
        $projectId = (int) ($data['project_id'] ?? $fallbackProjectId ?? 0);
        $rules = [
            'pid_drawing_id' => ['PID', 'Referensi P&ID harus berasal dari daftar P&ID pada project yang sama.'],
            'ga_drawing_id' => ['GA', 'Referensi General Arrangement harus berasal dari daftar GA pada project yang sama.'],
        ];
        foreach ($rules as $field => [$expectedType, $message]) {
            $refId = $data[$field] ?? null;
            if ($refId === null || $refId === '') {
                continue;
            }
            $valid = Drawing::query()
                ->whereKey((int) $refId)
                ->where('project_id', $projectId)
                ->where('drawing_type', $expectedType)
                ->exists();
            if (! $valid) {
                throw ValidationException::withMessages([$field => $message]);
            }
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
        if ((int) ($exception->errorInfo[1] ?? 0) === 1062) {
            if (str_contains($exception->getMessage(), 'joints_identity_sheet_unique')) {
                throw ValidationException::withMessages([
                    'seq' => 'Joint dengan drawing, sheet, spool, dan nomor yang sama sudah terdaftar pada project ini.',
                ]);
            }
            if (str_contains($exception->getMessage(), 'drawings_project_drawing_sheet_unique')) {
                throw ValidationException::withMessages([
                    'drawing_no' => 'Drawing dengan nomor dan sheet yang sama sudah terdaftar pada project ini.',
                ]);
            }

            throw ValidationException::withMessages([
                'data' => 'Data duplikat: nilai unik sudah dipakai. Periksa nomor dokumen atau item.',
            ]);
        }

        throw $exception;
    }

    /**
     * Memecah nomor joint (mis. "J-04", "J-04A", "4B") menjadi seq angka dan sufiks huruf.
     *
     * @return array{seq: int, suffix: string, key: string}|null
     */
    private function weldingMapJointIdentity(?string $jointNo): ?array
    {
        if (! preg_match('/(\d+)\s*([A-Za-z]{1,8})?/', (string) $jointNo, $matches)) {
            return null;
        }
        $seq = (int) $matches[1];
        $suffix = strtoupper(trim((string) ($matches[2] ?? '')));

        return ['seq' => $seq, 'suffix' => $suffix, 'key' => "{$seq}:{$suffix}"];
    }

    private function weldingMapSeq(?string $jointNo): ?int
    {
        return $this->weldingMapJointIdentity($jointNo)['seq'] ?? null;
    }

    private function formatJointNo(?int $seq, ?string $suffix = ''): ?string
    {
        if (! $seq) {
            return null;
        }

        return sprintf('J-%02d%s', $seq, strtoupper(trim((string) $suffix)));
    }

    private function weldingMapProjectId(WeldingMap $map): ?int
    {
        $projectId = $map->project_id
            ?: Drawing::query()->whereKey($map->drawing_id)->value('project_id')
            ?: Drawing::query()->where('drawing_no', $map->iso_drawing_no)->value('project_id');

        return $projectId ? (int) $projectId : null;
    }

    /**
     * Welding map menunjuk drawing lewat ID. Bila hanya nomor drawing yang dikirim,
     * ID dicari dari nomor itu; nomor yang dipakai beberapa sheet wajib memilih sheet.
     *
     * @param  array<string, mixed>  $data
     * @return array<string, mixed>
     */
    private function withWeldingMapDrawing(array $data): array
    {
        if (! empty($data['drawing_id'])) {
            $drawing = Drawing::query()->find((int) $data['drawing_id']);
            if ($drawing) {
                $data['iso_drawing_no'] = $drawing->drawing_no;
                $data['project_id'] = $data['project_id'] ?? $drawing->project_id;
            }

            return $data;
        }

        $drawingNo = trim((string) ($data['iso_drawing_no'] ?? ''));
        if ($drawingNo === '') {
            return $data;
        }

        $drawings = Drawing::query()
            ->where('drawing_no', $drawingNo)
            ->when(! empty($data['project_id']), fn (Builder $query) => $query->where('project_id', (int) $data['project_id']))
            ->get(['id', 'project_id']);

        if ($drawings->count() > 1 && $drawings->pluck('project_id')->unique()->count() === 1) {
            throw ValidationException::withMessages([
                'drawing_id' => "Drawing {$drawingNo} punya beberapa sheet; pilih sheet-nya.",
            ]);
        }
        if ($drawings->count() === 1) {
            $data['drawing_id'] = $drawings->first()->id;
        }

        return $data;
    }

    private function jointOfWeldingMap(WeldingMap $map): ?Joint
    {
        $identity = $this->weldingMapJointIdentity($map->joint_no);

        if ($identity === null) {
            return null;
        }

        $projectId = $this->weldingMapProjectId($map);
        $sharedInProject = $map->drawing_id && Drawing::query()
            ->where('project_id', $projectId)
            ->where('drawing_no', $map->iso_drawing_no)
            ->whereKeyNot($map->drawing_id)
            ->exists();

        return Joint::query()
            ->where('drawing_no', $map->iso_drawing_no)
            ->where('spool_no', $map->spool_no)
            ->where('seq', $identity['seq'])
            ->where('joint_suffix', $identity['suffix'])
            ->where(fn (Builder $query) => $query->where('project_id', $projectId)->orWhereNull('project_id'))
            // Sheet lain dengan nomor drawing sama punya joint sendiri.
            ->when($map->drawing_id, fn (Builder $query) => $query->where(fn (Builder $sheet) => $sheet
                ->where('drawing_id', $map->drawing_id)
                ->when(! $sharedInProject, fn (Builder $legacy) => $legacy->orWhereNull('drawing_id'))))
            ->orderByRaw('drawing_id IS NULL')
            ->orderByRaw('project_id IS NULL')
            ->first();
    }

    /**
     * Isi material_group kosong pada fallback BOM agar validasi tetap aman untuk data lama.
     *
     * @param  array<int, array<string, mixed>>  $materials
     * @return array<int, array<string, mixed>>
     */
    private function normalizeMaterialGroups(array $materials): array
    {
        $stdIds = collect($materials)->pluck('material_standard_id')->filter()->unique()->all();
        $stdGroups = $stdIds !== []
            ? MaterialStandard::query()->whereIn('id', $stdIds)->pluck('material_group', 'id')
            : collect();

        foreach ($materials as $index => $material) {
            $currentGroup = trim((string) ($material['material_group'] ?? ''));
            if ($currentGroup !== '' && ! in_array(strtoupper($currentGroup), ['N/A', 'NA', '-'], true)) {
                continue;
            }
            $stdId = $material['material_standard_id'] ?? null;
            $group = $stdId ? trim((string) ($stdGroups->get($stdId) ?? '')) : '';
            if (in_array(strtoupper($group), ['N/A', 'NA', '-'], true)) {
                $group = '';
            }
            if ($group === '') {
                $spec = strtoupper((string) ($material['material_spec'] ?? ''));
                $group = (str_contains($spec, '304') || str_contains($spec, '316') || str_contains($spec, 'A312') || str_contains($spec, 'A403') || str_contains($spec, 'A182 F3'))
                    ? 'Stainless Steel'
                    : 'Carbon Steel';
            }
            $materials[$index]['material_group'] = $group;
        }

        return $materials;
    }

    /**
     * Cek apakah spesifikasi material dan tipe joint pada baris tidak berubah dari welding map tersimpan.
     *
     * @param  array<string, mixed>  $row
     */
    private function weldingMapMaterialUnchanged(WeldingMap $map, array $row): bool
    {
        $fields = ['joint_type', 'mat_a_item', 'mat_a_spec', 'mat_a_size', 'mat_b_item', 'mat_b_spec', 'mat_b_size'];
        if ($map->joint_size !== null && trim((string) ($row['joint_size'] ?? '')) !== '') {
            $fields[] = 'joint_size';
        }
        foreach ($fields as $field) {
            if (trim((string) ($map->{$field} ?? '')) !== trim((string) ($row[$field] ?? ''))) {
                return false;
            }
        }

        return true;
    }

    /** Baris welding map lain yang menunjuk joint yang sama. */
    private function weldingMapSiblingExists(WeldingMap $map): bool
    {
        $identity = $this->weldingMapJointIdentity($map->joint_no);
        if ($identity === null) {
            return false;
        }

        return WeldingMap::query()
            ->where('project_id', $map->project_id)
            ->where('iso_drawing_no', $map->iso_drawing_no)
            ->when($map->drawing_id, fn (Builder $query) => $query->where('drawing_id', $map->drawing_id))
            ->where('spool_no', $map->spool_no)
            ->when($map->id, fn (Builder $query) => $query->whereKeyNot($map->id))
            ->pluck('joint_no')
            ->contains(fn ($jointNo): bool => ($this->weldingMapJointIdentity($jointNo)['key'] ?? null) === $identity['key']);
    }

    /**
     * Nomor joint pada welding map menentukan joint di lapangan: harus memuat
     * angka dan tidak boleh menunjuk joint yang sudah dipetakan baris lain.
     *
     * @param  array<string, mixed>  $data
     */
    private function assertWeldingMapJointAvailable(array $data, ?WeldingMap $existing = null): void
    {
        $keys = ['project_id', 'drawing_id', 'iso_drawing_no', 'spool_no', 'joint_no'];
        $candidate = $existing ? $existing->replicate() : new WeldingMap;
        $candidate->fill(array_intersect_key($data, array_flip($keys)));

        if ($existing) {
            $candidate->id = $existing->id;
            $changed = collect($keys)->contains(
                fn (string $key): bool => (string) $candidate->{$key} !== (string) $existing->{$key}
            );

            if (! $changed) {
                return;
            }
        }

        if ($this->weldingMapSeq($candidate->joint_no) === null) {
            throw ValidationException::withMessages([
                'joint_no' => 'Nomor joint harus memuat angka, misalnya J-01.',
            ]);
        }

        $joint = $existing ? $this->jointOfWeldingMap($existing) : null;
        $target = $this->jointOfWeldingMap($candidate);

        if ($this->weldingMapSiblingExists($candidate)
            || ($joint && $target && $joint->id !== $target->id)) {
            throw ValidationException::withMessages([
                'joint_no' => "Joint {$candidate->joint_no} sudah terdaftar pada spool {$candidate->spool_no} drawing {$candidate->iso_drawing_no}.",
            ]);
        }
    }

    /**
     * Welding map adalah rencana Engineering: ia membuat joint dan memperbarui
     * identitasnya, tetapi tidak pernah mengubah progres lapangan (status).
     */
    private function syncWeldingMapToJoint(WeldingMap $map, ?WeldingMap $before = null): void
    {
        $identity = $this->weldingMapJointIdentity($map->joint_no);

        if ($identity === null) {
            return;
        }

        $joint = ($before ? $this->jointOfWeldingMap($before) : null) ?? $this->jointOfWeldingMap($map);
        $shopField = $map->location ?: 'Shop';
        $attributes = [
            'project_id' => $this->weldingMapProjectId($map),
            'drawing_id' => $map->drawing_id,
            'drawing_no' => $map->iso_drawing_no,
            'spool_no' => $map->spool_no,
            'seq' => $identity['seq'],
            'joint_suffix' => $identity['suffix'],
            'line_no' => $map->line_no,
            'item_a' => $map->mat_a_item,
            'spec_a' => $map->mat_a_spec,
            'item_b' => $map->mat_b_item,
            'spec_b' => $map->mat_b_spec,
            'size_in' => $map->dia_inch,
        ];
        $fabrication = [
            'shop_field' => $shopField,
            'erection_type' => strtolower((string) $shopField) === 'field' ? 'FILL_WELD' : 'SHOP_WELD',
            'joint_type' => $map->joint_type ?: 'BW',
            'wps' => $map->wps_no,
        ];

        if (! $joint) {
            // Proses las tidak ada di welding map; diisi Fabrication lewat
            // master Proses Las, bukan ditebak di sini.
            Joint::create($attributes + $fabrication + [
                'status' => 'PLANNED',
                'department_id' => Department::where('code', 'CONS')->value('id') ?? $map->department_id,
            ]);

            return;
        }

        // Joint yang sudah diinspeksi atau diuji adalah rekaman mutu: rencana
        // Engineering tidak boleh mengubah identitasnya diam-diam.
        if ($joint->inspections()->exists() || $this->isJointIdentityLocked($joint)) {
            $this->assertJointIdentityUnchanged(
                $joint,
                $attributes,
                "Joint {$map->joint_no} sudah diinspeksi atau diuji; welding map tidak bisa mengubahnya."
            );

            return;
        }

        // Parameter las pada joint yang sudah dikerjakan adalah catatan
        // aktual Fabrication, bukan rencana lagi.
        $joint->update($this->isJointUntouched($joint) ? $attributes + $fabrication : $attributes);
    }

    private function isJointUntouched(Joint $joint): bool
    {
        return in_array($joint->status, ['PLANNED', 'RECEIVED', 'ISSUED'], true);
    }

    /**
     * Joint masih boleh dihapus Engineering selama belum di-weld (maksimal FITUP_OK),
     * belum punya inspeksi, dan belum masuk test package.
     */
    private function isJointDeletable(Joint $joint): bool
    {
        return in_array($joint->status, ['PLANNED', 'RECEIVED', 'ISSUED', 'FITUP_OK'], true)
            && ! $joint->inspections()->exists()
            && ! $joint->testPackages()->exists();
    }

    /**
     * Joint yang sudah TESTED atau berada di paket yang mulai diuji adalah
     * rekaman uji tekan: identitasnya tidak boleh berubah lagi.
     */
    private function isJointIdentityLocked(Joint $joint): bool
    {
        if ($joint->status === 'TESTED') {
            return true;
        }

        return $joint->testPackages()
            ->pluck('test_packages.status')
            ->contains(fn ($status): bool => in_array(
                $this->normaliseTestPackageStatus($status),
                ['TEST_IN_PROGRESS', ...self::TESTED_PACKAGE_STATUSES],
                true
            ));
    }

    /**
     * Tolak perubahan kolom identitas (drawing, seq, spool, project, size,
     * welder, WPS) pada joint yang terkunci.
     *
     * @param  array<string, mixed>  $changes
     */
    private function assertJointIdentityUnchanged(Joint $joint, array $changes, string $reason): void
    {
        $changed = [];

        foreach (self::JOINT_IDENTITY_FIELDS as $field => $label) {
            if (! array_key_exists($field, $changes)) {
                continue;
            }

            $before = $joint->getOriginal($field);
            $after = $changes[$field];
            $isNumeric = in_array($field, ['seq', 'project_id', 'size_in'], true);
            $same = $isNumeric
                ? ($before === null && ($after === null || $after === '')) || ($before !== null && $after !== null && $after !== '' && (float) $before === (float) $after)
                : trim((string) $before) === trim((string) $after);

            if (! $same) {
                $changed[] = $label;
            }
        }

        if ($changed !== []) {
            throw ValidationException::withMessages([
                'joint' => "{$reason} Kolom ".implode(', ', $changed).' tidak bisa diubah.',
            ]);
        }
    }

    private function deleteJointOfWeldingMap(WeldingMap $map): void
    {
        $joint = $this->jointOfWeldingMap($map);

        if (! $joint || $this->weldingMapSiblingExists($map)) {
            return;
        }

        if (! $this->isJointDeletable($joint)) {
            throw ValidationException::withMessages([
                'joint_no' => "Joint {$map->joint_no} sudah dikerjakan di lapangan ({$joint->status}); welding map-nya tidak bisa dihapus.",
            ]);
        }

        $joint->delete();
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
     * Filler (Material Standard Consumable): kode unik di seluruh Material
     * Standard (sesuai index DB), spesifikasi dan material group wajib.
     */
    private function validateFillerInput(Request $request, ?int $id): void
    {
        $category = $request->input('category')
            ?? ($id ? MaterialStandard::query()->whereKey($id)->value('category') : null);

        if (strcasecmp((string) $category, self::FILLER_CATEGORY) !== 0) {
            return;
        }

        $required = $id === null ? 'required' : 'sometimes';
        $request->validate([
            'code' => [$required, 'string', 'max:64', Rule::unique('material_standards', 'code')->ignore($id)],
            'specification' => [$required, 'string', 'max:255'],
            'material_group' => [$required, Rule::in(self::FILLER_MATERIAL_GROUPS)],
            'size_range' => ['nullable', 'string', 'max:64'],
            'description' => ['nullable', 'string', 'max:255'],
        ], [
            'code.unique' => 'Kode filler ini sudah terdaftar.',
            'material_group.in' => 'Material Group tidak dikenal.',
        ]);
    }

    /**
     * Filler dari QA/QC disimpan dengan pola yang sama dengan data AWS bawaan:
     * kategori Consumable, sumber AWS, rating/class N/A. Field lain diabaikan.
     *
     * @param  array<string, mixed>  $data
     * @return array<string, mixed>
     */
    private function fillerPayloadFromQc(array $data): array
    {
        return array_intersect_key($data, array_flip(['code', 'specification', 'material_group', 'size_range', 'description']))
            + ['category' => self::FILLER_CATEGORY, 'source' => 'AWS', 'rating' => 'N/A', 'class' => 'N/A', 'is_interim' => false];
    }

    /**
     * Welder, Inspector QC, dan No. WPS tidak boleh dobel per kategori (tanpa
     * beda huruf besar/kecil), supaya riwayat tidak terpecah ke dua nama.
     * WPS juga divalidasi mengikuti form standar (details).
     */
    /**
     * Normalisasi satuan material (`unit`) dan kode parameter `material_unit` ke bentuk kanonik
     * agar `pcs` / `Pieces` / `buah` tidak pernah menyimpan variasi ganda di database.
     *
     * @param  array<string, mixed>  $data
     * @return array<string, mixed>
     */
    private function normalizeResourcePayload(string $res, array $data, ?int $id = null): array
    {
        $unitResources = [
            'bill-of-materials',
            'piping-class-templates',
            'material-receivings',
            'material-storings',
            'material-issuings',
            'material-returns',
        ];

        if (in_array($res, $unitResources, true)
            && array_key_exists('unit', $data)
            && $data['unit'] !== null
            && trim((string) $data['unit']) !== '') {
            $data['unit'] = MaterialText::unit((string) $data['unit']);
        }

        if ($res === 'system-parameters') {
            $category = $data['category']
                ?? ($id ? SystemParameter::query()->whereKey($id)->value('category') : null);

            if ($category === 'material_unit') {
                $rawCode = $data['code'] ?? $data['name'] ?? null;
                if (is_string($rawCode) && trim($rawCode) !== '') {
                    $canonical = MaterialText::unit($rawCode);
                    if ($canonical !== '') {
                        $data['code'] = $canonical;
                    }
                }
            }
        }

        if ($res === 'line-services') {
            if (array_key_exists('insulation', $data) && $data['insulation'] === null) {
                $data['insulation'] = '';
            }
            if (array_key_exists('test_medium', $data) && $data['test_medium'] === null) {
                $data['test_medium'] = 'Hydrostatic (Water)';
            }
        }

        return $data;
    }

    private function validateQcMasterInput(Request $request, ?int $id): void
    {
        $category = $request->input('category')
            ?? ($id ? SystemParameter::query()->whereKey($id)->value('category') : null);

        if ($category === 'material_unit') {
            $normalized = $this->normalizeResourcePayload('system-parameters', $request->all(), $id);
            Validator::make($normalized, [
                'code' => [
                    $id === null ? 'required' : 'sometimes',
                    'string',
                    'max:32',
                    Rule::unique('system_parameters', 'code')->where('category', 'material_unit')->ignore($id),
                ],
                'name' => [$id === null ? 'required' : 'sometimes', 'string', 'max:128'],
            ], [
                'code.unique' => 'Satuan material tersebut sudah terdaftar di Master Parameter (termasuk alias seperti pcs / Pieces / buah).',
            ])->validate();

            return;
        }

        if (! in_array($category, self::QC_ADDABLE_MASTER_CATEGORIES, true)) {
            return;
        }

        $rules = [
            'name' => [$id ? 'sometimes' : 'required', 'string', 'max:128',
                Rule::unique('system_parameters', 'name')->where('category', $category)->ignore($id)],
        ];

        if ($category === 'wps') {
            // QA/QC wajib memakai form standar; admin boleh menambah WPS lama tanpa detail.
            $detailsRequired = $id === null && ! $request->user()->hasPermission('project.create');
            $rules += [
                'details' => [$detailsRequired ? 'required' : 'nullable', 'array'],
                'details.revision' => ['nullable', 'string', 'max:16'],
                'details.process' => ['required_with:details', 'string', Rule::exists('system_parameters', 'name')
                    ->where('category', 'welding_process')->where('is_active', true)],
                'details.pqr_no' => ['nullable', 'string', 'max:64'],
                'details.p_no' => ['nullable', 'string', 'max:64'],
                'details.filler' => ['nullable', 'string', 'max:128'],
                'details.thickness_min' => ['nullable', 'numeric', 'min:0', 'max:999'],
                'details.thickness_max' => ['nullable', 'numeric', 'min:0', 'max:999',
                    ...($request->filled('details.thickness_min') ? ['gte:details.thickness_min'] : [])],
                'details.position' => ['nullable', Rule::in(SystemParameter::WPS_POSITIONS)],
                'details.preheat_min_c' => ['nullable', 'numeric', 'min:0', 'max:999'],
                'details.pwht' => ['nullable', 'boolean'],
            ];
        }

        $request->validate($rules, [
            'name.unique' => match ($category) {
                'welder' => 'Stamp welder ini sudah terdaftar.',
                'wps' => 'Nomor WPS ini sudah terdaftar.',
                default => 'Inspector QC ini sudah terdaftar.',
            },
            'details.required' => 'Isi form WPS: Proses Las wajib diisi.',
            'details.process.required_with' => 'Pilih Proses Las.',
            'details.process.exists' => 'Proses Las tidak terdaftar di master.',
            'details.thickness_max.gte' => 'Tebal maksimum tidak boleh lebih kecil dari tebal minimum.',
            'details.position.in' => 'Posisi Las tidak dikenal.',
        ]);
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

        $receiving = $this->scope($request, MaterialReceiving::query(), 'material-receivings', true)
            ->findOrFail($id);

        return response()->json(
            $this->materialFlow->requestInspection($receiving, $request->user())
        );
    }

    public function transferMaterialStock(Request $request, int $id): JsonResponse
    {
        $this->checkWrite($request, 'material-storings', 'update');

        $stock = $this->scope($request, MaterialStoring::query(), 'material-storings', true)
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

    /* ------------------------------------------------------------------
     * Test Package: cakupan joint, nomor otomatis, dan gate kesiapan uji
     * ------------------------------------------------------------------ */

    /**
     * Validasi & normalisasi payload paket uji.
     *
     * @return array{0: array, 1: array<int>|null} [data siap simpan, id joint]
     */
    private function prepareTestPackage(Request $request, array $data, ?TestPackage $existing = null): array
    {
        $request->validate([
            'project_id' => ['nullable', 'integer', 'exists:projects,id'],
            'pkg_no' => ['nullable', 'string', 'max:64'],
            'system_name' => ['sometimes', 'required', 'string', 'max:255'],
            'line_no' => ['nullable', 'string', 'max:255'],
            'test_kind' => ['nullable', 'string', 'max:32'],
            'test_pressure_bar' => ['nullable', 'numeric', 'min:0.1', 'max:2000'],
            'holding_time_min' => ['nullable', 'integer', 'min:1', 'max:1440'],
            'schedule_date' => ['nullable', 'date'],
            'status' => ['nullable', 'string', 'max:32'],
            'punch_list_open' => ['nullable', 'integer', 'min:0', 'max:9999'],
            'blinds_installed' => ['nullable', 'boolean'],
            'reinstated' => ['nullable', 'boolean'],
            'blinds' => ['nullable', 'string'],
            'joint_ids' => ['nullable', 'array'],
            'joint_ids.*' => ['integer', 'exists:joints,id'],
        ]);

        $projectId = $data['project_id'] ?? $existing?->project_id;
        if (! $projectId) {
            throw ValidationException::withMessages([
                'project_id' => 'Project wajib dipilih untuk test package.',
            ]);
        }
        $data['project_id'] = (int) $projectId;

        $status = $this->normaliseTestPackageStatus($data['status'] ?? $existing?->status ?? 'DRAFT');
        if (! array_key_exists($status, self::TEST_PACKAGE_FLOW)) {
            throw ValidationException::withMessages([
                'status' => "Status test package '{$status}' tidak dikenal.",
            ]);
        }
        $data['status'] = $status;

        if (array_key_exists('test_kind', $data)) {
            $data['test_kind'] = $this->normaliseTestKind($data['test_kind']);
        }

        if (array_key_exists('punch_list_open', $data)) {
            $data['punch_list_open'] = max(0, (int) $data['punch_list_open']);
        }

        foreach (['blinds_installed', 'reinstated'] as $flag) {
            if (array_key_exists($flag, $data)) {
                $data[$flag] = filter_var($data[$flag], FILTER_VALIDATE_BOOLEAN);
            }
        }

        if (! $existing) {
            // Default eksplisit supaya gate kesiapan punya angka, bukan null.
            $data['punch_list_open'] = (int) ($data['punch_list_open'] ?? 0);
            $data['blinds_installed'] = filter_var($data['blinds_installed'] ?? false, FILTER_VALIDATE_BOOLEAN);
            $data['reinstated'] = filter_var($data['reinstated'] ?? false, FILTER_VALIDATE_BOOLEAN);
        }

        // Riwayat percobaan uji hanya ditulis server.
        unset($data['test_attempts']);

        if (blank($data['pkg_no'] ?? null)) {
            unset($data['pkg_no']);

            // Paket baru diberi nomor di dalam transaksi store(); di sini hanya
            // paket lama yang belum punya nomor.
            if ($existing && blank($existing->pkg_no)) {
                $data['pkg_no'] = $this->nextTestPackageNo((int) $data['project_id'], $existing->id);
            }
        }

        $jointIds = null;
        if (array_key_exists('joint_ids', $data)) {
            $jointIds = collect((array) $data['joint_ids'])
                ->map(fn ($id) => (int) $id)
                ->filter()
                ->unique()
                ->values()
                ->all();
        }
        unset($data['joint_ids']);

        if ($existing) {
            $this->assertTestPackageUnlocked($existing, $data, $jointIds);
        }

        if ($jointIds !== null) {
            $this->assertJointsUsableForPackage($jointIds, (int) $data['project_id'], $existing?->id);
        }

        return [$data, $jointIds];
    }

    /**
     * Sejak uji dimulai, isi dan parameter paket adalah rekaman: hanya status,
     * blind, dan reinstatement yang masih berjalan sampai paket ditutup.
     *
     * @param  array<string, mixed>  $data
     * @param  array<int>|null  $jointIds
     */
    private function assertTestPackageUnlocked(TestPackage $pkg, array $data, ?array $jointIds): void
    {
        $status = $this->normaliseTestPackageStatus($pkg->status);

        if (! in_array($status, ['TEST_IN_PROGRESS', ...self::TESTED_PACKAGE_STATUSES], true)) {
            return;
        }

        $locked = [
            'project_id', 'pkg_no', 'system_name', 'line_no', 'test_kind', 'test_pressure_bar',
            'holding_time_min', 'schedule_date',
        ];
        if ($status !== 'TEST_IN_PROGRESS') {
            $locked[] = 'punch_list_open';
        }
        if ($status === 'CLOSED') {
            array_push($locked, 'blinds', 'blinds_installed', 'reinstated');
        }

        $changed = collect($locked)->first(function (string $field) use ($pkg, $data): bool {
            if (! array_key_exists($field, $data)) {
                return false;
            }

            [$old, $new] = [$pkg->getRawOriginal($field), $data[$field]];

            return match (true) {
                $field === 'schedule_date' => substr((string) $old, 0, 10) !== substr((string) $new, 0, 10),
                $field === 'test_kind' => $this->normaliseTestKind($old) !== $new,
                is_bool($new) => (bool) $old !== $new,
                is_numeric($old) && is_numeric($new) => abs((float) $old - (float) $new) > 0.0001,
                default => trim((string) $old) !== trim((string) $new),
            };
        });

        $jointsChanged = $jointIds !== null
            && collect($jointIds)->sort()->values()->all()
                !== $pkg->joints()->pluck('joints.id')->map(fn ($id): int => (int) $id)->sort()->values()->all();

        if ($changed !== null || $jointsChanged) {
            throw ValidationException::withMessages([
                $changed ?? 'joint_ids' => "Paket berstatus {$status} sudah menjadi rekaman uji; joint dan parameter ujinya tidak bisa diubah.",
            ]);
        }
    }

    private function updateTestPackage(Request $request, TestPackage $pkg, array $data)
    {
        [$data, $jointIds] = $this->prepareTestPackage($request, $data, $pkg);

        // Departemen pemilik tidak boleh berpindah lewat form biasa.
        if (! $request->user()->isSuperAdmin()) {
            unset($data['department_id']);
        }

        // Isi paket yang sudah masuk tahap uji dijaga assertTestPackageUnlocked()
        // di dalam prepareTestPackage().
        $current = $this->normaliseTestPackageStatus($pkg->status);
        $next = $data['status'] ?? $current;

        if ($next !== $current) {
            $reinstated = array_key_exists('reinstated', $data) ? (bool) $data['reinstated'] : (bool) $pkg->reinstated;
            $this->assertTestPackageStatusChange($current, $next, $reinstated);
        }

        // Naik ke READY_FOR_TEST adalah permintaan eksplisit: kalau prasyarat
        // belum lengkap, tolak dengan alasan. Kalau paket sudah READY lalu
        // diedit sampai tidak lagi memenuhi syarat, turunkan sendiri ke DRAFT
        // supaya status tidak pernah berbohong.
        $requestedReady = $current !== 'READY_FOR_TEST' && $next === 'READY_FOR_TEST';

        if ($next === 'REINSTATED') {
            $data['reinstated'] = true;
        }

        $result = DB::transaction(function () use ($pkg, $data, $jointIds, $current, $next, $requestedReady, $request) {
            // Dua orang yang mengubah status paket yang sama harus antre, dan
            // status yang dibaca di luar transaksi harus masih berlaku.
            $locked = TestPackage::query()->lockForUpdate()->findOrFail($pkg->id);
            if ($this->normaliseTestPackageStatus($locked->status) !== $current) {
                throw ValidationException::withMessages([
                    'status' => 'Paket ini baru saja diubah pengguna lain. Muat ulang halaman lalu coba lagi.',
                ]);
            }

            if ($jointIds !== null) {
                $pkg->joints()->sync($jointIds);
            }

            // Joint yang dinilai gate dikunci supaya laporan QC yang masuk
            // bersamaan tidak bisa mengubah statusnya di tengah penilaian.
            if (in_array($next, ['READY_FOR_TEST', 'TEST_IN_PROGRESS', 'PASSED'], true)) {
                $this->lockJoints($pkg->joints()->pluck('joints.id')->all());
            }

            // Setiap hasil uji (lulus atau gagal) disimpan sebagai riwayat,
            // supaya parameter uji yang gagal tidak hilang saat paket diuji ulang.
            if (in_array($next, ['PASSED', 'FAILED'], true) && $next !== $current) {
                $data['test_attempts'] = $this->appendTestAttempt($pkg, $data, $next, $request->user());
            }

            $pkg->update($data);

            // Gate memakai nilai final (setelah update): punch list dan blind
            // yang baru diubah pada request ini ikut dinilai. Uji juga tidak
            // boleh dimulai dari paket yang prasyaratnya belum lengkap.
            if ($next === 'READY_FOR_TEST' || $next === 'TEST_IN_PROGRESS') {
                try {
                    $this->assertTestPackageReady([
                        'punch_list_open' => $pkg->punch_list_open,
                        'blinds_installed' => $pkg->blinds_installed,
                        'test_pressure_bar' => $pkg->test_pressure_bar,
                    ], $pkg->joints()->pluck('joints.id')->all());
                } catch (ValidationException $exception) {
                    if ($requestedReady || $next === 'TEST_IN_PROGRESS') {
                        throw $exception;
                    }

                    $pkg->update(['status' => 'DRAFT']);
                }
            }

            if ($next === 'TEST_IN_PROGRESS' && (! $pkg->test_pressure_bar || ! $pkg->holding_time_min)) {
                throw ValidationException::withMessages([
                    'status' => 'Isi tekanan uji dan holding time sebelum memulai uji.',
                ]);
            }

            // Lulus uji hanya sah bila semua joint masih lolos QC saat itu, dan
            // kelulusan paket sekaligus menyelesaikan status joint-nya.
            if ($next === 'PASSED' && $current !== 'PASSED') {
                $testedJointIds = $pkg->joints()->pluck('joints.id')->all();
                $this->assertJointsPassedQc($testedJointIds);
                Joint::query()->whereKey($testedJointIds)->update(['status' => 'TESTED']);
            }

            return $pkg->fresh()->load([
                'project:id,job_no,name,client',
                'joints:id,drawing_no,line_no,spool_no,seq,joint_suffix,size_in,status',
            ]);
        });

        return response()->json($result);
    }

    private function normaliseTestPackageStatus(?string $status): string
    {
        $value = strtoupper(trim((string) $status));

        return match ($value) {
            '', 'PLANNED', 'DRAFT' => 'DRAFT',
            'READY', 'READY_FOR_TEST', 'READY TO TEST' => 'READY_FOR_TEST',
            'IN_PROGRESS', 'TEST_IN_PROGRESS', 'TESTING' => 'TEST_IN_PROGRESS',
            'PASS', 'PASSED' => 'PASSED',
            'FAIL', 'FAILED' => 'FAILED',
            'REINSTATED' => 'REINSTATED',
            'CLOSED' => 'CLOSED',
            default => $value,
        };
    }

    private function normaliseTestKind(?string $kind): string
    {
        $value = trim((string) $kind);
        if ($value === '') {
            return 'Hydro';
        }

        $lower = strtolower($value);
        if (str_contains($lower, 'pneum')) {
            return 'Pneumatic';
        }
        if (str_contains($lower, 'hydro')) {
            return 'Hydro';
        }

        return $value;
    }

    private function nextTestPackageNo(int $projectId, ?int $ignoreId = null): string
    {
        $jobNo = Project::query()->whereKey($projectId)->value('job_no') ?: 'PROJECT';
        $prefix = "TP-{$jobNo}-";

        $max = 0;
        $used = TestPackage::query()
            ->where('pkg_no', 'like', $prefix.'%')
            ->when($ignoreId, fn ($query) => $query->where('id', '!=', $ignoreId))
            ->pluck('pkg_no');

        foreach ($used as $no) {
            if (preg_match('/^'.preg_quote($prefix, '/').'(\d+)$/', (string) $no, $m)) {
                $max = max($max, (int) $m[1]);
            }
        }

        do {
            $max++;
            $candidate = $prefix.str_pad((string) $max, 3, '0', STR_PAD_LEFT);
        } while (TestPackage::query()->where('pkg_no', $candidate)->exists());

        return $candidate;
    }

    /**
     * @param  array<int>  $jointIds
     */
    private function lockJoints(array $jointIds): void
    {
        if ($jointIds !== []) {
            Joint::query()->whereKey($jointIds)->orderBy('id')->lockForUpdate()->get(['id']);
        }
    }

    /**
     * Rekaman satu percobaan uji tekan: parameter yang dipakai, joint yang
     * diuji, hasil, dan siapa yang mencatat.
     *
     * @param  array<string, mixed>  $data
     * @return array<int, array<string, mixed>>
     */
    private function appendTestAttempt(TestPackage $pkg, array $data, string $result, $user): array
    {
        $value = fn (string $field) => array_key_exists($field, $data) ? $data[$field] : $pkg->getRawOriginal($field);
        $attempts = is_array($pkg->test_attempts) ? $pkg->test_attempts : [];

        $attempts[] = [
            'attempt' => count($attempts) + 1,
            'result' => $result,
            'test_kind' => $value('test_kind'),
            'test_pressure_bar' => $value('test_pressure_bar') !== null ? (float) $value('test_pressure_bar') : null,
            'holding_time_min' => $value('holding_time_min') !== null ? (int) $value('holding_time_min') : null,
            'schedule_date' => $value('schedule_date') ? substr((string) $value('schedule_date'), 0, 10) : null,
            'joint_ids' => $pkg->joints()->pluck('joints.id')->map(fn ($id): int => (int) $id)->sort()->values()->all(),
            'recorded_at' => now()->toIso8601String(),
            'recorded_by' => $user?->name,
        ];

        return $attempts;
    }

    /**
     * Joint hanya boleh dipakai satu paket aktif, dan harus berasal dari
     * project yang sama. Joint tanpa isometric terdaftar dibiarkan supaya
     * data lama tidak terkunci.
     */
    private function assertJointsUsableForPackage(array $jointIds, int $projectId, ?int $ignorePackageId = null): void
    {
        if ($jointIds === []) {
            return;
        }

        $joints = Joint::query()->whereIn('id', $jointIds)->get(['id', 'project_id', 'drawing_no', 'spool_no']);
        if ($joints->count() !== count($jointIds)) {
            throw ValidationException::withMessages([
                'joint_ids' => 'Ada joint yang tidak ditemukan.',
            ]);
        }

        $drawingProjects = Drawing::query()
            ->whereIn('drawing_no', $joints->pluck('drawing_no')->filter()->unique()->values())
            ->get(['project_id', 'drawing_no'])
            ->groupBy('drawing_no');

        $foreign = $joints->filter(function (Joint $joint) use ($drawingProjects, $projectId): bool {
            if ($joint->project_id) {
                return (int) $joint->project_id !== $projectId;
            }

            $owners = $drawingProjects->get($joint->drawing_no)?->pluck('project_id') ?? collect();

            return $owners->isNotEmpty() && ! $owners->contains($projectId);
        });

        if ($foreign->isNotEmpty()) {
            throw ValidationException::withMessages([
                'joint_ids' => 'Joint berikut berasal dari project lain: '
                    .$foreign->take(5)->map(fn ($j) => $j->spool_no ?: '#'.$j->id)->implode(', '),
            ]);
        }

        $conflictPackages = DB::table('joint_test_package as jtp')
            ->join('test_packages as tp', 'tp.id', '=', 'jtp.test_package_id')
            ->whereIn('jtp.joint_id', $jointIds)
            ->where('tp.status', '!=', 'CLOSED')
            ->when($ignorePackageId, fn ($query) => $query->where('tp.id', '!=', $ignorePackageId))
            ->pluck('tp.pkg_no')
            ->unique()
            ->values();

        if ($conflictPackages->isNotEmpty()) {
            throw ValidationException::withMessages([
                'joint_ids' => 'Joint ini sudah masuk paket lain yang belum ditutup: '
                    .$conflictPackages->implode(', ').'.',
            ]);
        }
    }

    private function assertTestPackageStatusChange(string $from, string $to, bool $reinstated): void
    {
        $allowed = self::TEST_PACKAGE_FLOW[$from] ?? [];

        if (! in_array($to, $allowed, true)) {
            throw ValidationException::withMessages([
                'status' => "Status {$from} tidak bisa langsung menjadi {$to}.",
            ]);
        }

        if ($to === 'CLOSED' && ! $reinstated) {
            throw ValidationException::withMessages([
                'status' => 'Paket hanya bisa ditutup setelah blind dilepas dan sistem di-reinstate.',
            ]);
        }
    }

    /**
     * Gate uji tekan: tidak ada satu pun joint yang boleh masuk READY_FOR_TEST
     * sebelum NDT bersih, punch list nol, dan blind terpasang.
     *
     * @param  array<int>  $jointIds
     */
    private function assertTestPackageReady(array $data, array $jointIds): void
    {
        if ($jointIds === []) {
            throw ValidationException::withMessages([
                'joint_ids' => 'Paket belum berisi joint. Pilih joint yang akan diuji sebelum menandai siap uji.',
            ]);
        }

        $this->assertJointsPassedQc($jointIds);

        $punch = (int) ($data['punch_list_open'] ?? 0);
        if ($punch > 0) {
            throw ValidationException::withMessages([
                'status' => "Masih ada {$punch} punch list terbuka. Tutup dulu sebelum uji tekan.",
            ]);
        }

        if (! ($data['blinds_installed'] ?? false)) {
            throw ValidationException::withMessages([
                'status' => 'Blind/test blind belum ditandai terpasang. Pasang dulu sebelum uji tekan.',
            ]);
        }

        // Uji tekan tanpa tekanan uji tidak bisa diverifikasi (E-13).
        if ((float) ($data['test_pressure_bar'] ?? 0) <= 0) {
            throw ValidationException::withMessages([
                'test_pressure_bar' => 'Tekanan uji (bar) wajib diisi sebelum paket siap uji.',
            ]);
        }
    }

    /**
     * Joint las harus lolos NDT, joint baut harus lolos visual. Status TESTED
     * dari uji sebelumnya hanya diterima bila ada bukti inspeksi QC-nya atau
     * memang berasal dari paket yang lulus.
     *
     * @param  array<int>  $jointIds
     */
    private function assertJointsPassedQc(array $jointIds): void
    {
        $joints = Joint::query()
            ->whereIn('id', $jointIds)
            ->with(['inspections:id,joint_id,kind,result', 'testPackages:id,status'])
            ->get(['id', 'project_id', 'line_no', 'welder', 'status', 'spool_no', 'joint_type', 'repair_status', 'ndt_selected', 'ndt_reason']);

        // D-8: joint las yang bukan sampel NDT cukup VISUAL_OK bila lot
        // (line + welder) sudah diterima. Hasil per lot disimpan sementara.
        $lotCache = [];

        $notReady = $joints->reject(function (Joint $joint) use (&$lotCache): bool {
            $isBolted = strtoupper((string) $joint->joint_type) === 'BOLTED';

            if ($joint->status === 'TESTED') {
                $requiredKinds = $isBolted ? ['VISUAL'] : self::NDT_KINDS;

                return $joint->inspections->where('result', 'PASS')->whereIn('kind', $requiredKinds)->isNotEmpty()
                    || $joint->testPackages->contains(fn (TestPackage $pkg): bool => in_array(
                        $this->normaliseTestPackageStatus($pkg->status), self::TESTED_PACKAGE_STATUSES, true
                    ));
            }

            if ($isBolted) {
                return $joint->status === 'VISUAL_OK';
            }

            return $this->ndtSampling->weldedJointPassesQc($joint, $lotCache);
        });

        if ($notReady->isNotEmpty()) {
            $labels = $notReady->take(5)->map(fn (Joint $joint): string => $joint->spool_no ?: '#'.$joint->id)->implode(', ');

            throw ValidationException::withMessages([
                'status' => sprintf(
                    '%d dari %d joint belum lolos QC (%s). Selesaikan NDT, atau sampel NDT lot welder-nya, dulu.',
                    $notReady->count(),
                    $joints->count(),
                    $labels
                ),
            ]);
        }
    }

    private function isDepartmentScoped(string $res): bool
    {
        return in_array($res, $this->departmentScoped, true);
    }

    /**
     * Ringkasan Global Dashboard. Semua role yang punya dashboard.view melihat
     * angka yang sama (lintas departemen, hanya baca). Superadmin dan PM masih
     * bisa mempersempit lewat filter departemen. Hanya agregat dan daftar
     * ringkas yang dikirim, bukan register penuh tiap modul.
     */
    public function overview(Request $request): JsonResponse
    {
        $user = $request->user();
        abort_unless(
            $user->isSuperAdmin() || $user->hasPermission('dashboard.view'),
            403,
            'Akses ditolak: butuh izin dashboard.view'
        );

        $canFilterDepartment = $user->isSuperAdmin() || $user->role === 'project_manager';
        $summaryQuery = fn (Builder $query, string $res): Builder => $canFilterDepartment
            ? $this->scope($request, $query, $res)
            : $query;

        $joints = $summaryQuery(Joint::query(), 'joints');
        $inspections = $summaryQuery(Inspection::query(), 'inspections');
        $stock = $summaryQuery(MaterialStoring::query(), 'material-storings');
        $testPackages = $summaryQuery(TestPackage::query(), 'test-packages');
        $hse = $summaryQuery(HseLog::query(), 'hse');
        $scopes = $summaryQuery(Scope::query(), 'scopes');
        $daily = $summaryQuery(DailyProgress::query(), 'daily-progress');
        $drawings = $summaryQuery(Drawing::query(), 'drawings');

        $department = $this->requestedDepartment($request);
        $movements = MaterialStockMovement::query()
            ->with('storing:id,item_name,heat_no,location_detail')
            ->when($canFilterDepartment && $department !== null, fn (Builder $query) => $query->where('department_id', $department));

        $projectId = $request->filled('project_id') ? (int) $request->input('project_id') : null;
        if ($projectId !== null) {
            foreach ([$joints, $stock, $testPackages, $hse, $scopes, $daily, $drawings, $movements] as $query) {
                $query->where($query->getModel()->getTable().'.project_id', $projectId);
            }
            $inspections->whereHas('joint', fn (Builder $query) => $query->where('project_id', $projectId));
        }

        $inspectionTotal = (clone $inspections)->count();
        // Reject rate NDT tidak mencampur hasil visual.
        $inspections->whereIn('kind', self::NDT_KINDS);

        $total = (clone $joints)->count();
        $by = (clone $joints)->selectRaw('status, COUNT(*) c')->groupBy('status')->pluck('c', 'status');
        $ndtFail = (clone $inspections)->where('result', 'FAIL')->count();
        $ndtTotal = (clone $inspections)->count();

        return response()->json([
            'joints_total' => $total,
            'joints_by_status' => $by,
            // Satu baris per kombinasi status, shop/field, dan jenis erection.
            // Dashboard menghitung funnel, bobot, dan volume DI dari sini.
            'joint_groups' => $this->overviewJointGroups($joints),
            'scopes' => (clone $scopes)->get(),
            'daily' => (clone $daily)->orderBy('prog_date')->get(),
            'drawings' => (clone $drawings)
                ->orderBy('drawing_no')
                ->get(['id', 'project_id', 'drawing_no', 'title', 'line_no', 'line_service', 'material_spec', 'size_range', 'area', 'sheet', 'rev', 'total_dia_inch', 'total_joints', 'scan_path']),
            'inspections_total' => $inspectionTotal,
            'ndt_total' => $ndtTotal,
            'ndt_reject_pct' => $ndtTotal ? round($ndtFail / $ndtTotal * 100, 1) : 0,
            'stock_alerts' => (clone $stock)->where('status', '!=', 'VOID')
                ->selectRaw('item_name as description, specification as spec, SUM(balance) as bal')
                ->groupBy('item_name', 'specification')
                ->havingRaw('SUM(balance) < 1 OR SUM(balance) < MAX(min_stock_alert)')->get(),
            'stock_moves_total' => (clone $movements)->count(),
            'stock_moves_recent' => (clone $movements)
                ->orderByDesc('occurred_at')->orderByDesc('id')->limit(5)->get()
                ->map(fn (MaterialStockMovement $movement): array => [
                    'id' => $movement->id,
                    'move_date' => $movement->occurred_at?->toDateString(),
                    'kind' => $movement->type,
                    'description' => $movement->storing?->item_name,
                    'qty' => (float) $movement->qty,
                    'unit' => $movement->unit,
                    'heat_no' => $movement->storing?->heat_no,
                    'location' => $movement->to_location ?: $movement->storing?->location_detail,
                ])->values(),
            'test_ready' => (clone $testPackages)->selectRaw('status, COUNT(*) c')->groupBy('status')->pluck('c', 'status'),
            'test_packages_total' => (clone $testPackages)->count(),
            'test_packages_passed' => (clone $testPackages)->whereIn('status', self::TESTED_PACKAGE_STATUSES)->count(),
            'test_packages_recent' => (clone $testPackages)
                ->orderByDesc('id')->limit(5)
                ->get(['id', 'pkg_no', 'system_name', 'status', 'test_pressure_bar', 'schedule_date']),
            'hse_total' => (clone $hse)->count(),
            'hse_open' => (clone $hse)->where('status', 'open')->count(),
            // KPI HSE lintas modul (permit, hazard, TBM, man-hours, LTI) untuk
            // semua role, dengan rumus yang sama seperti /hse-summary.
            'hse' => $this->overviewHse($request, $summaryQuery),
            'charts' => app(ProgressControlService::class)->buildCharts($summaryQuery, $projectId),
        ]);
    }

    /**
     * Muat seluruh data awal dashboard dalam satu request HTTP agar tidak memicu
     * waterfall 13-21 request saat login, refresh, atau ganti proyek.
     */
    public function bootstrap(Request $request): JsonResponse
    {
        $user = $request->user();
        $isSuper = $user->isSuperAdmin();
        $hasAny = static fn (string ...$codes): bool => $isSuper
            || collect($codes)->contains(fn (string $code): bool => $user->hasPermission($code));

        $unwrap = static function ($result) {
            if ($result instanceof JsonResponse) {
                $data = $result->getData(true);
            } elseif ($result instanceof LengthAwarePaginator) {
                $data = $result->items();
            } elseif ($result instanceof Collection) {
                $data = $result->values()->all();
            } else {
                $data = $result;
            }

            if (is_array($data) && isset($data['data']) && isset($data['current_page'])) {
                return $data['data'];
            }

            return $data;
        };

        $safe = static function (callable $fn, $fallback = []) use ($unwrap) {
            try {
                return $unwrap($fn());
            } catch (HttpExceptionInterface $e) {
                if ($e->getStatusCode() === 403) {
                    return $fallback;
                }
                throw $e;
            }
        };

        $canViewHse = $hasAny('hse.view', 'hse.write');
        $canViewDrawings = $hasAny('drawing.view', 'stock.view', 'inspection.view', 'inspection.write', 'joint.view', 'joint.write', 'testpackage.view');

        $payload = [
            'me' => $unwrap(app(AuthController::class)->me($request)),
            'departments' => $isSuper ? $unwrap(app(DepartmentController::class)->index()) : [],
            'overview' => $safe(fn () => $this->overview($request), null),
            'drawings' => $canViewDrawings ? $safe(fn () => $this->index($request, 'drawings')) : [],
            'joints' => $hasAny('joint.view', 'joint.write', 'inspection.view', 'inspection.write', 'testpackage.view', 'testpackage.write', 'stock.view')
                ? $safe(fn () => $this->index($request, 'joints'))
                : [],
            'stock_moves' => $hasAny('stock.view', 'stock.write', 'material_inspection.view', 'material_inspection.write')
                ? $safe(fn () => app(MaterialInventoryController::class)->indexMovements($request))
                : [],
            'inspections' => $hasAny('inspection.view', 'inspection.write')
                ? $safe(fn () => $this->index($request, 'inspections'))
                : [],
            'test_packages' => $hasAny('testpackage.view', 'testpackage.write', 'inspection.view', 'inspection.write')
                ? $safe(fn () => $this->index($request, 'test-packages'))
                : [],
            'scopes' => $safe(fn () => $this->index($request, 'scopes')),
            'projects' => $safe(fn () => $this->index($request, 'projects')),
            'hse' => $canViewHse ? $safe(fn () => $this->index($request, 'hse')) : [],
            'hse_permits' => ($canViewHse || $hasAny('hse.permit.request'))
                ? $safe(fn () => $this->index($request, 'hse-permits'))
                : [],
            'hse_tbm' => $canViewHse ? $safe(fn () => $this->index($request, 'hse-tbm')) : [],
            'hse_manhours' => $canViewHse ? $safe(fn () => $this->index($request, 'hse-manhours')) : [],
            'hse_hazards' => ($canViewHse || $hasAny('hse.hazard.report'))
                ? $safe(fn () => $this->index($request, 'hse-hazards'))
                : [],
        ];

        if ($request->boolean('with_masters') && $canViewDrawings) {
            $payload['masters'] = [
                'line_services' => $safe(fn () => $this->index($request, 'line-services')),
                'system_parameters' => $safe(fn () => $this->index($request, 'system-parameters')),
                'material_standards' => $safe(fn () => $this->index($request, 'material-standards')),
                'pipe_standards' => $safe(fn () => $this->index($request, 'pipe-standards')),
            ];
        }

        return response()->json($payload);
    }

    /**
     * @param  \Closure(Builder, string): Builder  $summaryQuery
     * @return array<string, mixed>
     */
    private function overviewHse(Request $request, \Closure $summaryQuery): array
    {
        $projectId = $request->filled('project_id') ? (int) $request->input('project_id') : null;
        $build = function (Builder $query, string $res) use ($summaryQuery, $projectId): Builder {
            $query = $summaryQuery($query, $res);

            return $projectId ? $query->where($query->getModel()->getTable().'.project_id', $projectId) : $query;
        };

        $service = app(HseService::class);
        $service->expirePermits($projectId);

        $hazards = $build(HseHazard::query(), 'hse-hazards');
        $permits = $build(HsePermit::query(), 'hse-permits');

        return $service->summary(
            $hazards,
            $permits,
            $build(HseTbm::query(), 'hse-tbm'),
            $build(HseManhour::query(), 'hse-manhours'),
            $build(HseLog::query(), 'hse'),
        ) + [
            'overdue_list' => (clone $hazards)
                ->whereIn('status', ['OPEN', 'IN_PROGRESS', 'REOPENED'])
                ->whereNotNull('due_date')
                ->whereDate('due_date', '<', now(HseService::TIMEZONE)->toDateString())
                ->orderBy('due_date')
                ->limit(5)
                ->get(['id', 'hazard_no', 'location', 'severity', 'pic_name', 'pic_company', 'due_date']),
            'expiring_list' => (clone $permits)
                ->where('status', 'APPROVED')
                ->whereBetween('valid_to', [now(), now()->addDays(3)])
                ->orderBy('valid_to')
                ->limit(5)
                ->get(['id', 'permit_no', 'permit_type', 'work_location', 'applicant_name', 'valid_to']),
        ];
    }

    /**
     * Kelompok joint untuk funnel Global Dashboard: satu baris per kombinasi
     * status, shop/field, dan jenis erection. Joint REPAIR dihitung di tahap
     * terakhir yang sudah dicapainya (reached_status), supaya tidak hilang
     * dari funnel: VISUAL_OK bila visual sudah lolos atau NDT gagal, selain
     * itu FITUP_OK untuk bolted dan WELDED untuk sambungan las.
     *
     * @return Collection<int, array{status: string|null, reached_status: string|null, shop_field: string, erection_type: string|null, total: int, dia_inch: float}>
     */
    private function overviewJointGroups(Builder $joints): Collection
    {
        $groups = (clone $joints)
            ->where(fn (Builder $query) => $query->whereNull('status')->orWhere('status', '!=', 'REPAIR'))
            ->selectRaw('status, LOWER(COALESCE(shop_field, \'\')) as shop_field, erection_type, COUNT(*) as total, COALESCE(SUM(size_in), 0) as dia_inch')
            ->groupBy('status', DB::raw('LOWER(COALESCE(shop_field, \'\'))'), 'erection_type')
            ->get()
            ->map(fn ($row): array => [
                'status' => $row->status,
                'reached_status' => $row->status,
                'shop_field' => (string) $row->shop_field,
                'erection_type' => $row->erection_type,
                'total' => (int) $row->total,
                'dia_inch' => (float) $row->dia_inch,
            ]);

        $repairGroups = (clone $joints)
            ->where('status', 'REPAIR')
            ->with('inspections:id,joint_id,kind,result')
            ->get(['id', 'joint_type', 'visual', 'shop_field', 'erection_type', 'size_in'])
            ->groupBy(function (Joint $joint): string {
                $passedVisual = strtoupper((string) $joint->visual) === 'PASS'
                    || $joint->inspections->contains(fn ($inspection): bool => $inspection->kind === 'VISUAL' && $inspection->result === 'PASS');
                $failedNdt = $joint->inspections->contains(
                    fn ($inspection): bool => in_array(strtoupper((string) $inspection->kind), ['RT', 'PT', 'UT', 'MT', 'PMI'], true) && $inspection->result === 'FAIL'
                );
                $reached = match (true) {
                    $passedVisual || $failedNdt => 'VISUAL_OK',
                    strtoupper((string) $joint->joint_type) === 'BOLTED' => 'FITUP_OK',
                    default => 'WELDED',
                };

                return implode('|', [$reached, strtolower((string) $joint->shop_field), (string) $joint->erection_type]);
            })
            ->map(function (Collection $rows, string $key): array {
                [$reached, $shopField, $erectionType] = explode('|', $key);

                return [
                    'status' => 'REPAIR',
                    'reached_status' => $reached,
                    'shop_field' => $shopField,
                    'erection_type' => $erectionType !== '' ? $erectionType : null,
                    'total' => $rows->count(),
                    'dia_inch' => (float) $rows->sum(fn (Joint $joint): float => (float) $joint->size_in),
                ];
            });

        return $groups->concat($repairGroups->values())->values();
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
            } elseif ($milestone->status === 'COMPLETED') {
                $milestone->update([
                    'status' => $doneCount > 0 ? 'IN_PROGRESS' : 'PENDING',
                    'actual_date' => null,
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
        $isManager = $user->isSuperAdmin() || $user->hasPermission('scope.write');

        abort_unless(
            $isManager,
            403,
            'Akses ditolak: hanya Super Admin atau pemegang izin ubah scope yang dapat memberi catatan/teguran.'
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

    private function computeBudgetTotal(array $data, ?BudgetItem $existing = null): float
    {
        $qty = (float) ($data['contract_qty'] ?? $existing?->contract_qty ?? 0);
        $unitPrice = (float) ($data['unit_price'] ?? $existing?->unit_price ?? 0);
        $labor = (float) ($data['labor_cost'] ?? $existing?->labor_cost ?? 0);
        $equipment = (float) ($data['equipment_cost'] ?? $existing?->equipment_cost ?? 0);
        $consumable = (float) ($data['consumable_cost'] ?? $existing?->consumable_cost ?? 0);

        return round(($qty * $unitPrice) + $labor + $equipment + $consumable, 2);
    }

    private function syncMilestoneActivities(ProjectMilestone $milestone, array $activities): void
    {
        $existing = $milestone->activities()->orderBy('id')->get()->keyBy('id');
        $usedIds = [];
        $keptIds = [];
        $startDate = $milestone->start_date ? Carbon::parse($milestone->start_date) : null;

        foreach ($activities as $row) {
            if (! is_array($row)) {
                continue;
            }
            $activityText = trim((string) ($row['activity'] ?? ''));
            if ($activityText === '') {
                continue;
            }
            $timeStart = substr(trim((string) ($row['time_start'] ?? '08:00')), 0, 8);
            $timeEnd = substr(trim((string) ($row['time_end'] ?? '17:00')), 0, 8);
            $dayNo = max(1, (int) ($row['day_number'] ?? 1));
            $workDate = ! empty($row['work_date'])
                ? $row['work_date']
                : ($startDate ? $startDate->copy()->addDays($dayNo - 1)->toDateString() : null);

            $target = null;
            $rowId = isset($row['id']) && is_numeric($row['id']) ? (int) $row['id'] : null;
            if ($rowId && $existing->has($rowId) && ! in_array($rowId, $usedIds, true)) {
                $target = $existing->get($rowId);
            } else {
                $shortText = substr($activityText, 0, 255);
                $target = $existing->first(function (MilestoneActivity $item) use ($usedIds, $dayNo, $timeStart, $shortText): bool {
                    return ! in_array($item->id, $usedIds, true)
                        && (int) $item->day_number === $dayNo
                        && (string) $item->time_start === $timeStart
                        && (string) $item->activity === $shortText;
                });
            }

            $attrs = [
                'day_number' => $dayNo,
                'work_date' => $workDate,
                'time_start' => $timeStart,
                'time_end' => $timeEnd,
                'activity' => substr($activityText, 0, 255),
                'target_output' => isset($row['target_output']) ? substr((string) $row['target_output'], 0, 120) : null,
                'is_done' => array_key_exists('is_done', $row)
                    ? (bool) $row['is_done']
                    : ($target ? (bool) $target->is_done : false),
                'notes' => array_key_exists('notes', $row)
                    ? $row['notes']
                    : $target?->notes,
            ];

            if ($target) {
                $target->update($attrs);
                $usedIds[] = $target->id;
                $keptIds[] = $target->id;
            } else {
                $created = $milestone->activities()->create($attrs);
                $keptIds[] = $created->id;
            }
        }

        if ($keptIds === []) {
            $milestone->activities()->delete();
        } else {
            $milestone->activities()->whereNotIn('id', $keptIds)->delete();
        }
    }
}
