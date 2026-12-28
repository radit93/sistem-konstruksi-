<?php

namespace Tests\Feature;

use App\Models\BillOfMaterial;
use App\Models\BudgetItem;
use App\Models\DailyProgress;
use App\Models\Department;
use App\Models\Drawing;
use App\Models\EngineeringBoq;
use App\Models\HseHazard;
use App\Models\HseLog;
use App\Models\HseManhour;
use App\Models\HsePermit;
use App\Models\HseTbm;
use App\Models\Inspection;
use App\Models\Joint;
use App\Models\LineService;
use App\Models\MaterialAdjustment;
use App\Models\MaterialDocument;
use App\Models\MaterialInspection;
use App\Models\MaterialIssuing;
use App\Models\MaterialReceiving;
use App\Models\MaterialReturn;
use App\Models\MaterialStandard;
use App\Models\MaterialStockMovement;
use App\Models\MaterialStoring;
use App\Models\Permission;
use App\Models\PipeSchedule;
use App\Models\PipeStandard;
use App\Models\PipingClassTemplate;
use App\Models\Project;
use App\Models\ProjectMilestone;
use App\Models\Role;
use App\Models\Scope;
use App\Models\StockMove;
use App\Models\SystemParameter;
use App\Models\TestPackage;
use App\Models\User;
use App\Models\WeldingMap;
use App\Services\MaterialFlowService;
use App\Support\MaterialText;
use Illuminate\Http\UploadedFile;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Hash;
use Illuminate\Support\Facades\RateLimiter;
use Illuminate\Support\Facades\Storage;
use Illuminate\Validation\ValidationException;
use Tests\TestCase;

// ponytail: satu test kontrak frontend<->API; tambah kasus baru di sini, bukan file baru.
// Tiap method login sendiri: guard Sanctum menyimpan user per proses PHP,
// request lintas role dalam satu method saling mengotori (qaqc lolos tulis stock).
class PcmContractTest extends TestCase
{
    protected function setUp(): void
    {
        parent::setUp();

        // The shared demo database does not ship with joint/scope rows. These
        // two rows are the minimum fixtures used by the contract cases below.
        if (! Joint::query()->whereKey(1)->exists()) {
            Joint::query()->insert([
                'id' => 1,
                'department_id' => Department::query()->where('code', 'CONS')->value('id'),
                'drawing_no' => '2428-M-15-MPP-AB-SHT1',
                'line_no' => 'MPP-AB',
                'spool_no' => null,
                'seq' => 1,
                'item_a' => 'Flange SO-RF',
                'spec_a' => 'A105',
                'item_b' => 'Pipe',
                'spec_b' => 'A106-B',
                'size_in' => 2.00,
                'shop_field' => 'Shop',
                'joint_type' => 'SW',
                'method' => 'GTAW',
                'wps' => null,
                'welder' => 'W-005',
                'fit_date' => '2026-07-05',
                'weld_date' => '2026-07-06',
                'visual' => 'PASS',
                'status' => 'VISUAL_OK',
                'created_at' => now(),
                'updated_at' => now(),
            ]);
        }

        // Receiving hanya menerima vendor, area simpan, dan line dari master.
        foreach (['Test Vendor', 'Flow Vendor', 'Qty Vendor', 'Requirement Vendor', 'Report Vendor'] as $vendor) {
            SystemParameter::query()->firstOrCreate(
                ['category' => 'material_vendor', 'name' => $vendor],
                ['code' => strtoupper(str_replace(' ', '_', $vendor)), 'is_active' => true]
            );
        }
        foreach (['Laydown Yard Bay 01', 'Flow Yard', 'Qty Rack', 'Requirement Yard', 'Laydown Test', 'Flow Warehouse', 'Balance Rack', 'Neg Rack'] as $area) {
            SystemParameter::query()->firstOrCreate(
                ['category' => 'storage_area_WORKSHOP', 'name' => $area],
                ['code' => strtoupper(str_replace(' ', '_', $area)), 'is_active' => true]
            );
        }
        if ($projectId = Project::query()->value('id')) {
            LineService::query()->firstOrCreate(
                ['project_id' => $projectId, 'line_no' => '15-MPP-AB'],
                ['service_name' => 'Contract Test Line', 'department_id' => Department::query()->where('code', 'ENG')->value('id')]
            );
        }

        if (! Scope::query()->whereKey(1)->exists()) {
            Scope::query()->insert([
                'id' => 1,
                'department_id' => Department::query()->where('code', 'PMO')->value('id'),
                'scope' => 'A1.1. Carbon Steel Piping',
                'unit' => 'DI',
                'contract_qty' => 37783.91,
                'cumulative_qty' => 0,
                'created_at' => now(),
                'updated_at' => now(),
            ]);
        }
    }

    private function token(string $role): string
    {
        RateLimiter::clear('login-ip|127.0.0.1');
        // project_manager memakai alamat manager@ supaya login lama tetap jalan.
        $email = $role === 'project_manager' ? 'manager@pcm.local' : "$role@pcm.local";
        $res = $this->postJson('/api/login', ['email' => $email, 'password' => 'pcm123']);
        $res->assertOk();

        return $res->json('token');
    }

    public function test_index_returns_arrays(): void
    {
        $mgr = $this->token('project_manager');
        // index mengembalikan array langsung (bukan paginator) — sesuai app.jsx
        foreach ([
            'drawings', 'joints', 'stock', 'inspections', 'test-packages', 'hse', 'scopes', 'progress', 'daily-progress',
            'line-services', 'material-standards', 'piping-class-templates', 'pipe-schedules', 'welding-maps', 'bill-of-materials', 'engineering-boqs', 'document-controls',
            'project-milestones', 'budget-items',
            'material-receivings', 'material-inspections', 'material-storings', 'material-issuings',
        ] as $r) {
            $this->getJson("/api/$r", ['Authorization' => "Bearer $mgr"])->assertOk()->assertJsonIsArray();
        }
    }

    public function test_material_role_writes_material_modules(): void
    {
        $mat = $this->token('material');
        $projectId = Project::query()->value('id');
        $this->assertNotNull($projectId);

        // Test receiving write
        $rec = $this->postJson('/api/material-receivings', [
            'project_id' => $projectId,
            'arrival_date' => '2026-10-15', 'shipment_no' => 'SJ-TEST-001', 'po_no' => 'PO-TEST',
            'vendor' => 'Test Vendor', 'item_name' => 'Test Pipe', 'description' => 'Test Pipe Desc',
            'specification' => 'ASTM A106', 'size' => '4"', 'heat_no' => 'HT-TEST-01', 'qty' => 10,
            'storage_location' => 'Laydown Yard Bay 01',
        ], ['Authorization' => "Bearer $mat"])->assertCreated()->json();
        $this->assertSame('SJ-TEST-001', $rec['shipment_no']);
        MaterialReceiving::where('shipment_no', 'SJ-TEST-001')->delete();

        // Stok manual (opening) hanya untuk pemegang stock.opening; role material
        // harus ditolak agar lot tidak lahir tanpa receiving + inspeksi QC.
        $lot = [
            'project_id' => $projectId,
            'item_code' => 'MAT-TEST-01', 'item_name' => 'Test Storing Item', 'category' => 'PIPE',
            'specification' => 'ASTM A106', 'size' => '4"', 'storage_type' => 'OPEN_YARD',
            'location_detail' => 'Laydown Test', 'stock_in' => 10, 'balance' => 10,
            'opening_reason' => 'Contract test fixture',
        ];
        $this->postJson('/api/material-storings', $lot, ['Authorization' => "Bearer $mat"])
            ->assertStatus(403);

        // Lot dibuat langsung (bukan lewat endpoint opening) agar test ini tetap
        // fokus pada write material tanpa login kedua yang mengotori guard.
        $stock = MaterialStoring::create([
            'project_id' => $projectId, 'item_code' => 'MAT-TEST-01',
            'item_name' => 'Test Storing Item', 'category' => 'PIPE',
            'specification' => 'ASTM A106', 'size' => '4"', 'unit' => 'meter',
            'storage_type' => 'OPEN_YARD', 'storage_site' => 'WORKSHOP',
            'location_detail' => 'Laydown Test', 'stock_in' => 10, 'stock_out' => 0, 'balance' => 10,
            'status' => 'AVAILABLE', 'min_stock_alert' => 1,
            'department_id' => Department::query()->where('code', 'MAT')->value('id'),
        ]);
        $stk = ['id' => $stock->id];
        $this->assertSame('MAT-TEST-01', $stock->item_code);

        // Test issuing write
        $iss = $this->postJson('/api/material-issuings', [
            'project_id' => $projectId, 'material_storing_id' => $stk['id'],
            'issue_date' => '2026-10-16', 'issue_no' => 'MIS-TEST-001', 'requestor' => 'Test Requestor',
            'vendor' => 'Test Vendor', 'description' => 'Test Pipe Desc',
            'schedule_rating' => 'Sch 40', 'qty' => 2,
        ], ['Authorization' => "Bearer $mat"])->assertCreated()->json();
        // Nomor dari klien diabaikan; server menerbitkan MIS-{job_no}-NNN.
        $this->assertStringStartsWith('MIS-', $iss['issue_no']);
        $this->assertNotSame('MIS-TEST-001', $iss['issue_no']);
        $this->assertSame('Test Vendor', $iss['vendor']);
        $this->assertSame('Test Pipe Desc', $iss['description']);
        $this->assertSame('Sch 40', $iss['schedule_rating']);
        MaterialIssuing::whereKey($iss['id'])->delete();
        MaterialStoring::where('item_code', 'MAT-TEST-01')->delete();
    }

    public function test_progress_control_is_readonly_for_milestone_and_budget(): void
    {
        $pm = $this->token('project_manager');

        // Progress Control (read-only) ditolak menulis milestone maupun budget item
        $this->postJson('/api/project-milestones', [
            'code' => 'M-TEST', 'name' => 'Test Milestone', 'phase' => 'Testing', 'weight_pct' => 5,
        ], ['Authorization' => "Bearer $pm"])->assertForbidden();

        $this->postJson('/api/budget-items', [
            'item_code' => 'BUD-TEST', 'scope_description' => 'Test Scope', 'total_budget' => 1000,
        ], ['Authorization' => "Bearer $pm"])->assertForbidden();

        // Superadmin tetap dapat menulis milestone & budget
        $this->app['auth']->forgetGuards();
        $sa = $this->token('superadmin');
        $m = $this->postJson('/api/project-milestones', [
            'code' => 'M-TEST', 'name' => 'Test Milestone', 'phase' => 'Testing', 'weight_pct' => 5,
        ], ['Authorization' => "Bearer $sa"])->assertCreated()->json();
        $this->assertSame('M-TEST', $m['code']);
        ProjectMilestone::where('code', 'M-TEST')->delete();

        $b = $this->postJson('/api/budget-items', [
            'item_code' => 'BUD-TEST', 'scope_description' => 'Test Scope', 'total_budget' => 1000,
        ], ['Authorization' => "Bearer $sa"])->assertCreated()->json();
        $this->assertSame('BUD-TEST', $b['item_code']);
        $this->assertSame('IDR', $b['currency']);
        BudgetItem::where('item_code', 'BUD-TEST')->delete();
    }

    public function test_engineer_writes_engineering_modules(): void
    {
        $eng = $this->token('engineer');

        // Test write line-service
        $ls = $this->postJson('/api/line-services', [
            'line_no' => 'TEST-LINE-99', 'service_name' => 'Test Service', 'fluid_code' => 'TS',
        ], ['Authorization' => "Bearer $eng"])->assertCreated()->json();
        $this->assertSame('TEST-LINE-99', $ls['line_no']);
        LineService::where('line_no', 'TEST-LINE-99')->delete();

        // Test write welding-map
        $wm = $this->postJson('/api/welding-maps', [
            'iso_drawing_no' => 'DWG-TEST-01', 'spool_no' => 'SP-TEST', 'joint_no' => 'W-TEST-01', 'size' => '2"',
        ], ['Authorization' => "Bearer $eng"])->assertCreated()->json();
        $this->assertSame('W-TEST-01', $wm['joint_no']);
        // Test write pipe-standard
        $ps = $this->postJson('/api/pipe-standards', [
            'nps' => '4"', 'dn' => 'DN 100', 'schedule' => 'Sch 40', 'wall_thickness_mm' => 6.02, 'weight_kg_m' => 16.07,
        ], ['Authorization' => "Bearer $eng"])->assertCreated()->json();
        $this->assertSame('4"', $ps['nps']);
        PipeStandard::where('nps', '4"')->delete();

        // Test write drawing with fitup_specs
        $dwg = $this->postJson('/api/drawings', [
            'project_id' => Project::query()->value('id'),
            'drawing_no' => 'DWG-FITUP-01',
            'title' => 'Test Fitup Drawing',
            'line_no' => 'TEST-LINE-01',
            'fitup_specs' => [
                ['size' => '4"', 'schedule' => 'Sch 40', 'material_spec' => 'ASTM A106 Gr. B'],
            ],
        ], ['Authorization' => "Bearer $eng"])->assertCreated()->json();
        $this->assertSame('DWG-FITUP-01', $dwg['drawing_no']);
        $this->assertIsArray($dwg['fitup_specs']);
        Drawing::where('drawing_no', 'DWG-FITUP-01')->delete();
        WeldingMap::where('joint_no', 'W-TEST-01')->delete();
    }

    public function test_overview_shape(): void
    {
        $mgr = $this->token('project_manager');
        $ov = $this->getJson('/api/overview', ['Authorization' => "Bearer $mgr"])->assertOk()->json();
        $this->assertArrayHasKey('joints_total', $ov);
        $this->assertArrayHasKey('joints_by_status', $ov);
        $this->assertArrayHasKey('ndt_reject_pct', $ov);
    }

    public function test_material_write(): void
    {
        $mat = $this->token('material');
        $sm = $this->postJson('/api/stock', [
            'move_date' => '2026-10-12', 'kind' => 'IN', 'description' => 'PIPA KONTRAK-T',
            'spec' => 'A106', 'size' => '2"', 'qty' => 5, 'unit' => 'MTR',
            'location' => 'Yard A', 'heat_no' => 'H-KT', 'po_no' => 'PO-KT', 'requestor' => 'Shop',
        ], ['Authorization' => "Bearer $mat"])->assertCreated()->json();
        $this->assertSame('H-KT', $sm['heat_no']);
        StockMove::where('description', 'PIPA KONTRAK-T')->delete();
    }

    public function test_joint_status_cannot_skip_construction_stage(): void
    {
        $cons = $this->token('fabrication');
        $consDept = Department::where('code', 'CONS')->value('id');
        $joint = Joint::create([
            'joint_no' => 'J-TEST-TRANSITION', 'drawing_no' => 'DWG-TRANSITION', 'spool_no' => 'SP-TRANSITION',
            'size' => '4"', 'schedule' => 'Sch 40', 'joint_type' => 'BW', 'location' => 'Shop',
            'status' => 'FITUP_OK', 'dia_inch' => 4.0, 'department_id' => $consDept,
        ]);

        $this->putJson("/api/joints/{$joint->id}", ['status' => 'NDT_OK'],
            ['Authorization' => "Bearer $cons"])->assertStatus(422);

        $joint->delete();
    }

    public function test_qaqc_guards(): void
    {
        $qc = $this->token('qaqc');
        // qaqc dilarang tulis stock (403), boleh tulis inspections
        $this->postJson('/api/stock', ['kind' => 'IN', 'description' => 'X', 'qty' => 1],
            ['Authorization' => "Bearer $qc"])->assertForbidden();

        $consDept = Department::where('code', 'CONS')->value('id');
        $joint = Joint::create([
            'joint_no' => 'J-TEST-QC',
            'drawing_no' => 'DWG-QC',
            'spool_no' => 'SP-QC',
            'size' => '4"',
            'schedule' => 'Sch 40',
            'joint_type' => 'BW',
            'location' => 'Shop',
            'status' => 'WELDED',
            'dia_inch' => 4.0,
            'department_id' => $consDept,
        ]);

        $insp = $this->postJson('/api/inspections', [
            'joint_id' => $joint->id, 'kind' => 'VISUAL', 'result' => 'PASS', 'defect_type' => 'NONE',
            'report_no' => 'QC-KT', 'insp_date' => '2026-10-12', 'inspector' => 'QC', 'remarks' => 'ok',
        ], ['Authorization' => "Bearer $qc"])->assertCreated()->json();
        $this->assertSame('VISUAL', $insp['kind']);
        $this->assertNotSame('QC-KT', $insp['report_no']);
        Inspection::where('report_no', $insp['report_no'])->delete();
        $joint->delete();
    }

    public function test_testpackage_write(): void
    {
        $tp = $this->token('testpackage');
        $proj = Project::first();

        // Paket tanpa project tidak bisa difilter dan tidak bisa dinilai
        // kesiapannya, jadi server menolaknya.
        $this->postJson('/api/test-packages', [
            'system_name' => 'Tanpa project', 'test_kind' => 'Hydro',
        ], ['Authorization' => "Bearer $tp"])->assertStatus(422);

        $pkg = $this->postJson('/api/test-packages', [
            'project_id' => $proj->id,
            'pkg_no' => 'TP-KT', 'system_name' => 'Sys', 'test_kind' => 'Hydro',
            'test_pressure_bar' => 15, 'holding_time_min' => 60,
            'schedule_date' => '2026-10-20', 'status' => 'planned',
        ], ['Authorization' => "Bearer $tp"])->assertCreated()->json();
        $this->assertSame('Sys', $pkg['system_name']);
        $this->assertSame('DRAFT', $pkg['status']);
        $this->assertSame($proj->id, $pkg['project_id']);
        TestPackage::where('pkg_no', 'TP-KT')->delete();
    }

    public function test_testpackage_joints_and_readiness_gate(): void
    {
        $tp = $this->token('testpackage');
        $proj = Project::first();
        // Seeder tidak membuat drawing; test harus mandiri dari isi DB dev.
        $drawing = Drawing::firstOrCreate(
            ['drawing_no' => 'TEST-ISO-TP-GATE'],
            ['project_id' => $proj->id, 'line_no' => 'TP-GATE', 'area' => 'MPP', 'rev' => '0', 'status' => 'IFC']
        );

        $joint = Joint::create([
            'drawing_no' => $drawing->drawing_no,
            'line_no' => 'TP-GATE',
            'spool_no' => 'TP-GATE-SP',
            'seq' => 1,
            'status' => 'VISUAL_OK',
            'department_id' => Department::where('code', 'CONS')->value('id'),
        ]);

        // Nomor paket dibuat otomatis dan joint tersimpan sebagai anggota paket.
        $pkg = $this->postJson('/api/test-packages', [
            'project_id' => $proj->id,
            'system_name' => 'Gate System',
            'test_kind' => 'Hydrostatic Test',
            'test_pressure_bar' => 15,
            'holding_time_min' => 60,
            'punch_list_open' => 0,
            'blinds_installed' => true,
            'joint_ids' => [$joint->id],
        ], ['Authorization' => "Bearer $tp"])->assertCreated()->json();

        // Paket baru tidak boleh langsung tercatat lulus, dan nomor paket unik.
        $this->postJson('/api/test-packages', [
            'project_id' => $proj->id, 'system_name' => 'Lompat', 'status' => 'PASSED',
        ], ['Authorization' => "Bearer $tp"])->assertStatus(422);
        $this->postJson('/api/test-packages', [
            'project_id' => $proj->id, 'system_name' => 'Kembar', 'pkg_no' => $pkg['pkg_no'],
        ], ['Authorization' => "Bearer $tp"])->assertStatus(422)->assertJsonValidationErrors('pkg_no');

        $this->assertStringStartsWith('TP-'.$proj->job_no.'-', $pkg['pkg_no']);
        $this->assertSame('DRAFT', $pkg['status']);
        $this->assertSame('Hydro', $pkg['test_kind']);
        $this->assertCount(1, $pkg['joints']);

        // Joint belum NDT OK: READY_FOR_TEST harus ditolak.
        $this->putJson("/api/test-packages/{$pkg['id']}", [
            'status' => 'READY_FOR_TEST',
        ], ['Authorization' => "Bearer $tp"])->assertStatus(422);

        // Joint yang sama tidak boleh masuk paket lain yang belum ditutup.
        $this->postJson('/api/test-packages', [
            'project_id' => $proj->id,
            'system_name' => 'Duplikat',
            'joint_ids' => [$joint->id],
        ], ['Authorization' => "Bearer $tp"])->assertStatus(422);

        // Setelah NDT bersih, gate terbuka dan alur status berjalan.
        $joint->update(['status' => 'NDT_OK']);

        $this->putJson("/api/test-packages/{$pkg['id']}", [
            'status' => 'READY_FOR_TEST',
        ], ['Authorization' => "Bearer $tp"])->assertOk()->assertJsonPath('status', 'READY_FOR_TEST');

        $this->putJson("/api/test-packages/{$pkg['id']}", [
            'status' => 'CLOSED',
        ], ['Authorization' => "Bearer $tp"])->assertStatus(422);

        foreach (['TEST_IN_PROGRESS', 'PASSED', 'REINSTATED', 'CLOSED'] as $status) {
            $this->putJson("/api/test-packages/{$pkg['id']}", [
                'status' => $status,
            ], ['Authorization' => "Bearer $tp"])->assertOk()->assertJsonPath('status', $status);

            if ($status === 'PASSED') {
                // Paket lulus menandai joint-nya TESTED.
                $this->assertSame('TESTED', $joint->fresh()->status);

                // Simpan ulang form tanpa perubahan (format angka beda) tetap boleh.
                $this->putJson("/api/test-packages/{$pkg['id']}", [
                    'test_pressure_bar' => '15', 'holding_time_min' => '60',
                ], ['Authorization' => "Bearer $tp"])->assertOk();

                // Isi paket terkunci setelah uji.
                $this->putJson("/api/test-packages/{$pkg['id']}", [
                    'test_pressure_bar' => 1,
                ], ['Authorization' => "Bearer $tp"])->assertStatus(422);
            }
        }

        // Rekaman yang sudah diuji tidak boleh dihapus.
        $this->deleteJson("/api/test-packages/{$pkg['id']}", [], [
            'Authorization' => "Bearer $tp",
        ])->assertStatus(422);

        DB::table('joint_test_package')->where('test_package_id', $pkg['id'])->delete();
        TestPackage::whereKey($pkg['id'])->delete();
        $joint->delete();
    }

    public function test_hse_write(): void
    {
        $hse = $this->token('hse');
        $proj = Project::first();

        // Data HSE wajib punya project; tanpa itu baris tidak bisa difilter
        // dan KPI akan mencampur semua pekerjaan.
        $this->postJson('/api/hse', [
            'log_date' => '2026-10-12', 'kind' => 'tbm', 'description' => 'Briefing tanpa project',
        ], ['Authorization' => "Bearer $hse"])->assertStatus(422);

        $log = $this->postJson('/api/hse', [
            'project_id' => $proj->id,
            'log_date' => '2026-10-12', 'kind' => 'tbm', 'description' => 'Briefing KT',
            'action_taken' => 'APD', 'status' => 'open', 'pic' => 'Mandor',
            'due_date' => '2026-10-15',
        ], ['Authorization' => "Bearer $hse"])->assertCreated()->json();

        $this->assertSame('APD', $log['action_taken']);
        $this->assertSame($proj->id, $log['project_id']);
        $this->assertStringStartsWith('HSE-', $log['log_no']);

        HseLog::where('description', 'Briefing KT')->delete();
    }

    // Hazard adalah register lintas departemen: Construction boleh melapor
    // walau PIC-nya dari perusahaan lain, dan QA/QC tetap bisa melihatnya.
    public function test_hazard_report_is_cross_department(): void
    {
        $con = $this->token('construction');
        $proj = Project::first();

        $hazard = $this->postJson('/api/hse-hazards', [
            'project_id' => $proj->id,
            'found_date' => '2026-11-17',
            'location' => 'Line MPP-AB',
            'category' => 'UNSAFE_CONDITION',
            'severity' => 'HIGH',
            'description' => 'Tangga akses tanpa railing',
            'due_date' => '2026-11-20',
            'pic_user_id' => '',
            'pic_name' => 'Mandor Subcon',
            'pic_company' => 'PT Subcon Jaya',
        ], ['Authorization' => "Bearer $con"])->assertCreated()->json();

        $this->assertSame('OPEN', $hazard['status']);
        $this->assertSame(
            Department::where('code', 'HSE')->value('id'),
            $hazard['department_id'],
            'department_id harus milik HSE agar temuan tidak hilang dari layar HSE.'
        );
        $this->assertSame(
            Department::where('code', 'CONS')->value('id'),
            $hazard['reporter_department_id'],
            'Departemen pelapor disimpan terpisah.'
        );
        $this->assertSame('PT Subcon Jaya', $hazard['pic_company']);
        $this->assertStringStartsWith('HZD-', $hazard['hazard_no']);

        // Role non-HSE tidak boleh membuka log/permit/man-hours lengkap.
        $this->getJson('/api/hse', ['Authorization' => "Bearer $con"])->assertForbidden();

        $this->app['auth']->forgetGuards();
        $qaqc = $this->token('qaqc');
        $rows = $this->getJson(
            '/api/hse-hazards?project_id='.$proj->id,
            ['Authorization' => "Bearer $qaqc"]
        )->assertOk()->json();

        $this->assertTrue(
            collect($rows)->contains('id', $hazard['id']),
            'QA/QC harus bisa membaca temuan lintas departemen.'
        );

        HseHazard::whereKey($hazard['id'])->delete();
    }

    // PIC hanya boleh menindaklanjuti baris yang ditugaskan kepadanya; HSE
    // memegang keputusan akhir (CLOSED / REOPENED).
    public function test_hazard_respond_is_limited_to_assigned_pic(): void
    {
        $proj = Project::first();
        $pic = User::where('email', 'construction@pcm.local')->firstOrFail();
        $hseUser = User::where('email', 'hse@pcm.local')->firstOrFail();

        $hazard = HseHazard::create([
            'project_id' => $proj->id,
            'hazard_no' => 'HZD-KT-'.uniqid(),
            'found_date' => '2026-11-17',
            'location' => 'Shop Fabrikasi',
            'category' => 'UNSAFE_ACT',
            'severity' => 'MEDIUM',
            'description' => 'Pekerja tanpa safety glasses',
            'due_date' => '2026-11-19',
            'pic_user_id' => $pic->id,
            'pic_name' => $pic->name,
            'status' => 'OPEN',
            'department_id' => Department::where('code', 'HSE')->value('id'),
        ]);

        try {
            $eng = $this->token('engineer');
            $this->putJson("/api/hse-hazards/{$hazard->id}", [
                'status' => 'IN_PROGRESS', 'corrective_action' => 'Tegur pekerja',
            ], ['Authorization' => "Bearer $eng"])->assertForbidden();

            $this->app['auth']->forgetGuards();
            $con = $this->token('construction');

            // Resolved wajib punya tindakan perbaikan.
            $this->putJson("/api/hse-hazards/{$hazard->id}", [
                'status' => 'RESOLVED',
            ], ['Authorization' => "Bearer $con"])->assertStatus(422);

            // PIC tidak boleh menutup sendiri.
            $this->putJson("/api/hse-hazards/{$hazard->id}", [
                'status' => 'CLOSED', 'corrective_action' => 'Safety glasses dibagikan',
            ], ['Authorization' => "Bearer $con"])->assertForbidden();

            $resolved = $this->putJson("/api/hse-hazards/{$hazard->id}", [
                'status' => 'RESOLVED',
                'corrective_action' => 'Safety glasses dibagikan dan briefing ulang',
            ], ['Authorization' => "Bearer $con"])->assertOk()->json();

            $this->assertSame('RESOLVED', $resolved['status']);
            $this->assertStringContainsString('Safety glasses', $resolved['corrective_action']);

            // PIC tidak boleh mengganti foto before [H-2].
            $this->put("/api/hse-hazards/{$hazard->id}", [
                'corrective_action' => 'Safety glasses dibagikan dan briefing ulang',
                'photo_before_file' => UploadedFile::fake()->image('before.jpg'),
            ], ['Authorization' => "Bearer $con", 'Accept' => 'application/json'])->assertOk();
            $this->assertNull($hazard->fresh()->photo_before);

            $this->app['auth']->forgetGuards();
            $hse = $this->token('hse');

            $closed = $this->putJson("/api/hse-hazards/{$hazard->id}", [
                'status' => 'CLOSED',
                'verification_note' => 'Bukti after diterima',
            ], ['Authorization' => "Bearer $hse"])->assertOk()->json();

            $this->assertSame('CLOSED', $closed['status']);
            $this->assertSame($hseUser->id, $closed['verified_by']);
            $this->assertNotNull($closed['verified_at']);

            // Ganti PIC internal ke PIC eksternal: string kosong harus menjadi null.
            $external = $this->putJson("/api/hse-hazards/{$hazard->id}", [
                'pic_user_id' => '',
                'pic_name' => 'Mandor Subcon',
                'pic_company' => 'PT Subcon Jaya',
            ], ['Authorization' => "Bearer $hse"])->assertOk()->json();

            $this->assertNull($external['pic_user_id']);
            $this->assertNull($external['pic_department_id']);
            $this->assertSame('PT Subcon Jaya', $external['pic_company']);
        } finally {
            $hazard->delete();
        }
    }

    public function test_permit_approval_requires_hse_approve_permission(): void
    {
        $hse = $this->token('hse');
        $proj = Project::first();

        $permit = $this->postJson('/api/hse-permits', [
            'project_id' => $proj->id,
            'permit_type' => 'HOT_WORK',
            'work_location' => 'Shop Fabrikasi',
            'line_no' => 'MPP-AB',
            'work_scope' => 'Pengelasan spool',
            'applicant_name' => 'Mandor Subcon',
            'applicant_company' => 'PT Subcon Jaya',
            'valid_from' => '2026-11-17 08:00:00',
            'valid_to' => '2026-11-17 17:00:00',
        ], ['Authorization' => "Bearer $hse"])->assertCreated()->json();

        $this->assertSame('PENDING', $permit['status']);
        $this->assertStringStartsWith('PTW-', $permit['permit_no']);

        try {
            $this->app['auth']->forgetGuards();
            $eng = $this->token('engineer');
            $this->postJson(
                "/api/hse-permits/{$permit['id']}/approve",
                [],
                ['Authorization' => "Bearer $eng"]
            )->assertForbidden();

            // PM punya hse.approve (verifikasi hazard), tapi keputusan permit
            // hanya oleh anggota departemen HSE, bukan atasan.
            $this->app['auth']->forgetGuards();
            $pm = $this->token('project_manager');
            $this->postJson(
                "/api/hse-permits/{$permit['id']}/approve",
                [],
                ['Authorization' => "Bearer $pm"]
            )->assertForbidden();

            // Anggota HSE lain menyetujui; disimulasikan langsung di model.
            HsePermit::whereKey($permit['id'])->update(['status' => 'APPROVED', 'approved_at' => now()]);

            // Edit biasa tidak bisa memalsukan status/persetujuan.
            $this->app['auth']->forgetGuards();
            $hse = $this->token('hse');
            $this->putJson("/api/hse-permits/{$permit['id']}", [
                'status' => 'pending',
            ], ['Authorization' => "Bearer $hse"])->assertStatus(422);

            // Mengubah isi permit yang sudah disetujui wajib disetujui ulang.
            $edited = $this->putJson("/api/hse-permits/{$permit['id']}", [
                'valid_to' => '2026-11-18 17:00:00',
                'approved_by' => 999,
            ], ['Authorization' => "Bearer $hse"])->assertOk()->json();
            $this->assertSame('PENDING', $edited['status']);
            $this->assertNull($edited['approved_by']);

            // Permit baru selalu PENDING walau klien mengirim APPROVED.
            $forged = $this->postJson('/api/hse-permits', [
                'project_id' => $proj->id, 'permit_type' => 'HOT_WORK', 'work_location' => 'Shop',
                'work_scope' => 'Las', 'applicant_name' => 'X', 'status' => 'APPROVED',
                'valid_from' => '2026-11-17 08:00:00', 'valid_to' => '2026-11-17 17:00:00',
            ], ['Authorization' => "Bearer $hse"])->assertCreated()->json();
            $this->assertSame('PENDING', $forged['status']);
            HsePermit::whereKey($forged['id'])->delete();
        } finally {
            HsePermit::whereKey($permit['id'])->delete();
        }
    }

    public function test_hse_summary_is_data_driven(): void
    {
        $hse = $this->token('hse');
        $proj = Project::first();

        $manhour = $this->postJson('/api/hse-manhours', [
            'project_id' => $proj->id,
            'work_date' => '2026-11-17',
            'area' => 'Shop Fabrikasi',
            'contractor' => 'PT Subcon Jaya',
            'worker_count' => 10,
            'work_hours' => 8,
        ], ['Authorization' => "Bearer $hse"])->assertCreated()->json();

        // Total dihitung server, bukan dikirim klien.
        $this->assertEqualsWithDelta(80, (float) $manhour['manhours'], 0.01);

        $tbm = $this->postJson('/api/hse-tbm', [
            'project_id' => $proj->id,
            'tbm_date' => '2026-11-17',
            'shift' => 'PAGI',
            'location' => 'Shop Fabrikasi',
            'topic' => 'APD dan housekeeping',
            'attendee_list' => json_encode([
                ['name' => 'Budi', 'company' => 'PT Subcon Jaya'],
                ['name' => 'Slamet', 'company' => 'PCM'],
            ]),
        ], ['Authorization' => "Bearer $hse"])->assertCreated()->json();

        $this->assertSame(2, (int) $tbm['attendees_count']);

        try {
            $summary = $this->getJson(
                '/api/hse-summary?project_id='.$proj->id,
                ['Authorization' => "Bearer $hse"]
            )->assertOk()->json();

            $this->assertGreaterThanOrEqual(80, (float) $summary['manhours']['total']);
            $this->assertGreaterThanOrEqual(1, (int) $summary['manhours']['days_recorded']);
            $this->assertGreaterThanOrEqual(1, (int) $summary['tbm']['total']);
            $this->assertGreaterThanOrEqual(2, (int) $summary['tbm']['attendees_total']);
            $this->assertArrayHasKey('overdue', $summary['hazards']);
            $this->assertArrayHasKey('expired', $summary['permits']);
        } finally {
            HseManhour::whereKey($manhour['id'])->delete();
            HseTbm::whereKey($tbm['id'])->delete();
        }
    }

    /**
     * Safe man-hours adalah angka KPI. Server harus menolak baris dobel dan
     * nilai yang tidak mungkin (jam > 24, pekerja 0) supaya KPI tidak bisa
     * "digenjot" tanpa sengaja.
     */
    public function test_manhours_reject_duplicate_and_unreasonable_values(): void
    {
        $hse = $this->token('hse');
        $proj = Project::first();

        $payload = [
            'project_id' => $proj->id,
            'work_date' => '2026-11-18',
            'area' => 'MPP Area',
            'contractor' => 'PT Subcon Jaya',
            'worker_count' => 10,
            'work_hours' => 8,
        ];

        $created = $this->postJson('/api/hse-manhours', $payload, [
            'Authorization' => "Bearer $hse",
        ])->assertCreated()->json();

        try {
            $this->postJson('/api/hse-manhours', $payload, [
                'Authorization' => "Bearer $hse",
            ])->assertStatus(422);

            $this->postJson('/api/hse-manhours', array_merge($payload, ['work_hours' => 30]), [
                'Authorization' => "Bearer $hse",
            ])->assertStatus(422);

            $this->postJson('/api/hse-manhours', array_merge($payload, ['worker_count' => 0]), [
                'Authorization' => "Bearer $hse",
            ])->assertStatus(422);

            // Baris yang sama boleh diperbarui; dirinya sendiri bukan duplikat.
            $this->putJson("/api/hse-manhours/{$created['id']}", ['notes' => 'revisi'], [
                'Authorization' => "Bearer $hse",
            ])->assertOk();

            // Area berbeda adalah pekerjaan berbeda, jadi boleh disimpan.
            $this->postJson('/api/hse-manhours', array_merge($payload, ['area' => 'Tank Farm Area']), [
                'Authorization' => "Bearer $hse",
            ])->assertCreated();
        } finally {
            HseManhour::where('project_id', $proj->id)
                ->whereDate('work_date', '2026-11-18')
                ->delete();
        }
    }

    // BOQ dan progres harian adalah artefak Project Management. Sejak department
    // scoping, construction tidak lagi menulis ke dua tabel milik PMO.
    public function test_construction_cannot_write_boq(): void
    {
        $pmoDept = Department::where('code', 'PMO')->value('id');
        $scope = Scope::create([
            'scope' => 'Test Scope',
            'unit' => 'joint',
            'contract_qty' => 10,
            'cumulative_qty' => 0,
            'department_id' => $pmoDept,
        ]);

        $con = $this->token('fabrication');
        $this->postJson('/api/daily-progress', [
            'prog_date' => '2026-10-12', 'scope' => 'Test Scope',
            'qty' => 7, 'team' => 'construction',
        ], ['Authorization' => "Bearer $con"])->assertForbidden();
        $this->putJson("/api/scopes/{$scope->id}", ['cumulative_qty' => 7],
            ['Authorization' => "Bearer $con"])->assertForbidden();

        $scope->delete();
    }

    public function test_progress_control_cannot_write_progress_while_superadmin_can(): void
    {
        $pmoDept = Department::where('code', 'PMO')->value('id');
        $scope = Scope::create([
            'scope' => 'Test Scope PM',
            'unit' => 'joint',
            'contract_qty' => 10,
            'cumulative_qty' => 0,
            'department_id' => $pmoDept,
        ]);

        $pm = $this->token('project_manager');
        $this->postJson('/api/daily-progress', [
            'prog_date' => '2026-10-12', 'scope' => 'Test Scope PM',
            'qty' => 7, 'team' => 'project_manager',
        ], ['Authorization' => "Bearer $pm"])->assertForbidden();
        $this->putJson("/api/scopes/{$scope->id}", ['cumulative_qty' => 7],
            ['Authorization' => "Bearer $pm"])->assertForbidden();

        $this->app['auth']->forgetGuards();
        $sa = $this->token('superadmin');
        $this->postJson('/api/daily-progress', [
            'prog_date' => '2026-10-12', 'scope' => 'Test Scope PM',
            'qty' => 7, 'team' => 'superadmin',
        ], ['Authorization' => "Bearer $sa"])->assertCreated();
        $this->putJson("/api/scopes/{$scope->id}", ['cumulative_qty' => 7],
            ['Authorization' => "Bearer $sa"])->assertOk();
        $cum = $this->getJson("/api/scopes/{$scope->id}", ['Authorization' => "Bearer $pm"])->assertOk()->json('cumulative_qty');
        $this->assertEquals(7, $cum);
        DailyProgress::where('scope', 'Test Scope PM')->where('qty', 7)->delete();
        $scope->delete();
    }

    public function test_department_scoping_blocks_cross_department_read(): void
    {
        // Joint milik departemen CONS. Material (MAT) tidak boleh melihatnya.
        $mat = $this->token('material');
        $this->getJson('/api/joints', ['Authorization' => "Bearer $mat"])
            ->assertOk()->assertJsonCount(0);

        // QA/QC punya joint.cross, jadi tetap melihat joint construction.
        $qc = $this->token('qaqc');
        $this->getJson('/api/joints', ['Authorization' => "Bearer $qc"])
            ->assertOk();
    }

    public function test_superadmin_sees_every_department(): void
    {
        $sa = $this->token('superadmin');
        $this->getJson('/api/joints', ['Authorization' => "Bearer $sa"])
            ->assertOk()->assertJsonCount(Joint::count());
        $this->getJson('/api/admin/departments', ['Authorization' => "Bearer $sa"])
            ->assertOk()->assertJsonCount(Department::count());
    }

    public function test_admin_area_is_closed_to_operational_roles(): void
    {
        $eng = $this->token('engineer');
        $this->getJson('/api/admin/users', ['Authorization' => "Bearer $eng"])->assertForbidden();
        $this->postJson('/api/admin/users', [], ['Authorization' => "Bearer $eng"])->assertForbidden();
    }

    public function test_unauthenticated_401(): void
    {
        // tanpa token -> 401 (method sendiri = app fresh, tanpa sisa auth)
        $this->getJson('/api/joints')->assertUnauthorized();
    }

    public function test_material_flow_request_inspect_stock_issue_cancel(): void
    {
        $suffix = substr(uniqid(), -6);
        $shipment = "SJ-FLOW-{$suffix}";
        $report = "MIR-FLOW-{$suffix}";
        $materialReport = "MIR-MAT-{$suffix}";
        $issue = "MIS-FLOW-{$suffix}";
        $overIssue = "MIS-OVER-{$suffix}";
        $heat = "HT-FLOW-{$suffix}";

        $receiving = null;
        $inspection = null;
        $stock = null;
        $issuing = null;

        try {
            $mat = $this->token('material');
            $projectId = Project::query()->value('id');
            $this->assertNotNull($projectId);

            $rec = $this->postJson('/api/material-receivings', [
                'project_id' => $projectId,
                'arrival_date' => '2026-10-20',
                'shipment_no' => $shipment,
                'line_no' => '15-MPP-AB',
                'po_no' => 'PO-FLOW',
                'vendor' => 'Flow Vendor',
                'item_name' => 'Flow Pipe',
                'category' => 'PIPE',
                'description' => 'Flow test pipe',
                'specification' => 'ASTM A106',
                'size' => '4"',
                'schedule_rating' => 'Sch 40',
                'heat_no' => $heat,
                'qty' => 10,
                'unit' => 'meter',
                'packing_type' => 'Bundle',
                'storage_type' => 'OPEN_YARD',
                'storage_location' => 'Flow Yard',
            ], ['Authorization' => "Bearer {$mat}"])->assertCreated()->json();

            $receiving = MaterialReceiving::findOrFail($rec['id']);
            $this->assertSame('RECEIVED', $receiving->status);

            $this->postJson(
                "/api/material-receivings/{$receiving->id}/request-inspection",
                [],
                ['Authorization' => "Bearer {$mat}"]
            )->assertOk();

            $this->assertSame('REQUESTED', $receiving->fresh()->status);

            // 2026-12-17: Material menginspeksi sendiri; QA/QC tidak lagi memegang hasil inspeksi material.
            // Sanctum caches the resolved user per test process; clear it before
            // switching role so the next token is actually evaluated.
            $this->app['auth']->forgetGuards();
            $this->postJson('/api/material-inspections', [
                'material_receiving_id' => $receiving->id,
                'report_no' => $materialReport,
                'inspection_date' => '2026-10-20',
                'inspector_name' => 'QA/QC User',
                'item_name' => 'Flow Pipe',
                'heat_no' => $heat,
                'result' => 'ACCEPTED',
            ], ['Authorization' => "Bearer {$this->token('qaqc')}"])->assertForbidden();

            $this->app['auth']->forgetGuards();
            $qc = $this->token('material');

            $insp = $this->postJson('/api/material-inspections', [
                'material_receiving_id' => $receiving->id,
                'report_no' => $report,
                'inspection_date' => '2026-10-20',
                'inspector_name' => 'QC Inspector',
                'item_name' => 'Flow Pipe',
                'heat_no' => $heat,
                'visual_check' => 'PASS',
                'dimension_check' => 'PASS',
                'mtc_check' => 'PASS',
                'result' => 'ACCEPTED',
                'accepted_qty' => 10,
            ], ['Authorization' => "Bearer {$qc}"])->assertCreated()->json();

            $inspection = MaterialInspection::findOrFail($insp['id']);
            $this->assertSame('ACCEPTED', $inspection->result);

            $receiving->refresh();
            $this->assertSame('ACCEPTED', $receiving->status);
            $this->assertSame(10.0, (float) $receiving->accepted_qty);

            $stock = MaterialStoring::where('receiving_id', $receiving->id)->firstOrFail();
            $this->assertSame('AVAILABLE', $stock->status);
            $this->assertSame(10.0, (float) $stock->stock_in);
            $this->assertSame(10.0, (float) $stock->balance);
            $this->assertDatabaseHas('material_stock_movements', [
                'material_storing_id' => $stock->id,
                'type' => 'IN',
                'reference_type' => 'inspection',
                'reference_id' => $inspection->id,
            ]);

            $this->app['auth']->forgetGuards();
            $mat = $this->token('material');

            $stockDetail = $this->getJson(
                "/api/material-storings/{$stock->id}",
                ['Authorization' => "Bearer {$mat}"]
            )->assertOk()->json();

            $this->assertCount(1, $stockDetail['movements']);
            $this->assertSame('inspection', $stockDetail['movements'][0]['reference_type']);

            $this->postJson("/api/material-storings/{$stock->id}/transfer", [
                'storage_type' => 'WAREHOUSE',
                'location_detail' => 'Flow Warehouse',
                'notes' => 'E2E transfer',
            ], ['Authorization' => "Bearer {$mat}"])->assertOk();

            $this->assertSame('WAREHOUSE', $stock->fresh()->storage_type);
            $this->assertDatabaseHas('material_stock_movements', [
                'material_storing_id' => $stock->id,
                'type' => 'TRANSFER',
                'to_location' => 'Flow Warehouse',
            ]);

            $this->postJson('/api/material-issuings', [
                'project_id' => $projectId,
                'material_storing_id' => $stock->id,
                'issue_date' => '2026-10-20',
                'issue_no' => $overIssue,
                'requestor' => 'Flow Team',
                'target_spool_no' => 'SP-FLOW',
                'target_line_no' => '15-MPP-AB',
                'drawing_no' => 'FLOW-ISO',
                'qty' => 20,
                'unit' => 'meter',
                'issued_by' => 'Material Control',
            ], ['Authorization' => "Bearer {$mat}"])->assertStatus(422);

            $this->assertSame(10.0, (float) $stock->fresh()->balance);

            $iss = $this->postJson('/api/material-issuings', [
                'project_id' => $projectId,
                'material_storing_id' => $stock->id,
                'issue_date' => '2026-10-20',
                'issue_no' => $issue,
                'requestor' => 'Flow Team',
                'target_spool_no' => 'SP-FLOW',
                'target_line_no' => '15-MPP-AB',
                'drawing_no' => 'FLOW-ISO',
                'qty' => 4,
                'unit' => 'meter',
                'issued_by' => 'Material Control',
            ], ['Authorization' => "Bearer {$mat}"])->assertCreated()->json();

            $issuing = MaterialIssuing::findOrFail($iss['id']);
            $this->assertSame($stock->id, $issuing->material_storing_id);
            $this->assertSame(6.0, (float) $stock->fresh()->balance);
            $this->assertSame(4.0, (float) $stock->fresh()->stock_out);

            $this->deleteJson(
                "/api/material-issuings/{$issuing->id}",
                [],
                ['Authorization' => "Bearer {$mat}"]
            )->assertOk();

            $issuing->refresh();
            $this->assertSame('CANCELLED', $issuing->status);
            $this->assertSame(10.0, (float) $stock->fresh()->balance);
            $this->assertSame(0.0, (float) $stock->fresh()->stock_out);
        } finally {
            if ($issuing) {
                $issuing->delete();
            }

            MaterialIssuing::where('issue_no', $overIssue)->delete();

            if ($stock) {
                MaterialStockMovement::where('material_storing_id', $stock->id)->delete();
                $stock->delete();
            }

            if ($inspection) {
                $inspection->delete();
            }

            MaterialInspection::where('report_no', $materialReport)->delete();

            if ($receiving) {
                $receiving->delete();
            }
        }
    }

    public function test_material_adjustment_return_and_cancel_keep_stock_balance_consistent(): void
    {
        $suffix = substr(uniqid(), -6);
        $itemCode = "MAT-BAL-{$suffix}";
        $stock = null;

        try {
            $projectId = Project::query()->value('id');
            $this->assertNotNull($projectId);
            $mat = $this->token('material');
            $auth = ['Authorization' => "Bearer {$mat}"];
            $admin = $this->token('superadmin');

            $stk = $this->postJson('/api/material-storings', [
                'project_id' => $projectId, 'item_code' => $itemCode, 'item_name' => 'Balance Pipe',
                'category' => 'PIPE', 'specification' => 'ASTM A106', 'size' => '4"', 'unit' => 'meter',
                'storage_type' => 'WAREHOUSE', 'location_detail' => 'Balance Rack', 'stock_in' => 100,
                'opening_reason' => 'Contract test fixture',
            ], ['Authorization' => "Bearer {$admin}"])->assertCreated()->json();
            $stock = MaterialStoring::findOrFail($stk['id']);

            $issue = function (string $issueNo, float $qty) use ($stock, $projectId, $auth): MaterialIssuing {
                $iss = $this->postJson('/api/material-issuings', [
                    'project_id' => $projectId, 'material_storing_id' => $stock->id, 'issue_date' => '2026-11-20',
                    'issue_no' => $issueNo, 'requestor' => 'Balance Team', 'qty' => $qty, 'unit' => 'meter',
                ], $auth)->assertCreated()->json();

                return MaterialIssuing::findOrFail($iss['id']);
            };
            $adjust = function (float $delta) use ($stock, $projectId, $auth): int {
                $this->travel(2)->seconds();

                return $this->postJson('/api/material-adjustments', [
                    'project_id' => $projectId, 'material_storing_id' => $stock->id,
                    'qty_delta' => $delta, 'reason' => 'Stock opname',
                ], $auth)->assertCreated()->json('id');
            };

            // An approved write-off must survive later issuing and cancellation.
            $writeOff = $adjust(-10);
            $this->postJson("/api/material-adjustments/{$writeOff}/approve", [], $auth)->assertOk();
            $this->assertSame(90.0, (float) $stock->fresh()->balance);

            $first = $issue("MIS-BAL-A-{$suffix}", 5);
            $this->assertSame(85.0, (float) $stock->fresh()->balance);
            $this->deleteJson("/api/material-issuings/{$first->id}", [], $auth)->assertOk();
            $this->assertSame(90.0, (float) $stock->fresh()->balance);

            // Only PENDING adjustments can be rejected or approved.
            $this->postJson("/api/material-adjustments/{$writeOff}/reject", [], $auth)->assertStatus(422);
            $this->assertDatabaseHas('material_adjustments', ['id' => $writeOff, 'status' => 'APPROVED']);

            $gain = $adjust(3);
            $this->postJson("/api/material-adjustments/{$gain}/reject", [], $auth)->assertOk();
            $this->postJson("/api/material-adjustments/{$gain}/approve", [], $auth)->assertStatus(422);
            $this->assertSame(90.0, (float) $stock->fresh()->balance);

            // A returned issuing cannot be cancelled, so its qty is never credited twice.
            $second = $issue("MIS-BAL-B-{$suffix}", 10);
            $this->postJson('/api/material-returns', [
                'project_id' => $projectId, 'material_issuing_id' => $second->id, 'qty' => 10, 'condition' => 'GOOD',
            ], $auth)->assertCreated();
            $this->assertSame(90.0, (float) $stock->fresh()->balance);
            $this->deleteJson("/api/material-issuings/{$second->id}", [], $auth)->assertStatus(422);
            $this->assertSame(90.0, (float) $stock->fresh()->balance);

            // A cancelled issuing cannot receive a return.
            $third = $issue("MIS-BAL-C-{$suffix}", 4);
            $this->deleteJson("/api/material-issuings/{$third->id}", [], $auth)->assertOk();
            $this->postJson('/api/material-returns', [
                'project_id' => $projectId, 'material_issuing_id' => $third->id, 'qty' => 4, 'condition' => 'GOOD',
            ], $auth)->assertStatus(422);
            $this->assertSame(90.0, (float) $stock->fresh()->balance);
        } finally {
            if ($stock) {
                MaterialReturn::where('material_storing_id', $stock->id)->delete();
                MaterialAdjustment::where('material_storing_id', $stock->id)->delete();
                MaterialIssuing::where('material_storing_id', $stock->id)->delete();
                MaterialStockMovement::where('material_storing_id', $stock->id)->delete();
                $stock->delete();
            }
        }
    }

    public function test_material_inspection_qty_and_manual_lot_are_validated(): void
    {
        $suffix = substr(uniqid(), -6);
        $shipment = "SJ-QTY-{$suffix}";
        $receiving = null;
        $stock = null;

        try {
            $projectId = Project::query()->value('id');
            $this->assertNotNull($projectId);
            $mat = $this->token('material');
            $admin = $this->token('superadmin');

            // Manual lots cannot create stock out of negative numbers.
            $this->postJson('/api/material-storings', [
                'project_id' => $projectId, 'item_code' => "MAT-NEG-{$suffix}", 'item_name' => 'Negative Pipe',
                'category' => 'PIPE', 'specification' => 'ASTM A106', 'size' => '4"', 'unit' => 'meter',
                'storage_type' => 'WAREHOUSE', 'location_detail' => 'Neg Rack', 'stock_in' => -5, 'stock_out' => -10,
                'opening_reason' => 'Contract test fixture',
            ], ['Authorization' => "Bearer {$admin}"])->assertStatus(422)->assertJsonValidationErrors(['stock_in', 'stock_out']);
            $this->assertDatabaseMissing('material_storings', ['item_code' => "MAT-NEG-{$suffix}"]);

            $rec = $this->postJson('/api/material-receivings', [
                'project_id' => $projectId, 'arrival_date' => '2026-11-20', 'shipment_no' => $shipment,
                'po_no' => 'PO-QTY', 'vendor' => 'Qty Vendor', 'item_name' => 'Qty Pipe', 'description' => 'Qty test pipe', 'category' => 'PIPE',
                'specification' => 'ASTM A106', 'size' => '4"', 'heat_no' => "HT-QTY-{$suffix}", 'qty' => 10,
                'unit' => 'meter', 'storage_type' => 'WAREHOUSE', 'storage_location' => 'Qty Rack',
            ], ['Authorization' => "Bearer {$mat}"])->assertCreated()->json();
            $receiving = MaterialReceiving::findOrFail($rec['id']);
            $this->postJson("/api/material-receivings/{$receiving->id}/request-inspection", [], ['Authorization' => "Bearer {$mat}"])->assertOk();

            $this->app['auth']->forgetGuards();
            $qc = $this->token('material');
            $inspection = [
                'material_receiving_id' => $receiving->id, 'report_no' => "MIR-QTY-{$suffix}",
                'inspection_date' => '2026-11-20', 'inspector_name' => 'QC Inspector', 'item_name' => 'Qty Pipe',
                'heat_no' => "HT-QTY-{$suffix}", 'result' => 'ACCEPTED',
            ];

            // QC cannot accept more than what physically arrived.
            $this->postJson('/api/material-inspections', $inspection + ['accepted_qty' => 1000], ['Authorization' => "Bearer {$qc}"])
                ->assertStatus(422)->assertJsonValidationErrors(['accepted_qty']);
            $this->assertDatabaseMissing('material_storings', ['receiving_id' => $receiving->id]);

            $inspectionId = $this->postJson('/api/material-inspections', $inspection + ['accepted_qty' => 10], ['Authorization' => "Bearer {$qc}"])
                ->assertCreated()->json('id');
            $stock = MaterialStoring::where('receiving_id', $receiving->id)->firstOrFail();

            $this->app['auth']->forgetGuards();
            $mat = $this->token('material');
            $iss = $this->postJson('/api/material-issuings', [
                'project_id' => $projectId, 'material_storing_id' => $stock->id, 'issue_date' => '2026-11-20',
                'issue_no' => "MIS-QTY-{$suffix}", 'requestor' => 'Qty Team', 'qty' => 4, 'unit' => 'meter',
            ], ['Authorization' => "Bearer {$mat}"])->assertCreated()->json();
            $this->postJson('/api/material-returns', [
                'project_id' => $projectId, 'material_issuing_id' => $iss['id'], 'qty' => 4, 'condition' => 'GOOD',
            ], ['Authorization' => "Bearer {$mat}"])->assertCreated();
            $this->assertSame(14.0, (float) $stock->fresh()->stock_in);
            $this->assertSame(10.0, (float) $stock->fresh()->balance);

            // Re-saving the inspection keeps the returned qty in stock.
            $this->app['auth']->forgetGuards();
            $qc = $this->token('material');
            $this->putJson("/api/material-inspections/{$inspectionId}", ['notes' => 'Catatan revisi'], ['Authorization' => "Bearer {$qc}"])->assertOk();
            $this->assertSame(14.0, (float) $stock->fresh()->stock_in);
            $this->assertSame(10.0, (float) $stock->fresh()->balance);
        } finally {
            if ($stock) {
                MaterialReturn::where('material_storing_id', $stock->id)->delete();
                MaterialIssuing::where('material_storing_id', $stock->id)->delete();
                MaterialStockMovement::where('material_storing_id', $stock->id)->delete();
                $stock->delete();
            }

            if ($receiving) {
                MaterialInspection::where('material_receiving_id', $receiving->id)->delete();
                $receiving->delete();
            }
        }
    }

    public function test_material_receiving_form_uses_master_options(): void
    {
        $suffix = substr(uniqid(), -6);
        $receiving = null;
        $stock = null;

        try {
            $projectId = Project::query()->value('id');
            $mat = $this->token('material');
            $auth = ['Authorization' => "Bearer {$mat}"];

            $this->getJson('/api/material-masters/storage-sites', $auth)->assertOk()
                ->assertJsonFragment(['code' => 'SUBCON', 'name' => 'Sub Con']);
            $this->getJson('/api/material-masters/storage-areas?site=SUBCON', $auth)->assertOk()
                ->assertJsonFragment(['name' => 'Gudang Sub Con']);

            $payload = [
                'project_id' => $projectId, 'arrival_date' => '2026-11-20', 'shipment_no' => "SJ-MST-{$suffix}",
                'po_no' => 'PO-MST', 'vendor' => 'Test Vendor', 'item_name' => 'Master Pipe', 'description' => 'Master test pipe',
                'specification' => 'ASTM A106', 'size' => '4"', 'heat_no' => "HT-MST-{$suffix}", 'qty' => 6, 'unit' => 'meter',
                'line_no' => '15-MPP-AB', 'packing_type' => 'Bundle', 'storage_site' => 'SUBCON',
                'storage_type' => 'WAREHOUSE', 'storage_location' => 'Gudang Sub Con', 'work_location' => 'MPP Area',
            ];

            $this->postJson('/api/material-receivings', ['qty' => 2.5] + $payload, $auth)
                ->assertStatus(422)->assertJsonValidationErrors(['qty']);
            $this->postJson('/api/material-receivings', ['vendor' => 'Vendor Asal Ketik'] + $payload, $auth)
                ->assertStatus(422)->assertJsonValidationErrors(['vendor']);
            $this->postJson('/api/material-receivings', ['storage_location' => 'Laydown Yard Bay 01'] + $payload, $auth)
                ->assertStatus(422)->assertJsonValidationErrors(['storage_location']);
            $this->postJson('/api/material-receivings', ['work_location' => 'Area Karangan'] + $payload, $auth)
                ->assertStatus(422)->assertJsonValidationErrors(['work_location']);

            $receiving = MaterialReceiving::findOrFail(
                $this->postJson('/api/material-receivings', $payload, $auth)->assertCreated()->json('id')
            );
            $this->assertSame('SUBCON', $receiving->storage_site);
            $this->assertSame('MPP Area', $receiving->work_location);

            $this->postJson("/api/material-receivings/{$receiving->id}/request-inspection", [], $auth)->assertOk();
            $this->app['auth']->forgetGuards();
            $qc = $this->token('material');
            $this->postJson('/api/material-inspections', [
                'material_receiving_id' => $receiving->id, 'report_no' => "MIR-MST-{$suffix}", 'inspection_date' => '2026-11-20',
                'inspector_name' => 'QC Inspector', 'item_name' => 'Master Pipe', 'heat_no' => "HT-MST-{$suffix}",
                'result' => 'ACCEPTED', 'accepted_qty' => 6,
            ], ['Authorization' => "Bearer {$qc}"])->assertCreated();

            $stock = MaterialStoring::where('receiving_id', $receiving->id)->firstOrFail();
            $this->assertSame('SUBCON', $stock->storage_site);
            $this->assertSame('Gudang Sub Con', $stock->location_detail);
        } finally {
            if ($stock) {
                MaterialStockMovement::where('material_storing_id', $stock->id)->delete();
                $stock->delete();
            }

            if ($receiving) {
                MaterialInspection::where('material_receiving_id', $receiving->id)->delete();
                $receiving->delete();
            }
        }
    }

    public function test_material_storing_uses_storage_site_masters_for_lots_and_transfer(): void
    {
        $suffix = substr(uniqid(), -6);
        $itemCode = "MAT-SITE-{$suffix}";
        $stock = null;

        try {
            $projectId = Project::query()->value('id');
            $mat = $this->token('material');
            $auth = ['Authorization' => "Bearer {$mat}"];
            $admin = $this->token('superadmin');
            $adminAuth = ['Authorization' => "Bearer {$admin}"];
            $lot = [
                'project_id' => $projectId, 'item_code' => $itemCode, 'item_name' => 'Site Pipe', 'category' => 'PIPE',
                'specification' => 'ASTM A106', 'size' => '4"', 'unit' => 'meter', 'storage_site' => 'SUBCON',
                'storage_type' => 'WAREHOUSE', 'location_detail' => 'Gudang Sub Con', 'stock_in' => 8, 'min_stock_alert' => 2,
                'opening_reason' => 'Contract test fixture',
            ];

            $this->postJson('/api/material-storings', ['stock_in' => 7.5] + $lot, $adminAuth)
                ->assertStatus(422)->assertJsonValidationErrors(['stock_in']);
            $this->postJson('/api/material-storings', ['location_detail' => 'Laydown Yard Bay 01'] + $lot, $adminAuth)
                ->assertStatus(422)->assertJsonValidationErrors(['location_detail']);
            $this->postJson('/api/material-storings', ['unit' => 'ember'] + $lot, $adminAuth)
                ->assertStatus(422)->assertJsonValidationErrors(['unit']);

            $stock = MaterialStoring::findOrFail($this->postJson('/api/material-storings', $lot, $adminAuth)->assertCreated()->json('id'));
            $this->assertSame('SUBCON', $stock->storage_site);

            // Area tujuan harus milik lokasi simpan tujuan.
            $this->postJson("/api/material-storings/{$stock->id}/transfer", [
                'storage_site' => 'IN_SITE', 'storage_type' => 'OPEN_YARD', 'location_detail' => 'Gudang Sub Con',
            ], $auth)->assertStatus(422)->assertJsonValidationErrors(['location_detail']);

            $this->postJson("/api/material-storings/{$stock->id}/transfer", [
                'storage_site' => 'IN_SITE', 'storage_type' => 'OPEN_YARD', 'location_detail' => 'Laydown Area Site', 'notes' => 'Kirim ke site',
            ], $auth)->assertOk();

            $stock->refresh();
            $this->assertSame('IN_SITE', $stock->storage_site);
            $this->assertSame('Laydown Area Site', $stock->location_detail);
            $this->assertSame(8.0, (float) $stock->balance);
            $this->assertDatabaseHas('material_stock_movements', [
                'material_storing_id' => $stock->id, 'type' => 'TRANSFER',
                'from_location' => 'Gudang Sub Con', 'to_location' => 'Laydown Area Site',
                'notes' => 'Lokasi simpan: Sub Con → In Site. Kirim ke site',
            ]);
        } finally {
            if ($stock) {
                MaterialStockMovement::where('material_storing_id', $stock->id)->delete();
                $stock->delete();
            }
            MaterialStoring::where('item_code', $itemCode)->delete();
        }
    }

    public function test_material_requirement_dashboard_links_bom_stock_and_issuing(): void
    {
        $suffix = substr(uniqid(), -6);
        $standardCode = "STD-REQ-{$suffix}";
        $shipment = "SJ-REQ-{$suffix}";
        $report = "MIR-REQ-{$suffix}";
        $issueOne = "MIS-REQ-A-{$suffix}";
        $issueTwo = "MIS-REQ-B-{$suffix}";
        $heat = "HT-REQ-{$suffix}";
        $drawingNo = "ISO-REQ-{$suffix}";

        $standard = null;
        $drawing = null;
        $bom = null;
        $receiving = null;
        $inspection = null;
        $stock = null;

        try {
            $projectId = Project::query()->value('id');
            $this->assertNotNull($projectId);

            $eng = $this->token('engineer');

            $std = $this->postJson('/api/material-standards', [
                'code' => $standardCode,
                'category' => 'Pipe',
                'specification' => 'ASTM A106 Gr. B Requirement Test',
                'material_group' => 'Carbon Steel',
                'rating_class' => 'N/A',
                'schedule' => 'Sch 40',
                'size_range' => '4"',
                'description' => 'Standar uji rekonsiliasi requirement.',
            ], ['Authorization' => "Bearer {$eng}"])->assertCreated()->json();

            $standard = MaterialStandard::findOrFail($std['id']);

            $drw = $this->postJson('/api/drawings', [
                'project_id' => $projectId,
                'drawing_no' => $drawingNo,
                'line_no' => '15-MPP-AB',
                'title' => 'Requirement reconciliation test',
                'status' => 'IFC',
            ], ['Authorization' => "Bearer {$eng}"])->assertCreated()->json();

            $drawing = Drawing::findOrFail($drw['id']);

            $bomData = $this->postJson('/api/bill-of-materials', [
                'project_id' => $projectId,
                'drawing_id' => $drawing->id,
                'material_standard_id' => $standard->id,
                'spool_no' => 'SP-REQ',
                'item_no' => '1',
                'component_type' => 'Pipe',
                'description' => 'BOM requirement pipe',
                'size' => '4"',
                'rating_sch' => 'Sch 40',
                'material_spec' => 'ASTM A106 Gr. B BOM',
                'qty' => 10,
                'unit' => 'meter',
            ], ['Authorization' => "Bearer {$eng}"])->assertCreated()->json();

            $bom = BillOfMaterial::findOrFail($bomData['id']);

            $this->app['auth']->forgetGuards();
            $mat = $this->token('material');

            $rec = $this->postJson('/api/material-receivings', [
                'project_id' => $projectId,
                'arrival_date' => '2026-10-22',
                'shipment_no' => $shipment,
                'line_no' => '15-MPP-AB',
                'po_no' => 'PO-REQ',
                'vendor' => 'Requirement Vendor',
                'item_name' => 'Requirement flow pipe',
                'category' => 'PIPE',
                'material_standard_id' => $standard->id,
                'description' => 'Requirement flow pipe',
                'specification' => 'ASTM A106 Gr. B',
                'size' => '4"',
                'schedule_rating' => 'Sch 40',
                'heat_no' => $heat,
                'qty' => 10,
                'unit' => 'meter',
                'storage_type' => 'OPEN_YARD',
                'storage_location' => 'Requirement Yard',
            ], ['Authorization' => "Bearer {$mat}"])->assertCreated()->json();

            $receiving = MaterialReceiving::findOrFail($rec['id']);

            $this->postJson(
                "/api/material-receivings/{$receiving->id}/request-inspection",
                [],
                ['Authorization' => "Bearer {$mat}"]
            )->assertOk();

            $this->app['auth']->forgetGuards();
            $qc = $this->token('material');

            $insp = $this->postJson('/api/material-inspections', [
                'material_receiving_id' => $receiving->id,
                'report_no' => $report,
                'inspection_date' => '2026-10-22',
                'inspector_name' => 'QC Requirement',
                'item_name' => 'Requirement flow pipe',
                'heat_no' => $heat,
                'visual_check' => 'PASS',
                'dimension_check' => 'PASS',
                'mtc_check' => 'PASS',
                'result' => 'ACCEPTED',
                'accepted_qty' => 10,
            ], ['Authorization' => "Bearer {$qc}"])->assertCreated()->json();

            $inspection = MaterialInspection::findOrFail($insp['id']);
            $stock = MaterialStoring::where('receiving_id', $receiving->id)->firstOrFail();

            $this->assertSame((int) $standard->id, (int) $stock->material_standard_id);

            $this->app['auth']->forgetGuards();
            $mat = $this->token('material');

            $firstIssue = $this->postJson('/api/material-issuings', [
                'project_id' => $projectId,
                'material_storing_id' => $stock->id,
                'drawing_id' => $drawing->id,
                'bom_id' => $bom->id,
                'issue_date' => '2026-10-22',
                'issue_no' => $issueOne,
                'requestor' => 'Requirement Team',
                'target_spool_no' => 'SP-REQ',
                'target_line_no' => '15-MPP-AB',
                'drawing_no' => $drawingNo,
                'qty' => 6,
                'unit' => 'meter',
                'issued_by' => 'Material Control',
            ], ['Authorization' => "Bearer {$mat}"])->assertCreated()->json();

            $firstIssuing = MaterialIssuing::findOrFail($firstIssue['id']);
            $this->assertSame((int) $bom->id, (int) $firstIssuing->bom_id);
            $this->assertSame((int) $drawing->id, (int) $firstIssuing->drawing_id);
            $this->assertSame((int) $standard->id, (int) $firstIssuing->material_standard_id);
            $this->assertSame($stock->item_name, $firstIssuing->item_name);
            $this->assertSame($stock->specification, $firstIssuing->specification);

            $requirements = $this->getJson(
                "/api/material-requirements?drawing_id={$drawing->id}",
                ['Authorization' => "Bearer {$mat}"]
            )->assertOk()->json();

            $this->assertSame(1, $requirements['summary']['total_lines']);
            $this->assertSame(1, $requirements['summary']['shortage_lines']);
            $this->assertCount(1, $requirements['rows']);

            $row = $requirements['rows'][0];
            $this->assertSame($standardCode, $row['standard_code']);
            $this->assertSame(10.0, (float) $row['required_qty']);
            $this->assertSame(6.0, (float) $row['issued_qty']);
            $this->assertSame(4.0, (float) $row['remaining_qty']);
            $this->assertSame(4.0, (float) $row['stock_balance']);
            $this->assertSame(10.0, (float) $row['received_qty']);
            $this->assertSame('SHORTAGE', $row['status']);
            $this->assertSame('STOCK_READY', $row['procurement']);

            $projectRequirements = $this->getJson(
                "/api/material-requirements?project_id={$projectId}&drawing_id={$drawing->id}",
                ['Authorization' => "Bearer {$mat}"]
            )->assertOk()->json();

            $this->assertCount(1, $projectRequirements['rows']);
            $this->assertSame(4.0, (float) $projectRequirements['rows'][0]['stock_balance']);

            $this->putJson(
                "/api/material-issuings/{$firstIssuing->id}",
                ['qty' => 7],
                ['Authorization' => "Bearer {$mat}"]
            )->assertOk();

            $updatedRequirements = $this->getJson(
                "/api/material-requirements?drawing_id={$drawing->id}",
                ['Authorization' => "Bearer {$mat}"]
            )->assertOk()->json();

            $this->assertSame(7.0, (float) $updatedRequirements['rows'][0]['issued_qty']);
            $this->assertSame(3.0, (float) $updatedRequirements['rows'][0]['stock_balance']);

            $this->postJson('/api/material-issuings', [
                'project_id' => $projectId,
                'material_storing_id' => $stock->id,
                'drawing_id' => $drawing->id,
                'bom_id' => $bom->id,
                'issue_date' => '2026-10-22',
                'issue_no' => $issueTwo,
                'requestor' => 'Requirement Team',
                'target_spool_no' => 'SP-REQ',
                'target_line_no' => '15-MPP-AB',
                'drawing_no' => $drawingNo,
                'qty' => 3,
                'unit' => 'meter',
                'issued_by' => 'Material Control',
            ], ['Authorization' => "Bearer {$mat}"])->assertCreated();

            $requirements = $this->getJson(
                "/api/material-requirements?drawing_id={$drawing->id}",
                ['Authorization' => "Bearer {$mat}"]
            )->assertOk()->json();

            $this->assertSame(0, $requirements['summary']['shortage_lines']);
            $this->assertSame(1, $requirements['summary']['fulfilled_lines']);
            $this->assertSame(10.0, (float) $requirements['rows'][0]['issued_qty']);
            $this->assertSame(0.0, (float) $requirements['rows'][0]['remaining_qty']);
            $this->assertSame('FULFILLED', $requirements['rows'][0]['status']);

            $this->app['auth']->forgetGuards();
            $eng = $this->token('engineer');
            $this->getJson(
                "/api/material-requirements?drawing_id={$drawing->id}",
                ['Authorization' => "Bearer {$eng}"]
            )->assertForbidden();
        } finally {
            MaterialIssuing::whereIn('issue_no', [$issueOne, $issueTwo])->delete();

            if ($stock) {
                MaterialStockMovement::where('material_storing_id', $stock->id)->delete();
                $stock->delete();
            }

            if ($inspection) {
                $inspection->delete();
            }

            if ($receiving) {
                $receiving->delete();
            }

            if ($bom) {
                $bom->delete();
            }

            if ($drawing) {
                $drawing->delete();
            }

            if ($standard) {
                $standard->delete();
            }
        }
    }

    public function test_material_reports_and_document_uploads(): void
    {
        Storage::fake('local');

        $suffix = substr(uniqid(), -6);
        $shipment = "SJ-REPORT-{$suffix}";
        $issueNo = "MIS-REPORT-{$suffix}";
        $itemCode = "MAT-REPORT-{$suffix}";
        $location = "Report Yard {$suffix}";

        $receiving = null;
        $issuing = null;
        $stock = null;

        try {
            SystemParameter::query()->firstOrCreate(
                ['category' => 'storage_area_WORKSHOP', 'name' => $location],
                ['code' => "REPORT_YARD_{$suffix}", 'is_active' => true]
            );
            $mat = $this->token('material');
            $projectId = Project::query()->value('id');
            $this->assertNotNull($projectId);

            $rec = $this->postJson('/api/material-receivings', [
                'project_id' => $projectId,
                'arrival_date' => '2026-10-22',
                'shipment_no' => $shipment,
                'line_no' => '15-MPP-AB',
                'po_no' => 'PO-REPORT',
                'vendor' => 'Report Vendor',
                'item_name' => 'Report Pipe',
                'category' => 'PIPE',
                'description' => 'Report test pipe',
                'specification' => 'ASTM A106',
                'size' => '4"',
                'schedule_rating' => 'Sch 40',
                'heat_no' => "HT-REPORT-{$suffix}",
                'mtc_no' => "MTC-REPORT-{$suffix}",
                'qty' => 8,
                'unit' => 'meter',
                'storage_type' => 'OPEN_YARD',
                'storage_location' => $location,
            ], ['Authorization' => "Bearer {$mat}"])->assertCreated()->json();

            $receiving = MaterialReceiving::findOrFail($rec['id']);

            $packing = $this->post('/api/material-documents', [
                'documentable_type' => 'receiving',
                'documentable_id' => $receiving->id,
                'category' => 'PACKING_LIST',
                'notes' => 'Packing list report test',
                'file' => UploadedFile::fake()->create('packing-list.pdf', 120, 'application/pdf'),
            ], ['Authorization' => "Bearer {$mat}"])->assertCreated()->json();

            $this->assertSame('packing-list.pdf', $packing['original_name']);
            $this->assertSame('Packing List', $packing['category_label']);
            $this->assertStringContainsString('/api/material-documents/', $packing['download_url']);

            $receivingDocuments = $this->getJson(
                "/api/material-documents?documentable_type=receiving&documentable_id={$receiving->id}",
                ['Authorization' => "Bearer {$mat}"]
            )->assertOk()->assertJsonCount(1)->json();

            $packingPath = MaterialDocument::findOrFail($receivingDocuments[0]['id'])->file_path;
            Storage::disk('local')->assertExists($packingPath);

            $this->get(
                "/api/material-documents/{$receivingDocuments[0]['id']}/download",
                ['Authorization' => "Bearer {$mat}"]
            )->assertOk();

            $stockRow = [
                'project_id' => $projectId,
                'item_code' => $itemCode,
                'item_name' => 'Report stock item',
                'category' => 'PIPE',
                'specification' => 'ASTM A106',
                'size' => '4"',
                'schedule_rating' => 'Sch 40',
                'heat_no' => "HT-REPORT-{$suffix}",
                'storage_type' => 'OPEN_YARD',
                'location_detail' => $location,
                'stock_in' => 5,
                'balance' => 5,
                'unit' => 'meter',
                'min_stock_alert' => 2,
                'department_id' => Department::query()->where('code', 'MAT')->value('id'),
            ];

            $stock = MaterialStoring::create($stockRow + ['stock_out' => 0, 'status' => 'AVAILABLE', 'storage_site' => 'WORKSHOP']);

            $this->post('/api/material-documents', [
                'documentable_type' => 'storing',
                'documentable_id' => $stock->id,
                'category' => 'MAPPING',
                'file' => UploadedFile::fake()->create('site-plan.pdf', 180, 'application/pdf'),
            ], ['Authorization' => "Bearer {$mat}"])->assertCreated();

            $issue = $this->postJson('/api/material-issuings', [
                'project_id' => $projectId,
                'material_storing_id' => $stock->id,
                'issue_date' => '2026-10-22',
                'issue_no' => $issueNo,
                'requestor' => 'Report Team',
                'target_spool_no' => 'SP-REPORT',
                'target_line_no' => '15-MPP-AB',
                'drawing_no' => 'REPORT-ISO',
                'qty' => 2,
                'unit' => 'meter',
                'issued_by' => 'Material Control',
            ], ['Authorization' => "Bearer {$mat}"])->assertCreated()->json();

            $issuing = MaterialIssuing::findOrFail($issue['id']);
            $issueNo = $issuing->issue_no;

            $receivingReport = $this->getJson(
                "/api/material-reports/receiving?project_id={$projectId}&search={$shipment}",
                ['Authorization' => "Bearer {$mat}"]
            )->assertOk()->json();

            $this->assertSame('Material Receiving Report', $receivingReport['meta']['title']);
            $this->assertSame(1, $receivingReport['summary']['total_batches']);
            $this->assertCount(1, $receivingReport['rows']);
            $this->assertSame($shipment, $receivingReport['rows'][0]['shipment_no']);
            $this->assertSame(1, $receivingReport['rows'][0]['documents_count']);

            $issuingReport = $this->getJson(
                "/api/material-reports/issuing?project_id={$projectId}&search={$issueNo}",
                ['Authorization' => "Bearer {$mat}"]
            )->assertOk()->json();

            $this->assertSame(1, $issuingReport['summary']['total_slips']);
            $this->assertSame('ISSUED', $issuingReport['rows'][0]['status']);
            $this->assertSame($issueNo, $issuingReport['rows'][0]['issue_no']);

            $stockReport = $this->getJson(
                "/api/material-reports/stock?project_id={$projectId}&search={$itemCode}",
                ['Authorization' => "Bearer {$mat}"]
            )->assertOk()->json();

            $this->assertSame(1, $stockReport['summary']['total_items']);
            $this->assertSame($itemCode, $stockReport['rows'][0]['item_code']);
            $this->assertSame(3.0, (float) $stockReport['rows'][0]['balance']);
            $this->assertSame(1, $stockReport['rows'][0]['documents_count']);

            $acceptedOnly = $this->getJson(
                "/api/material-reports/receiving?project_id={$projectId}&search={$shipment}&status=ACCEPTED",
                ['Authorization' => "Bearer {$mat}"]
            )->assertOk()->json();

            $this->assertSame(0, $acceptedOnly['summary']['total_batches']);

            $warehouseStock = $this->getJson(
                "/api/material-reports/stock?project_id={$projectId}&search={$itemCode}&storage_type=WAREHOUSE",
                ['Authorization' => "Bearer {$mat}"]
            )->assertOk()->json();

            $this->assertSame(0, $warehouseStock['summary']['total_items']);

            $lowStock = $this->getJson(
                "/api/material-reports/stock?project_id={$projectId}&search={$itemCode}&stock_status=LOW",
                ['Authorization' => "Bearer {$mat}"]
            )->assertOk()->json();

            $this->assertSame(0, $lowStock['summary']['total_items']);

            $mapReport = $this->getJson(
                "/api/material-reports/location-map?project_id={$projectId}&search={$itemCode}",
                ['Authorization' => "Bearer {$mat}"]
            )->assertOk()->json();

            $this->assertSame(1, $mapReport['summary']['total_locations']);
            $this->assertSame(1, $mapReport['summary']['mapping_documents']);
            $this->assertSame($location, $mapReport['rows'][0]['location_detail']);
            $this->assertSame($itemCode, $mapReport['rows'][0]['items'][0]['item_code']);
            $this->assertCount(1, $mapReport['rows'][0]['mapping_documents']);

            $this->app['auth']->forgetGuards();
            $eng = $this->token('engineer');

            $this->getJson(
                "/api/material-reports/stock?project_id={$projectId}&search={$itemCode}",
                ['Authorization' => "Bearer {$eng}"]
            )->assertForbidden();

            $this->app['auth']->forgetGuards();

            $this->deleteJson(
                "/api/material-documents/{$receivingDocuments[0]['id']}",
                [],
                ['Authorization' => "Bearer {$mat}"]
            )->assertOk();

            $this->assertSame(0, MaterialDocument::whereKey($receivingDocuments[0]['id'])->count());
            Storage::disk('local')->assertMissing($packingPath);
        } finally {
            SystemParameter::query()->where('category', 'storage_area_WORKSHOP')->where('name', $location)->delete();

            if ($issuing) {
                $issuing->delete();
            }

            if ($stock) {
                $stock->documents()->get()->each->delete();
                MaterialStockMovement::where('material_storing_id', $stock->id)->delete();
                $stock->delete();
            }

            if ($receiving) {
                $receiving->documents()->get()->each->delete();
                $receiving->delete();
            }
        }
    }

    public function test_engineer_generates_auto_bom(): void
    {
        $eng = $this->token('engineer');
        $drawing = Drawing::create([
            'drawing_no' => 'TEST-ISO-01',
            'line_no' => '15-MPP-AB',
            'area' => 'MPP',
            'rev' => '0',
            'status' => 'IFC',
            'size_range' => '4"-8"',
            'total_dia_inch' => 10.00,
            'total_joints' => 5,
        ]);

        try {
            $first = $this->postJson("/api/drawings/{$drawing->id}/generate-bom", [], [
                'Authorization' => "Bearer {$eng}",
            ])->assertOk()->assertJsonStructure(['message', 'piping_class', 'count', 'items']);

            $count = $first->json('count');
            $this->assertGreaterThan(0, $count);
            $this->assertSame($count, BillOfMaterial::where('drawing_id', $drawing->id)->where('source', 'GENERATED')->count());
            $this->assertSame('SP-01', $first->json('items.0.spool_no'));

            // Generate ulang harus mengganti draft lama, bukan menduplikasi.
            $this->postJson("/api/drawings/{$drawing->id}/generate-bom", [], [
                'Authorization' => "Bearer {$eng}",
            ])->assertOk();

            $this->assertSame($count, BillOfMaterial::where('drawing_id', $drawing->id)->where('source', 'GENERATED')->count());

            // Material Control tidak boleh men-generate BOM (butuh drawing.write).
            $this->app['auth']->forgetGuards();
            $mat = $this->token('material');

            $this->postJson("/api/drawings/{$drawing->id}/generate-bom", [], [
                'Authorization' => "Bearer {$mat}",
            ])->assertForbidden();
        } finally {
            BillOfMaterial::where('drawing_id', $drawing->id)->delete();
            $drawing->delete();
        }
    }

    public function test_auto_bom_pipe_rows_use_pipe_schedule_master(): void
    {
        $eng = $this->token('engineer');
        $createdSchedule = ! PipeSchedule::query()
            ->where('nominal_size', '4')
            ->where('schedule', 'Sch 40')
            ->exists();

        $schedule = PipeSchedule::firstOrCreate(
            ['nominal_size' => '4', 'schedule' => 'Sch 40'],
            ['nps_mm' => 100, 'od_mm' => 114.30, 'wall_mm' => 6.02, 'weight_kg_m' => 16.07]
        );

        $drawing = Drawing::create([
            'drawing_no' => 'TEST-ISO-PS-01',
            'line_no' => '15-MPP-AB',
            'area' => 'MPP',
            'rev' => '0',
            'status' => 'IFC',
            'size_range' => '4"-8"',
            'total_dia_inch' => 10.00,
            'total_joints' => 5,
        ]);

        try {
            $this->postJson("/api/drawings/{$drawing->id}/generate-bom", [], [
                'Authorization' => "Bearer {$eng}",
            ])->assertOk();

            $pipe = BillOfMaterial::query()
                ->where('drawing_id', $drawing->id)
                ->where('component_type', 'Pipe')
                ->first();

            $this->assertNotNull($pipe);
            $this->assertSame((float) $schedule->od_mm, (float) $pipe->od_mm);
            $this->assertSame((float) $schedule->wall_mm, (float) $pipe->wall_mm);
            $this->assertSame(
                round((float) $pipe->qty * (float) $schedule->weight_kg_m, 2),
                (float) $pipe->weight_kg
            );
        } finally {
            BillOfMaterial::where('drawing_id', $drawing->id)->delete();
            $drawing->delete();

            if ($createdSchedule) {
                $schedule->delete();
            }
        }
    }

    public function test_auto_bom_fitting_rows_use_fitting_standard_master(): void
    {
        $eng = $this->token('engineer');

        $drawing = Drawing::create([
            'drawing_no' => 'TEST-ISO-FIT-01',
            'line_no' => '15-MPP-AB',
            'area' => 'MPP',
            'rev' => '0',
            'status' => 'IFC',
            'size_range' => '4"-8"',
            'total_dia_inch' => 10.00,
            'total_joints' => 5,
        ]);

        try {
            $this->postJson("/api/drawings/{$drawing->id}/generate-bom", [], [
                'Authorization' => "Bearer {$eng}",
            ])->assertOk();

            $elbow = BillOfMaterial::query()
                ->where('drawing_id', $drawing->id)
                ->where('component_type', 'Elbow 90 LR')
                ->first();

            $this->assertNotNull($elbow);
            $this->assertEquals(114.30, (float) $elbow->od_mm);
            $this->assertEquals(6.02, (float) $elbow->wall_mm);
            // Default qty = 5 * 1.0 ratio = 5 buah * 3.84 kg (CS) = 19.2 kg
            $this->assertGreaterThan(0, (float) $elbow->weight_kg);

            // Uji BOM Stainless Steel fitting: harus menggunakan weight_ss_kg
            $ssElbowRes = $this->postJson('/api/bill-of-materials', [
                'drawing_id' => $drawing->id,
                'component_type' => 'Elbow 90 LR',
                'size' => '4"',
                'rating_sch' => 'Sch 40',
                'material_spec' => 'ASTM A403 WP316L',
                'qty' => 2,
                'unit' => 'buah',
            ], [
                'Authorization' => "Bearer {$eng}",
            ])->assertStatus(201);

            $ssData = $ssElbowRes->json();
            $this->assertEquals(114.30, (float) $ssData['od_mm']);
            $this->assertEquals(6.02, (float) $ssData['wall_mm']);
            // 2 * 3.898 kg (SS) = 7.80 kg
            $this->assertEquals(7.80, (float) $ssData['weight_kg']);
        } finally {
            BillOfMaterial::where('drawing_id', $drawing->id)->delete();
            $drawing->delete();
        }
    }

    public function test_fitting_standards_lookup_endpoint(): void
    {
        $eng = $this->token('engineer');

        // 1. Lookup Elbow LR
        $res = $this->getJson('/api/fitting-standards/lookup?component_type=Elbow 90 LR&size=4"&rating_sch=Sch 40&material_spec=ASTM A234 WPB', [
            'Authorization' => "Bearer {$eng}",
        ])->assertOk();

        $res->assertJson([
            'found' => true,
            'od_mm' => 114.3,
            'wall_mm' => 6.02,
            'unit_weight_kg' => 3.84,
            'is_stainless' => false,
        ]);

        // 2. Lookup Reducer Con
        $redRes = $this->getJson('/api/fitting-standards/lookup?component_type=Concentric Reducer&size=6"x3"&rating_sch=Sch 40&material_spec=ASTM A403 WP304', [
            'Authorization' => "Bearer {$eng}",
        ])->assertOk();

        $redRes->assertJson([
            'found' => true,
            'od_mm' => 168.3,
            'is_stainless' => true,
        ]);
        $this->assertGreaterThan(0, $redRes->json('unit_weight_kg'));
    }

    public function test_piping_class_template_crud_uses_engineering_permission(): void
    {
        $eng = $this->token('engineer');
        $payload = [
            'piping_class' => 'TST1',
            'component_type' => 'Test Spool',
            'description' => 'Template uji kontrak',
            'default_rating_sch' => 'Sch 40',
            'material_spec' => 'ASTM A106 Gr. B',
            'unit' => 'buah',
            'ratio_formula' => 1,
            'basis' => 'PER_JOINT',
        ];

        try {
            $created = $this->postJson('/api/piping-class-templates', $payload, [
                'Authorization' => "Bearer {$eng}",
            ])->assertCreated()->json();

            $this->assertSame('TST1', $created['piping_class']);

            // Kombinasi class + komponen tidak boleh duplikat.
            $this->postJson('/api/piping-class-templates', $payload, [
                'Authorization' => "Bearer {$eng}",
            ])->assertStatus(422);

            $this->app['auth']->forgetGuards();
            $mat = $this->token('material');

            $this->getJson('/api/piping-class-templates', [
                'Authorization' => "Bearer {$mat}",
            ])->assertOk();

            $this->postJson('/api/piping-class-templates', array_merge($payload, [
                'component_type' => 'Test Spool 2',
            ]), ['Authorization' => "Bearer {$mat}"])->assertForbidden();

            $this->app['auth']->forgetGuards();

            $this->deleteJson("/api/piping-class-templates/{$created['id']}", [], [
                'Authorization' => "Bearer {$eng}",
            ])->assertOk();
        } finally {
            PipingClassTemplate::where('piping_class', 'TST1')->delete();
        }
    }

    public function test_engineer_syncs_boq_and_bom_pricing(): void
    {
        $eng = $this->token('engineer');
        $proj = Project::first();

        // 1. Uji endpoint sync BOQ dari Welding Map
        $res = $this->postJson('/api/engineering-boqs/sync-from-welding-map', [
            'project_id' => $proj->id,
        ], ['Authorization' => "Bearer {$eng}"])->assertOk()->json();

        $this->assertArrayHasKey('count', $res);
        $this->assertGreaterThanOrEqual(1, $res['count']);
        $this->assertArrayHasKey('items', $res);

        $firstBoq = $res['items'][0];
        $this->assertArrayHasKey('rate_per_di', $firstBoq);
        $this->assertArrayHasKey('welding_cost_total', $firstBoq);
        $this->assertArrayHasKey('total_amount', $firstBoq);

        // 2. Uji BOM pricing save & auto calculation
        $drawing = Drawing::where('project_id', $proj->id)->first();
        $bom = $this->postJson('/api/bill-of-materials', [
            'project_id' => $proj->id,
            'drawing_id' => $drawing->id,
            'spool_no' => 'SP-TEST-PRICING',
            'component_type' => 'Pipe',
            'description' => 'Pipe Carbon Steel Test Pricing',
            'size' => '4"',
            'rating_sch' => 'Sch 40',
            'material_spec' => 'ASTM A106 Gr. B',
            'qty' => 10,
            'unit' => 'meter',
            'unit_price' => 320000,
        ], ['Authorization' => "Bearer {$eng}"])->assertCreated()->json();

        $this->assertEquals(320000, $bom['unit_price']);
        $this->assertEquals(3200000, $bom['total_price']);

        BillOfMaterial::where('spool_no', 'SP-TEST-PRICING')->delete();
    }

    public function test_progress_control_has_cross_department_readonly(): void
    {
        $pm = $this->token('project_manager');

        // Progress Control dapat membaca data operasional lintas departemen (ENG/MAT/CONS/QAQC/HSE)
        foreach (['drawings', 'engineering-boqs', 'bill-of-materials', 'joints', 'inspections', 'test-packages', 'hse', 'scopes', 'budget-items', 'project-milestones'] as $res) {
            $data = $this->getJson("/api/{$res}", ['Authorization' => "Bearer {$pm}"])
                ->assertOk()
                ->json();
            $this->assertIsArray($data);
        }

        // Progress Control ditolak menulis ke modul departemen lain maupun modul PMO (read-only)
        $this->postJson('/api/joints', [
            'drawing_no' => 'DWG-PM-FORBID',
            'seq' => 999,
            'shop_field' => 'Shop',
            'joint_type' => 'BW',
            'item_a' => 'Pipe',
            'item_b' => 'Elbow',
            'spec_a' => 'A106B',
            'spec_b' => 'A234',
            'size_in' => 4,
            'dia_inch' => 4,
        ], ['Authorization' => "Bearer {$pm}"])->assertStatus(403);

        $this->postJson('/api/budget-items', [
            'item_code' => 'BUD-TEST-PM',
            'category' => 'Direct Cost',
            'scope_description' => 'Test Budget PM',
            'unit' => 'DI',
            'contract_qty' => 100,
            'unit_price' => 50000,
            'currency' => 'IDR',
        ], ['Authorization' => "Bearer {$pm}"])->assertStatus(403);
    }

    public function test_worker_account_submits_milestone_with_daily_hourly_schedule(): void
    {
        $con = $this->token('fabrication');
        $eng = $this->token('engineer');
        $pm = $this->token('project_manager');

        // 1. Akun Welder (construction) membuat milestone estimasi 30 hari + rincian jam kerja
        $created = $this->postJson('/api/project-milestones', [
            'project_id' => 1,
            'code' => 'M-WLD-TEST',
            'name' => 'Pengelasan Spool Line MPP-AB',
            'project_role' => 'Welder',
            'phase' => 'Fabrication',
            'start_date' => '2026-11-11',
            'estimated_days' => 30,
            'target_date' => '2026-12-10',
            'work_hours_per_day' => 8,
            'status' => 'PENDING',
            'activities' => [
                [
                    'day_number' => 1,
                    'time_start' => '08:00',
                    'time_end' => '10:00',
                    'activity' => 'Persiapan mesin las & cek fit-up',
                    'target_output' => 'Siap las',
                ],
                [
                    'day_number' => 1,
                    'time_start' => '10:00',
                    'time_end' => '12:00',
                    'activity' => 'Pengelasan Root Pass',
                    'target_output' => '4 Joint',
                ],
            ],
        ], ['Authorization' => "Bearer {$con}"])->assertCreated()->json();

        $this->assertSame('Welder', $created['project_role']);
        $this->assertSame(30, $created['estimated_days']);
        $this->assertCount(2, $created['activities']);
        $this->assertSame('2026-11-11', $created['activities'][0]['work_date']);

        // 2. Toggle 1 slot jam selesai -> milestone otomatis jadi IN_PROGRESS
        $actId = $created['activities'][0]['id'];
        $toggled = $this->patchJson("/api/milestone-activities/{$actId}/toggle", [
            'is_done' => true,
        ], ['Authorization' => "Bearer {$con}"])->assertOk()->json();
        $this->assertSame('IN_PROGRESS', $toggled['status']);
        $this->assertTrue($toggled['activities'][0]['is_done']);

        // 3. Akun lain (engineer) tidak bisa melihat atau mengubah milestone milik Welder
        $this->app['auth']->forgetGuards();
        $engList = $this->getJson('/api/project-milestones', ['Authorization' => "Bearer {$eng}"])
            ->assertOk()
            ->json();
        $this->assertFalse(collect($engList)->contains('id', $created['id']));
        $this->patchJson("/api/milestone-activities/{$actId}/toggle", [
            'is_done' => false,
        ], ['Authorization' => "Bearer {$eng}"])->assertForbidden();

        // 4. Progress Control dapat membaca seluruh milestone per akun + per project, tanpa akses admin users
        $this->app['auth']->forgetGuards();
        $this->getJson('/api/admin/users', ['Authorization' => "Bearer {$pm}"])->assertForbidden();

        $pmList = $this->getJson('/api/project-milestones', ['Authorization' => "Bearer {$pm}"])
            ->assertOk()
            ->json();
        $found = collect($pmList)->firstWhere('id', $created['id']);
        $this->assertNotNull($found);
        $this->assertSame('Welder', $found['project_role']);
        $this->assertSame(1, $found['project']['id']);
        $this->assertNotEmpty($found['user']['name']);
        $this->assertCount(2, $found['activities']);

        // 5. Super Admin dapat memberi note/teguran pada blok jam tertentu, sedangkan Progress Control & worker ditolak
        $this->app['auth']->forgetGuards();
        $this->patchJson("/api/milestone-activities/{$actId}/note", [
            'notes' => 'Di sistem selesai, tapi di lapangan belum beres.',
        ], ['Authorization' => "Bearer {$eng}"])->assertForbidden();
        $this->patchJson("/api/milestone-activities/{$actId}/note", [
            'notes' => 'Di sistem selesai, tapi di lapangan belum beres.',
        ], ['Authorization' => "Bearer {$pm}"])->assertForbidden();

        $this->app['auth']->forgetGuards();
        $sa = $this->token('superadmin');
        $noted = $this->patchJson("/api/milestone-activities/{$actId}/note", [
            'notes' => 'Di sistem 2 jam pertama selesai, cek lapangan belum beres.',
        ], ['Authorization' => "Bearer {$sa}"])->assertOk()->json();
        $this->assertSame('Di sistem 2 jam pertama selesai, cek lapangan belum beres.', $noted['activities'][0]['notes']);

        ProjectMilestone::where('id', $created['id'])->delete();
    }

    /**
     * Joint lapangan baru dibuat dari sisi Fabrication (erection): project dan
     * shop/field diisi server dari drawing + jenis pekerjaan.
     */
    /**
     * Baris BOM untuk joint lapangan: materialnya wajib dipilih dari BOM drawing.
     */
    private function fieldJointBomRow(Drawing $drawing, string $itemNo, string $component, string $spec): BillOfMaterial
    {
        return BillOfMaterial::query()->create([
            'project_id' => $drawing->project_id,
            'drawing_id' => $drawing->id,
            'spool_no' => 'SP-TEST',
            'item_no' => $itemNo,
            'component_type' => $component,
            'description' => "{$component} 4\"",
            'size' => '4"',
            'material_spec' => $spec,
            'qty' => 1,
            'unit' => 'pcs',
        ]);
    }

    public function test_fabrication_creates_field_joint_with_automatic_repair_number(): void
    {
        $fab = $this->token('fabrication');
        $drawing = Drawing::query()->whereNotNull('project_id')->firstOrFail();
        $pipe = $this->fieldJointBomRow($drawing, 'J-9101-A', 'Pipe', 'A106-B');
        $flange = $this->fieldJointBomRow($drawing, 'J-9101-B', 'Flange', 'A105');

        $created = $this->postJson('/api/joints', [
            'drawing_no' => $drawing->drawing_no,
            'line_no' => 'TEST-LINE',
            'spool_no' => 'SP-TEST',
            'seq' => 9101,
            'bom_a_id' => $pipe->id,
            'bom_b_id' => $flange->id,
            'erection_type' => 'ASSEMBLY',
            'joint_type' => 'BW',
            'status' => 'PLANNED',
        ], ['Authorization' => "Bearer {$fab}"])->assertCreated()->json();

        $this->assertSame($drawing->project_id, $created['project_id']);
        $this->assertSame('Field', $created['shop_field']);
        $this->assertSame('ASSEMBLY', $created['erection_type']);

        $joint = Joint::query()->findOrFail($created['id']);

        // Nomor repair dibuat server saat defect dicatat, reset per isometrik.
        $repaired = $this->putJson("/api/joints/{$joint->id}", [
            'repair_defect' => 'Porosity',
            'repair_method' => 'Grinding',
        ], ['Authorization' => "Bearer {$fab}"])->assertOk()->json();

        $this->assertMatchesRegularExpression('/^R-\d{3}$/', $repaired['repair_no']);
        $this->assertSame('OPEN', $repaired['repair_status']);
        $this->assertSame(1, $repaired['repair_cycle']);

        // Seq ganda pada drawing yang sama ditolak.
        $this->postJson('/api/joints', [
            'drawing_no' => $drawing->drawing_no,
            'spool_no' => 'SP-TEST',
            'seq' => 9101,
            'erection_type' => 'ASSEMBLY',
            'joint_type' => 'BW',
        ], ['Authorization' => "Bearer {$fab}"])->assertStatus(422);

        Joint::query()->whereKey($joint->id)->delete();
        BillOfMaterial::query()->whereKey([$pipe->id, $flange->id])->delete();
    }

    public function test_bolted_field_joint_skips_welding_stage(): void
    {
        $fab = $this->token('fabrication');
        $drawing = Drawing::query()->whereNotNull('project_id')->firstOrFail();
        $flange = $this->fieldJointBomRow($drawing, 'J-9102-A', 'Flange', 'A105');
        $valve = $this->fieldJointBomRow($drawing, 'J-9102-B', 'Valve', 'A216 WCB');

        $created = $this->postJson('/api/joints', [
            'drawing_no' => $drawing->drawing_no,
            'spool_no' => 'SP-BOLT',
            'seq' => 9102,
            'bom_a_id' => $flange->id,
            'bom_b_id' => $valve->id,
            'erection_type' => 'BOLTED',
            'status' => 'PLANNED',
        ], ['Authorization' => "Bearer {$fab}"])->assertCreated()->json();

        $this->assertSame('BOLTED', $created['joint_type']);
        $this->assertNull($created['welder']);

        $joint = Joint::query()->findOrFail($created['id']);
        foreach (['RECEIVED', 'ISSUED', 'FITUP_OK'] as $status) {
            $joint->update(['status' => $status]);
        }

        $this->putJson("/api/joints/{$joint->id}", [
            'status' => 'WELDED',
        ], ['Authorization' => "Bearer {$fab}"])->assertStatus(422);

        Joint::query()->whereKey($joint->id)->delete();
        BillOfMaterial::query()->whereKey([$flange->id, $valve->id])->delete();
    }

    // ---------------------------------------------------------------------
    // Track C audit regression: K-06, T-01, T-02, T-03, T-04, T-06, T-08,
    // T-10, T-12.
    // ---------------------------------------------------------------------

    public function test_track_c_drawing_uniqueness_and_joint_reference(): void
    {
        $eng = $this->token('engineer');
        $projects = Project::query()->orderBy('id')->limit(2)->pluck('id');
        $this->assertCount(2, $projects);
        [$projectA, $projectB] = $projects;
        $suffix = uniqid();
        $drawingNo = "AUD-TC-DWG-{$suffix}";
        $drawingB = "AUD-TC-DWG-B-{$suffix}";

        $first = $this->postJson('/api/drawings', [
            'project_id' => $projectA,
            'drawing_no' => $drawingNo,
            'title' => 'Track C drawing',
        ], ['Authorization' => "Bearer {$eng}"])->assertCreated()->json();

        // Duplikat dalam project yang sama ditolak.
        $this->postJson('/api/drawings', [
            'project_id' => $projectA,
            'drawing_no' => $drawingNo,
        ], ['Authorization' => "Bearer {$eng}"])->assertStatus(422);

        // Nomor drawing yang sama di project lain tetap boleh.
        $second = $this->postJson('/api/drawings', [
            'project_id' => $projectB,
            'drawing_no' => $drawingNo,
        ], ['Authorization' => "Bearer {$eng}"])->assertCreated()->json();

        $onlyInB = $this->postJson('/api/drawings', [
            'project_id' => $projectB,
            'drawing_no' => $drawingB,
        ], ['Authorization' => "Bearer {$eng}"])->assertCreated()->json();

        $this->app['auth']->forgetGuards();
        $fab = $this->token('fabrication');

        // Joint dengan drawing yang tidak terdaftar ditolak, bukan 500 FK.
        $this->postJson('/api/joints', [
            'project_id' => $projectA,
            'drawing_no' => "DWG-DOES-NOT-EXIST-{$suffix}",
            'seq' => 9201,
        ], ['Authorization' => "Bearer {$fab}"])->assertStatus(422);

        // Joint tidak boleh memakai drawing milik project lain.
        $this->postJson('/api/joints', [
            'project_id' => $projectA,
            'drawing_no' => $drawingB,
            'seq' => 9202,
        ], ['Authorization' => "Bearer {$fab}"])->assertStatus(422);

        // Joint valid mewarisi project dari drawing.
        $joint = $this->postJson('/api/joints', [
            'drawing_no' => $drawingNo,
            'project_id' => $projectA,
            'spool_no' => 'SP-TC',
            'seq' => 9203,
            'size_in' => 4,
            'joint_type' => 'BW',
            'erection_type' => 'SHOP_WELD',
            'status' => 'PLANNED',
        ], ['Authorization' => "Bearer {$fab}"])->assertCreated()->json();

        $this->assertSame($projectA, $joint['project_id']);

        // T-01: server mengirim transisi yang boleh dipilih role ini.
        $this->assertSame(['RECEIVED'], $joint['allowed_transitions']);
        $this->assertContains('WELDED', $joint['status_stepper']);

        Joint::query()->whereKey($joint['id'])->delete();
        Drawing::query()->whereKey([$first['id'], $second['id'], $onlyInB['id']])->delete();
    }

    public function test_track_c_inspection_gate_and_server_numbering(): void
    {
        $project = Project::query()->whereNotNull('job_no')->firstOrFail();
        $consDept = Department::query()->where('code', 'CONS')->value('id');
        $suffix = uniqid();
        $drawingNo = "AUD-TC-QC-{$suffix}";

        $drawing = Drawing::create([
            'project_id' => $project->id,
            'drawing_no' => $drawingNo,
            'title' => 'Track C inspection drawing',
        ]);

        $joint = Joint::create([
            'project_id' => $project->id,
            'drawing_no' => $drawingNo,
            'spool_no' => 'SP-TC-QC',
            'seq' => 9301,
            'joint_type' => 'BW',
            'status' => 'FITUP_OK',
            'department_id' => $consDept,
        ]);

        $qc = $this->token('qaqc');

        // T-03: inspeksi visual belum boleh sebelum WELDED.
        $this->postJson('/api/inspections', [
            'joint_id' => $joint->id,
            'kind' => 'VISUAL',
            'result' => 'PASS',
        ], ['Authorization' => "Bearer {$qc}"])->assertStatus(422);

        $joint->update(['status' => 'WELDED']);

        // T-08: nomor dari klien diabaikan; server memakai job_no project.
        $visual = $this->postJson('/api/inspections', [
            'joint_id' => $joint->id,
            'kind' => 'VISUAL',
            'result' => 'PASS',
            'report_no' => 'QC-CLIENT-HARDCODED',
        ], ['Authorization' => "Bearer {$qc}"])->assertCreated()->json();

        $this->assertNotSame('QC-CLIENT-HARDCODED', $visual['report_no']);
        $this->assertStringStartsWith('QC-'.strtoupper((string) $project->job_no).'-', $visual['report_no']);
        $this->assertSame('VISUAL_OK', $joint->fresh()->status);

        // NDT boleh setelah visual pass.
        $ndt = $this->postJson('/api/inspections', [
            'joint_id' => $joint->id,
            'kind' => 'RT',
            'result' => 'PASS',
        ], ['Authorization' => "Bearer {$qc}"])->assertCreated()->json();

        $this->assertNotSame($visual['report_no'], $ndt['report_no']);
        $this->assertSame('NDT_OK', $joint->fresh()->status);

        Inspection::query()->whereKey([$visual['id'], $ndt['id']])->delete();
        $joint->delete();
        $drawing->delete();
    }

    public function test_track_c_testpackage_role_and_project_scope(): void
    {
        $projectA = Project::query()->orderBy('id')->value('id');
        $projectB = Project::query()->orderByDesc('id')->value('id');
        $this->assertNotSame($projectA, $projectB);
        $consDept = Department::query()->where('code', 'CONS')->value('id');
        $suffix = uniqid();

        $joint = Joint::create([
            'project_id' => $projectA,
            'drawing_no' => "AUD-TC-TP-{$suffix}",
            'spool_no' => 'SP-TC-TP',
            'seq' => 9401,
            'joint_type' => 'BW',
            'status' => 'WELDED',
            'department_id' => $consDept,
        ]);

        $tp = $this->token('testpackage');

        // T-02: role Test Package bisa membaca joint lintas departemen.
        $joints = $this->getJson('/api/joints', ['Authorization' => "Bearer {$tp}"])
            ->assertOk()
            ->json();
        $this->assertTrue(collect($joints)->contains('id', $joint->id));

        // Hanya status TESTED yang boleh ditulis.
        $this->putJson("/api/joints/{$joint->id}", ['welder' => 'HACK'],
            ['Authorization' => "Bearer {$tp}"])->assertForbidden();

        // Joint yang baru dilas belum punya bukti QC, jadi belum boleh TESTED.
        $this->putJson("/api/joints/{$joint->id}", ['status' => 'TESTED'],
            ['Authorization' => "Bearer {$tp}"])->assertStatus(422);

        $joint->update(['status' => 'NDT_OK']);
        $tested = $this->putJson("/api/joints/{$joint->id}", ['status' => 'TESTED'],
            ['Authorization' => "Bearer {$tp}"])->assertOk()->json();
        $this->assertSame('TESTED', $tested['status']);

        // T-06 + T-10: project_id wajib dan pkg_no unik per project.
        $pkgNo = "TP-TC-{$suffix}";
        $pkgA = $this->postJson('/api/test-packages', [
            'project_id' => $projectA,
            'pkg_no' => $pkgNo,
            'system_name' => 'Track C system',
            'test_kind' => 'Hydro',
        ], ['Authorization' => "Bearer {$tp}"])->assertCreated()->json();
        $this->assertSame($projectA, $pkgA['project_id']);

        $this->postJson('/api/test-packages', [
            'project_id' => $projectA,
            'pkg_no' => $pkgNo,
            'system_name' => 'Duplicate',
            'test_kind' => 'Hydro',
        ], ['Authorization' => "Bearer {$tp}"])->assertStatus(422);

        $pkgB = $this->postJson('/api/test-packages', [
            'project_id' => $projectB,
            'pkg_no' => $pkgNo,
            'system_name' => 'Track C system B',
            'test_kind' => 'Hydro',
        ], ['Authorization' => "Bearer {$tp}"])->assertCreated()->json();

        $filtered = $this->getJson("/api/test-packages?project_id={$projectA}", [
            'Authorization' => "Bearer {$tp}",
        ])->assertOk()->json();
        $this->assertTrue(collect($filtered)->contains('id', $pkgA['id']));
        $this->assertFalse(collect($filtered)->contains('id', $pkgB['id']));

        $joint->delete();
        TestPackage::query()->whereKey([$pkgA['id'], $pkgB['id']])->delete();
    }

    public function test_track_c_hse_project_scope(): void
    {
        $projectA = Project::query()->orderBy('id')->value('id');
        $projectB = Project::query()->orderByDesc('id')->value('id');
        $this->assertNotSame($projectA, $projectB);
        $suffix = uniqid();

        $hse = $this->token('hse');

        $logA = $this->postJson('/api/hse', [
            'project_id' => $projectA,
            'log_date' => '2026-12-02',
            'kind' => 'tbm',
            'description' => "Track C HSE A {$suffix}",
            'status' => 'open',
        ], ['Authorization' => "Bearer {$hse}"])->assertCreated()->json();
        $this->assertSame($projectA, $logA['project_id']);

        $logB = $this->postJson('/api/hse', [
            'project_id' => $projectB,
            'log_date' => '2026-12-02',
            'kind' => 'tbm',
            'description' => "Track C HSE B {$suffix}",
            'status' => 'open',
        ], ['Authorization' => "Bearer {$hse}"])->assertCreated()->json();

        $filtered = $this->getJson("/api/hse?project_id={$projectA}", [
            'Authorization' => "Bearer {$hse}",
        ])->assertOk()->json();

        $this->assertTrue(collect($filtered)->contains('id', $logA['id']));
        $this->assertFalse(collect($filtered)->contains('id', $logB['id']));

        HseLog::query()->whereKey([$logA['id'], $logB['id']])->delete();
    }

    public function test_track_c_read_permission_matrix(): void
    {
        $hse = $this->token('hse');
        $this->getJson('/api/hse', ['Authorization' => "Bearer {$hse}"])->assertOk();
        $this->getJson('/api/inspections', ['Authorization' => "Bearer {$hse}"])->assertForbidden();

        $this->app['auth']->forgetGuards();
        $eng = $this->token('engineer');
        $this->getJson('/api/drawings', ['Authorization' => "Bearer {$eng}"])->assertOk();
        $this->getJson('/api/hse', ['Authorization' => "Bearer {$eng}"])->assertForbidden();

        $this->app['auth']->forgetGuards();
        $mat = $this->token('material');
        $this->getJson('/api/joints', ['Authorization' => "Bearer {$mat}"])->assertOk();
        $this->getJson('/api/inspections', ['Authorization' => "Bearer {$mat}"])->assertForbidden();

        $this->app['auth']->forgetGuards();
        $fab = $this->token('fabrication');
        $this->getJson('/api/joints', ['Authorization' => "Bearer {$fab}"])->assertOk();
        $this->getJson('/api/inspections', ['Authorization' => "Bearer {$fab}"])->assertForbidden();
        // Fabrication membaca BOM untuk memilih material joint lapangan (Track J).
        $this->getJson('/api/bill-of-materials', ['Authorization' => "Bearer {$fab}"])->assertOk();
    }

    public function test_track_c_material_receiving_rejects_negative_qty(): void
    {
        $mat = $this->token('material');
        $projectId = Project::query()->value('id');

        $this->postJson('/api/material-receivings', [
            'project_id' => $projectId,
            'arrival_date' => '2026-12-02',
            'shipment_no' => 'SJ-TC-'.uniqid(),
            'qty' => -5,
        ], ['Authorization' => "Bearer {$mat}"])->assertStatus(422);
    }

    public function test_track_c_auto_bom_regeneration_is_idempotent(): void
    {
        $eng = $this->token('engineer');
        $project = Project::query()->whereNotNull('job_no')->firstOrFail();
        $engDept = Department::query()->where('code', 'ENG')->value('id');
        $suffix = uniqid();

        $drawing = Drawing::create([
            'project_id' => $project->id,
            'drawing_no' => "AUD-TC-BOM-{$suffix}",
            'title' => 'Track C BOM drawing',
            'line_no' => "TC-LINE-{$suffix}",
            'size_range' => '4"',
            'total_dia_inch' => 40,
            'total_joints' => 8,
            'department_id' => $engDept,
        ]);

        $manual = BillOfMaterial::create([
            'project_id' => $project->id,
            'drawing_id' => $drawing->id,
            'item_no' => '90',
            'component_type' => 'Manual Item',
            'description' => 'Manual BOM row',
            'size' => '4"',
            'material_spec' => 'ASTM A106 Gr. B',
            'qty' => 1,
            'unit' => 'meter',
            'source' => 'MANUAL',
        ]);

        $preview = $this->postJson("/api/drawings/{$drawing->id}/generate-bom?preview=1", [],
            ['Authorization' => "Bearer {$eng}"])->assertOk()->json();
        $this->assertTrue($preview['preview']);
        $this->assertGreaterThan(0, $preview['count']);
        $this->assertSame(0, $preview['replace_count']);

        $first = $this->postJson("/api/drawings/{$drawing->id}/generate-bom", [],
            ['Authorization' => "Bearer {$eng}"])->assertOk()->json();
        $generatedCount = $first['count'];
        $this->assertGreaterThan(0, $generatedCount);

        // Generate ulang tidak boleh menumpuk baris atau qty.
        $this->postJson("/api/drawings/{$drawing->id}/generate-bom", [],
            ['Authorization' => "Bearer {$eng}"])->assertOk();

        $rows = BillOfMaterial::query()->where('drawing_id', $drawing->id)->get();
        $this->assertCount($generatedCount + 1, $rows);
        $this->assertTrue($rows->contains('id', $manual->id));
        $this->assertSame(
            $rows->count(),
            $rows->pluck('item_no')->unique()->count()
        );

        $generatedItemNos = $rows->where('source', 'GENERATED')->pluck('item_no')->map(fn ($v) => (int) $v);
        $this->assertTrue($generatedItemNos->every(fn (int $itemNo): bool => $itemNo > 90));

        BillOfMaterial::query()->where('drawing_id', $drawing->id)->delete();
        $drawing->delete();
    }

    public function test_material_adjustment_requires_other_approver_and_moves_ledger(): void
    {
        $suffix = substr(uniqid(), -6);
        $projectId = Project::query()->value('id');
        $this->assertNotNull($projectId);

        $requester = User::query()->where('email', 'material@pcm.local')->firstOrFail();
        $approver = User::query()->where('email', 'superadmin@pcm.local')->firstOrFail();
        $flow = app(MaterialFlowService::class);

        $stock = MaterialStoring::create([
            'project_id' => $projectId, 'item_code' => "MAT-ADJ-{$suffix}",
            'item_name' => 'Adjustment Pipe', 'category' => 'PIPE', 'specification' => 'ASTM A106',
            'size' => '4"', 'unit' => 'meter', 'storage_type' => 'WAREHOUSE', 'storage_site' => 'WORKSHOP',
            'location_detail' => 'Balance Rack', 'stock_in' => 10, 'stock_out' => 0, 'balance' => 10,
            'status' => 'AVAILABLE', 'min_stock_alert' => 1, 'department_id' => $requester->department_id,
        ]);

        $adjustment = null;

        try {
            $adjustment = $flow->requestAdjustment($stock, [
                'qty_delta' => -3,
                'reason' => 'Koreksi uji self approval',
            ], $requester);

            try {
                $flow->approveAdjustment($adjustment, $requester);
                $this->fail('Pengaju seharusnya tidak boleh menyetujui adjustment sendiri.');
            } catch (ValidationException $e) {
                $this->assertArrayHasKey('approved_by', $e->errors());
            }

            $this->assertSame('PENDING', $adjustment->fresh()->status);

            $approved = $flow->approveAdjustment($adjustment, $approver);
            $this->assertSame('APPROVED', $approved->status);

            $stock->refresh();
            $this->assertSame(3.0, (float) $stock->stock_out);
            $this->assertSame(7.0, (float) $stock->balance);

            $movement = MaterialStockMovement::query()
                ->where('reference_type', 'adjustment')->where('reference_id', $adjustment->id)
                ->firstOrFail();
            // Arah adjustment harus tersimpan (negatif), bukan abs().
            $this->assertSame(-3.0, (float) $movement->qty);
            $this->assertSame(7.0, (float) $movement->balance_after);
        } finally {
            if ($adjustment) {
                MaterialStockMovement::query()
                    ->where('reference_type', 'adjustment')->where('reference_id', $adjustment->id)
                    ->delete();
            }
            MaterialAdjustment::query()->where('material_storing_id', $stock->id)->delete();
            $stock->delete();
        }
    }

    public function test_material_issuing_scopes_fallback_to_department_and_bom_remaining(): void
    {
        $suffix = substr(uniqid(), -6);
        $projectId = Project::query()->value('id');
        $drawingId = Drawing::query()->value('id');
        $this->assertNotNull($projectId);
        $this->assertNotNull($drawingId);

        $materialDept = Department::query()->where('code', 'MAT')->value('id');
        $otherDept = Department::query()->where('code', 'PMO')->value('id');
        $this->assertNotNull($materialDept);
        $this->assertNotNull($otherDept);

        $common = [
            'project_id' => $projectId, 'item_name' => 'BOM Pipe', 'category' => 'PIPE',
            'specification' => 'ASTM A106', 'size' => '4"', 'schedule_rating' => 'Sch 40',
            'unit' => 'meter', 'storage_type' => 'WAREHOUSE', 'storage_site' => 'WORKSHOP',
            'location_detail' => 'BOM Rack', 'stock_out' => 0, 'status' => 'AVAILABLE', 'min_stock_alert' => 1,
        ];

        // Lot departemen lain dibuat lebih dulu (id lebih kecil) agar fallback
        // tanpa filter departemen akan salah memilihnya.
        $otherStock = MaterialStoring::create($common + [
            'item_code' => "MAT-BOM-OTHER-{$suffix}", 'stock_in' => 10, 'balance' => 10,
            'department_id' => $otherDept,
        ]);
        $ownStock = MaterialStoring::create($common + [
            'item_code' => "MAT-BOM-MINE-{$suffix}", 'stock_in' => 10, 'balance' => 10,
            'department_id' => $materialDept,
        ]);

        $bom = BillOfMaterial::create([
            'project_id' => $projectId, 'drawing_id' => $drawingId,
            'description' => 'BOM Pipe', 'size' => '4"', 'rating_sch' => 'Sch 40',
            'material_spec' => 'ASTM A106', 'qty' => 5, 'unit' => 'meter',
            'component_type' => 'Pipe', 'department_id' => $materialDept,
        ]);

        $mat = $this->token('material');
        $auth = ['Authorization' => "Bearer {$mat}"];
        $issueOne = "MIS-BOM-A-{$suffix}";
        $issueTwo = "MIS-BOM-B-{$suffix}";

        try {
            $created = $this->postJson('/api/material-issuings', [
                'project_id' => $projectId, 'drawing_id' => $drawingId, 'bom_id' => $bom->id,
                'issue_date' => '2026-11-01', 'issue_no' => $issueOne, 'requestor' => 'BOM Test',
                'qty' => 4,
            ], $auth)->assertCreated()->json();

            $this->assertSame((int) $ownStock->id, (int) $created['material_storing_id']);
            $this->assertSame(6.0, (float) $ownStock->fresh()->balance);
            $this->assertSame(10.0, (float) $otherStock->fresh()->balance);

            // Sisa kebutuhan BOM 1; issuing 2 harus ditolak.
            $this->postJson('/api/material-issuings', [
                'project_id' => $projectId, 'drawing_id' => $drawingId, 'bom_id' => $bom->id,
                'issue_date' => '2026-11-02', 'issue_no' => $issueTwo, 'requestor' => 'BOM Test',
                'qty' => 2,
            ], $auth)->assertStatus(422)->assertJsonValidationErrors(['qty']);
        } finally {
            MaterialIssuing::query()->where('issue_no', 'like', "MIS-BOM-%{$suffix}")->get()
                ->each(function (MaterialIssuing $issuing) {
                    MaterialStockMovement::query()->where('reference_type', 'issuing')->where('reference_id', $issuing->id)->delete();
                    $issuing->delete();
                });
            MaterialStockMovement::query()->whereIn('material_storing_id', [$ownStock->id, $otherStock->id])->delete();
            $bom->delete();
            $ownStock->delete();
            $otherStock->delete();
        }
    }

    public function test_material_inventory_rejects_other_department_stock(): void
    {
        $suffix = substr(uniqid(), -6);
        $projectId = Project::query()->value('id');
        $otherDept = Department::query()->where('code', 'PMO')->value('id');
        $this->assertNotNull($projectId);
        $this->assertNotNull($otherDept);

        $stock = MaterialStoring::create([
            'project_id' => $projectId, 'item_code' => "MAT-DEPT-{$suffix}",
            'item_name' => 'Other Dept Pipe', 'category' => 'PIPE', 'specification' => 'ASTM A106',
            'size' => '4"', 'unit' => 'meter', 'storage_type' => 'WAREHOUSE', 'storage_site' => 'WORKSHOP',
            'location_detail' => 'PMO Rack', 'stock_in' => 5, 'stock_out' => 0, 'balance' => 5,
            'status' => 'AVAILABLE', 'min_stock_alert' => 1, 'department_id' => $otherDept,
        ]);

        $mat = $this->token('material');
        $auth = ['Authorization' => "Bearer {$mat}"];

        try {
            $this->postJson('/api/material-adjustments', [
                'project_id' => $projectId, 'material_storing_id' => $stock->id,
                'qty_delta' => -1, 'reason' => 'Cross department test',
            ], $auth)->assertStatus(403);

            $rows = $this->getJson("/api/material-adjustments?project_id={$projectId}", $auth)
                ->assertOk()->json();
            $this->assertNotContains((int) $stock->id, array_map(
                static fn ($row) => (int) $row['material_storing_id'],
                $rows
            ));
        } finally {
            $stock->delete();
        }
    }

    public function test_superadmin_can_create_opening_stock_with_reason(): void
    {
        $suffix = substr(uniqid(), -6);
        $projectId = Project::query()->value('id');
        $this->assertNotNull($projectId);

        $admin = $this->token('superadmin');
        $auth = ['Authorization' => "Bearer {$admin}"];
        $payload = [
            'project_id' => $projectId, 'item_code' => "MAT-OPEN-{$suffix}",
            'item_name' => 'Opening Pipe', 'category' => 'PIPE', 'specification' => 'ASTM A106',
            'size' => '4"', 'unit' => 'meter', 'storage_type' => 'WAREHOUSE', 'storage_site' => 'WORKSHOP',
            'location_detail' => 'Balance Rack', 'stock_in' => 12, 'balance' => 12, 'min_stock_alert' => 1,
            'opening_reason' => 'Saldo awal migrasi data',
        ];

        try {
            $this->postJson('/api/material-storings', ['opening_reason' => ''] + $payload, $auth)
                ->assertStatus(422)->assertJsonValidationErrors(['opening_reason']);

            // Form stok awal tidak lagi diisi contoh; spesifikasi dan ukuran wajib dari user.
            $this->postJson('/api/material-storings', ['specification' => '', 'size' => ''] + $payload, $auth)
                ->assertStatus(422)->assertJsonValidationErrors(['specification', 'size']);

            $created = $this->postJson('/api/material-storings', $payload, $auth)->assertCreated()->json();
            $this->assertSame("MAT-OPEN-{$suffix}", $created['item_code']);

            $movement = MaterialStockMovement::query()
                ->where('material_storing_id', $created['id'])->where('type', 'OPENING')->firstOrFail();
            $this->assertStringContainsString('Saldo awal migrasi data', (string) $movement->notes);
            $this->assertSame(12.0, (float) $movement->qty);
        } finally {
            $stock = MaterialStoring::query()->where('item_code', "MAT-OPEN-{$suffix}")->first();
            if ($stock) {
                MaterialStockMovement::query()->where('material_storing_id', $stock->id)->delete();
                $stock->delete();
            }
        }
    }

    public function test_k01_s15_drawing_upload_validation_and_private_download(): void
    {
        Storage::fake('local');
        $eng = $this->token('engineer');
        $projectId = (int) Project::query()->value('id');

        // K-01: File HTML (stored XSS) dan PHP harus ditolak (422)
        $this->post('/api/drawings', [
            'project_id' => $projectId,
            'drawing_no' => 'SEC-XSS-01',
            'file' => UploadedFile::fake()->create('xss.html', 10, 'text/html'),
        ], [
            'Authorization' => "Bearer {$eng}",
            'Accept' => 'application/json',
        ])->assertUnprocessable();

        $this->post('/api/drawings', [
            'project_id' => $projectId,
            'drawing_no' => 'SEC-PHP-01',
            'file' => UploadedFile::fake()->create('shell.html', 10, 'application/x-php'),
        ], [
            'Authorization' => "Bearer {$eng}",
            'Accept' => 'application/json',
        ])->assertUnprocessable();

        // K-01 & S-15: File PDF valid tersimpan di disk privat ('local') dan hanya bisa diunduh lewat endpoint ber-auth
        $pdf = UploadedFile::fake()->create('isometric.pdf', 100, 'application/pdf');
        $created = $this->post('/api/drawings', [
            'project_id' => $projectId,
            'drawing_no' => 'SEC-PDF-01',
            'file' => $pdf,
        ], [
            'Authorization' => "Bearer {$eng}",
            'Accept' => 'application/json',
        ])->assertCreated()->json();

        $this->assertStringStartsWith('drawings/', $created['scan_path']);
        Storage::disk('local')->assertExists($created['scan_path']);

        // S-15: Tanpa auth harus 401
        $this->app['auth']->forgetGuards();
        $this->getJson("/api/drawings/{$created['id']}/file")->assertUnauthorized();

        // Dengan auth harus 200 + attachment + X-Content-Type-Options: nosniff
        $dl = $this->get("/api/drawings/{$created['id']}/file", [
            'Authorization' => "Bearer {$eng}",
        ])->assertOk();
        $dl->assertHeader('X-Content-Type-Options', 'nosniff');
        $this->assertStringContainsString('attachment', (string) $dl->headers->get('Content-Disposition'));

        Drawing::query()->whereKey($created['id'])->delete();
    }

    public function test_k02_database_query_exception_does_not_leak_sql(): void
    {
        $eng = $this->token('engineer');
        $projectId = (int) Project::query()->value('id');

        // Paksa QueryException lewat project_id invalid pada drawing (atau foreign key constraint)
        $res = $this->postJson('/api/drawings', [
            'project_id' => 99999999,
            'drawing_no' => 'SEC-FK-01',
        ], ['Authorization' => "Bearer {$eng}"]);

        $this->assertContains($res->status(), [422, 500]);
        $body = json_encode($res->json());
        $this->assertStringNotContainsString('SQLSTATE', (string) $body);
        $this->assertStringNotContainsString('trace', (string) $body);
    }

    public function test_k03_login_rate_limiter_blocks_after_five_attempts(): void
    {
        $email = 'ratelimit-test@pcm.local';
        for ($i = 0; $i < 5; $i++) {
            $this->postJson('/api/login', [
                'email' => $email,
                'password' => 'wrong-password',
            ])->assertUnauthorized();
        }

        $this->postJson('/api/login', [
            'email' => $email,
            'password' => 'wrong-password',
        ])->assertStatus(429);
    }

    public function test_s13_security_headers_are_present(): void
    {
        $res = $this->get('/');
        $res->assertHeader('X-Content-Type-Options', 'nosniff');
        $res->assertHeader('X-Frame-Options', 'SAMEORIGIN');
        $res->assertHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
        $this->assertNotEmpty($res->headers->get('Content-Security-Policy'));
        // Preview PDF drawing di Engineering memakai iframe blob:.
        $this->assertStringContainsString("frame-src 'self' blob:", $res->headers->get('Content-Security-Policy'));
        $this->assertNull($res->headers->get('X-Powered-By'));
    }

    // ---------------------------------------------------------------------
    // Audit 2026-12-02: gate mutu, isolasi project, stok, HSE, dan hak akses.
    // Tiap kasus berjalan dalam transaksi supaya database demo tetap bersih.
    // ---------------------------------------------------------------------

    private function rolledBack(\Closure $scenario): void
    {
        DB::beginTransaction();

        try {
            $scenario();
        } finally {
            DB::rollBack();
        }
    }

    private function actAs(string $role): User
    {
        $email = $role === 'project_manager' ? 'manager@pcm.local' : "{$role}@pcm.local";
        $user = User::query()->where('email', $email)->firstOrFail();
        $this->app['auth']->forgetGuards();
        $this->actingAs($user, 'sanctum');

        return $user;
    }

    /**
     * @return array{0: Project, 1: Drawing}
     */
    private function auditProject(string $drawingNo = 'AUD-DWG-1'): array
    {
        $project = Project::create(['name' => 'Audit Project', 'job_no' => 'AUD'.random_int(1000, 9999)]);
        $drawing = Drawing::create([
            'project_id' => $project->id,
            'drawing_no' => $drawingNo,
            'department_id' => Department::query()->where('code', 'ENG')->value('id'),
        ]);

        return [$project, $drawing];
    }

    /**
     * @param  array<string, mixed>  $attributes
     */
    private function auditJoint(Drawing $drawing, array $attributes = []): Joint
    {
        return Joint::create($attributes + [
            'project_id' => $drawing->project_id,
            'drawing_no' => $drawing->drawing_no,
            'spool_no' => 'SP-01',
            'seq' => 1,
            'joint_type' => 'BW',
            'status' => 'WELDED',
            'department_id' => Department::query()->where('code', 'CONS')->value('id'),
        ]);
    }

    /**
     * @param  array<string, mixed>  $attributes
     */
    private function auditLot(Project $project, array $attributes = []): MaterialStoring
    {
        return MaterialStoring::create($attributes + [
            'project_id' => $project->id,
            'item_code' => 'LOT-AUD-'.uniqid(),
            'heat_no' => 'HT-AUD',
            'item_name' => 'Elbow 90 LR',
            'category' => 'FITTING',
            'specification' => 'ASTM A234 WPB',
            'size' => '4',
            'unit' => 'pcs',
            'storage_type' => 'WAREHOUSE',
            'storage_site' => 'WORKSHOP',
            'location_detail' => 'Flow Warehouse',
            'stock_in' => 10,
            'stock_out' => 0,
            'balance' => 10,
            'status' => 'AVAILABLE',
            'department_id' => Department::query()->where('code', 'MAT')->value('id'),
        ]);
    }

    public function test_hse_upload_is_private_and_extension_follows_content(): void
    {
        $this->rolledBack(function () {
            Storage::fake('local');
            Storage::fake('public');
            [$project] = $this->auditProject();
            $this->actAs('hse');

            // PNG asli yang diberi nama .html tidak boleh tersimpan sebagai .html.
            $png = base64_decode('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==');
            $pngPath = tempnam(sys_get_temp_dir(), 'hse');
            file_put_contents($pngPath, $png);
            $hazard = $this->post('/api/hse-hazards', [
                'project_id' => $project->id,
                'location' => 'Shop',
                'description' => 'Uji unggah',
                'photo_after' => '/storage/hse/../../.env',
                'photo_before_file' => new UploadedFile($pngPath, 'shell.html', null, null, true),
            ], ['Accept' => 'application/json'])->assertCreated()->json();

            $this->assertMatchesRegularExpression('#^hse/\d{4}/\d{2}/[0-9a-f-]+\.png$#', $hazard['photo_before']);
            $this->assertNull($hazard['photo_after'] ?? null);
            Storage::disk('local')->assertExists($hazard['photo_before']);
            $this->assertSame([], Storage::disk('public')->allFiles());

            $this->get("/api/hse-files/hse-hazards/{$hazard['id']}/photo_before")
                ->assertOk()->assertHeader('Content-Type', 'image/png');
            $this->getJson("/api/hse-files/hse-hazards/{$hazard['id']}/description")->assertNotFound();

            // Berkas lama di disk publik tetap terbuka lewat jalur yang sama.
            Storage::disk('public')->put('hse/2026/11/lama.jpg', 'lama');
            HseHazard::whereKey($hazard['id'])->update(['photo_after' => '/storage/hse/2026/11/lama.jpg']);
            $this->get("/api/hse-files/hse-hazards/{$hazard['id']}/photo_after")->assertOk();
        });
    }

    public function test_joint_quality_status_only_comes_from_inspections(): void
    {
        $this->rolledBack(function () {
            [, $drawing] = $this->auditProject();
            $joint = $this->auditJoint($drawing);

            // D-6: QA/QC dicabut joint.write, cukup joint.view + inspeksi.
            $this->actAs('qaqc');
            $this->postJson('/api/joints', [
                'project_id' => $drawing->project_id, 'drawing_no' => $drawing->drawing_no, 'seq' => 9,
            ])->assertForbidden();
            $this->putJson("/api/joints/{$joint->id}", ['status' => 'VISUAL_OK'])->assertForbidden();

            $this->actAs('fabrication');
            $this->postJson('/api/joints', [
                'project_id' => $drawing->project_id, 'drawing_no' => $drawing->drawing_no, 'seq' => 9, 'status' => 'NDT_OK',
            ])->assertStatus(422)->assertJsonValidationErrors('status');

            $created = $this->postJson('/api/joints', [
                'project_id' => $drawing->project_id, 'drawing_no' => $drawing->drawing_no, 'seq' => 9,
            ])->assertCreated()->json();
            $this->assertSame('PLANNED', $created['status']);

            $this->putJson("/api/joints/{$joint->id}", ['status' => 'VISUAL_OK'])->assertStatus(422);
            // Welder kini ditentukan QA/QC lewat lembar QC isometrik (keputusan user 2026-12-15).
            SystemParameter::create(['category' => 'welder', 'code' => 'W-1', 'name' => 'W-1', 'is_active' => true]);
            $this->putJson("/api/joints/{$joint->id}", ['welder' => 'W-1'])->assertStatus(422)->assertJsonValidationErrors('welder');
            $this->putJson("/api/joints/{$joint->id}", ['visual' => 'PASS', 'construction_remarks' => 'cek'])->assertOk();
            $this->assertNull($joint->fresh()->visual);
            $this->actAs('qaqc');

            // NDT tidak boleh mendahului visual.
            $this->postJson('/api/inspections', ['joint_id' => $joint->id, 'kind' => 'RT', 'result' => 'PASS'])->assertStatus(422);

            $inspect = fn (string $kind, string $result) => $this->postJson('/api/inspections', [
                'joint_id' => $joint->id, 'kind' => $kind, 'result' => $result,
            ])->assertCreated()->json('id');

            $inspect('VISUAL', 'PASS');
            $inspect('RT', 'FAIL');
            $this->assertSame(['REPAIR', 'R-001', 1], [$joint->fresh()->status, $joint->fresh()->repair_no, (int) $joint->fresh()->repair_cycle]);

            // Setelah gagal, sambungan wajib dilas ulang (oleh Fabrication) lalu visual diulang (oleh QA/QC).
            $this->postJson('/api/inspections', ['joint_id' => $joint->id, 'kind' => 'RT', 'result' => 'PASS'])->assertStatus(422);
            $this->actAs('fabrication');
            $this->putJson("/api/joints/{$joint->id}", ['status' => 'WELDED'])->assertOk()->assertJsonPath('repair_status', 'CLOSED');
            $this->actAs('qaqc');
            $this->postJson('/api/inspections', ['joint_id' => $joint->id, 'kind' => 'RT', 'result' => 'PASS'])->assertStatus(422);

            $inspect('VISUAL', 'FAIL');
            $this->assertSame(2, (int) $joint->fresh()->repair_cycle);
            $this->actAs('fabrication');
            $this->putJson("/api/joints/{$joint->id}", ['status' => 'WELDED'])->assertOk();

            // Kegagalan ketiga tetap tercatat, tetapi sambungan harus dipotong.
            $this->actAs('qaqc');
            $inspect('VISUAL', 'FAIL');
            $this->assertSame('CUT_OUT', $joint->fresh()->repair_status);
            $this->actAs('fabrication');
            $this->putJson("/api/joints/{$joint->id}", ['status' => 'WELDED'])->assertStatus(422);
        });
    }

    public function test_changing_or_deleting_inspection_recomputes_joint_status(): void
    {
        $this->rolledBack(function () {
            [, $drawing] = $this->auditProject();
            $this->actAs('qaqc');
            $joint = $this->auditJoint($drawing);
            $other = $this->auditJoint($drawing, ['seq' => 2]);
            $inspect = fn (string $kind) => $this->postJson('/api/inspections', [
                'joint_id' => $joint->id, 'kind' => $kind, 'result' => 'PASS',
            ])->assertCreated()->json();

            $visual = $inspect('VISUAL');
            $ndt = $inspect('UT');
            $this->assertSame('NDT_OK', $joint->fresh()->status);

            $this->putJson("/api/inspections/{$ndt['id']}", ['joint_id' => $other->id])->assertStatus(422);
            $this->putJson("/api/inspections/{$ndt['id']}", ['report_no' => 'PALSU', 'remarks' => 'ok'])
                ->assertOk()->assertJsonPath('report_no', $ndt['report_no']);
            $this->assertSame('NDT_OK', $joint->fresh()->status);

            $this->deleteJson("/api/inspections/{$ndt['id']}")->assertOk();
            $this->assertSame('VISUAL_OK', $joint->fresh()->status);

            $this->putJson("/api/inspections/{$visual['id']}", ['result' => 'FAIL'])->assertOk();
            $this->assertSame('REPAIR', $joint->fresh()->status);

            $this->putJson("/api/inspections/{$visual['id']}", ['result' => 'PASS'])->assertOk();
            $this->assertSame('VISUAL_OK', $joint->fresh()->status);

            $this->actAs('fabrication');
            $this->deleteJson("/api/joints/{$joint->id}")->assertStatus(422);
            $this->deleteJson("/api/joints/{$other->id}")->assertOk();
        });
    }

    public function test_tested_package_is_locked_and_completes_its_joints(): void
    {
        $this->rolledBack(function () {
            [$project, $drawing] = $this->auditProject();
            $this->actAs('testpackage');
            $welded = $this->auditJoint($drawing, ['status' => 'NDT_OK']);
            $bolted = $this->auditJoint($drawing, ['seq' => 2, 'joint_type' => 'BOLTED', 'status' => 'VISUAL_OK']);

            $this->postJson('/api/test-packages', [
                'project_id' => $project->id, 'system_name' => 'Langsung lulus', 'status' => 'PASSED',
            ])->assertStatus(422);

            $pkg = $this->postJson('/api/test-packages', [
                'project_id' => $project->id, 'system_name' => 'Audit System', 'test_pressure_bar' => 15,
                'holding_time_min' => 60, 'blinds_installed' => true, 'joint_ids' => [$welded->id, $bolted->id],
            ])->assertCreated()->json();

            foreach (['READY_FOR_TEST', 'TEST_IN_PROGRESS', 'PASSED'] as $status) {
                // Status paket di response harus status paket, bukan status joint (E-10).
                $this->putJson("/api/test-packages/{$pkg['id']}", ['status' => $status])
                    ->assertOk()->assertJsonPath('pkg_no', $pkg['pkg_no'])->assertJsonPath('status', $status);
            }

            $this->assertSame(['TESTED', 'TESTED'], [$welded->fresh()->status, $bolted->fresh()->status]);

            $this->putJson("/api/test-packages/{$pkg['id']}", ['test_pressure_bar' => 99])->assertStatus(422);
            $this->putJson("/api/test-packages/{$pkg['id']}", ['joint_ids' => [$welded->id]])->assertStatus(422);

            // Form mengirim seluruh isi paket; nilai yang sama tidak ditolak.
            $this->putJson("/api/test-packages/{$pkg['id']}", [
                'status' => 'REINSTATED', 'system_name' => 'Audit System', 'test_pressure_bar' => '15',
                'joint_ids' => [$bolted->id, $welded->id],
            ])->assertOk()->assertJsonPath('status', 'REINSTATED');
        });
    }

    // Track Q (STAGE.md Q-1): laporan FAIL menjadi rekaman setelah joint dilas ulang.
    public function test_fail_report_is_locked_once_joint_is_reworked(): void
    {
        $this->rolledBack(function () {
            [, $drawing] = $this->auditProject();
            $this->actAs('qaqc');
            $joint = $this->auditJoint($drawing);
            $inspect = fn (string $kind, string $result) => $this->postJson('/api/inspections', [
                'joint_id' => $joint->id, 'kind' => $kind, 'result' => $result,
            ])->assertCreated()->json();

            $visual = $inspect('VISUAL', 'PASS');
            $ndtFail = $inspect('RT', 'FAIL');
            $this->assertSame(['REPAIR', 'OPEN', 1], [
                $joint->fresh()->status, $joint->fresh()->repair_status, (int) $joint->fresh()->repair_cycle,
            ]);

            // Hasil laporan lama tidak bisa dibalik setelah ada laporan sesudahnya.
            $this->putJson("/api/inspections/{$visual['id']}", ['result' => 'FAIL'])->assertStatus(422);

            // Fabrication mengelas ulang: siklus repair ditutup.
            $joint->fresh()->update(['status' => 'WELDED', 'repair_status' => 'CLOSED']);

            $this->deleteJson("/api/inspections/{$ndtFail['id']}")->assertStatus(422);
            $this->putJson("/api/inspections/{$ndtFail['id']}", ['result' => 'PASS'])->assertStatus(422);
            $this->assertSame('WELDED', $joint->fresh()->status, 'Joint las ulang tidak boleh naik tanpa inspeksi ulang.');

            // Catatan non-hasil tetap boleh dikoreksi.
            $this->putJson("/api/inspections/{$ndtFail['id']}", ['remarks' => 'typo diperbaiki'])->assertOk();

            $inspect('VISUAL', 'PASS');
            $this->assertSame('VISUAL_OK', $joint->fresh()->status);
        });
    }

    // Track Q (STAGE.md Q-1): FAIL yang salah input boleh dihapus selama joint masih menunggu repair.
    public function test_wrong_fail_can_be_removed_while_awaiting_repair(): void
    {
        $this->rolledBack(function () {
            [, $drawing] = $this->auditProject();
            $this->actAs('qaqc');
            $joint = $this->auditJoint($drawing);

            $this->postJson('/api/inspections', ['joint_id' => $joint->id, 'kind' => 'VISUAL', 'result' => 'PASS'])->assertCreated();
            $fail = $this->postJson('/api/inspections', ['joint_id' => $joint->id, 'kind' => 'RT', 'result' => 'FAIL'])
                ->assertCreated()->json();
            $this->assertNotNull($joint->fresh()->repair_no);

            $this->deleteJson("/api/inspections/{$fail['id']}")->assertOk();

            $fresh = $joint->fresh();
            $this->assertSame(['VISUAL_OK', null, null], [$fresh->status, $fresh->repair_no, $fresh->repair_status]);
        });
    }

    // Track Q (STAGE.md Q-4, Q-5): riwayat uji tersimpan dan nomor paket otomatis tidak dobel.
    public function test_failed_test_attempt_is_kept_and_package_numbers_are_unique(): void
    {
        $this->rolledBack(function () {
            [$project, $drawing] = $this->auditProject();
            $this->actAs('testpackage');
            $joint = $this->auditJoint($drawing, ['status' => 'NDT_OK']);

            $pkg = $this->postJson('/api/test-packages', [
                'project_id' => $project->id, 'system_name' => 'Retest System', 'test_pressure_bar' => 15,
                'holding_time_min' => 60, 'blinds_installed' => true, 'joint_ids' => [$joint->id],
                'test_attempts' => [['result' => 'PASSED']],
            ])->assertCreated()->json();
            $other = $this->postJson('/api/test-packages', [
                'project_id' => $project->id, 'system_name' => 'Sistem Lain',
            ])->assertCreated()->json();

            $this->assertSame("TP-{$project->job_no}-001", $pkg['pkg_no']);
            $this->assertSame("TP-{$project->job_no}-002", $other['pkg_no']);
            $this->assertNull(TestPackage::query()->find($pkg['id'])->test_attempts, 'Riwayat uji tidak boleh diisi dari klien.');

            foreach (['READY_FOR_TEST', 'TEST_IN_PROGRESS', 'FAILED'] as $status) {
                $this->putJson("/api/test-packages/{$pkg['id']}", ['status' => $status])->assertOk();
            }
            $this->assertSame('NDT_OK', $joint->fresh()->status);

            // Uji ulang dengan tekanan baru; tekanan uji yang gagal tetap tercatat.
            $this->putJson("/api/test-packages/{$pkg['id']}", ['status' => 'READY_FOR_TEST', 'test_pressure_bar' => 20])->assertOk();
            foreach (['TEST_IN_PROGRESS', 'PASSED'] as $status) {
                $this->putJson("/api/test-packages/{$pkg['id']}", ['status' => $status])->assertOk();
            }

            $attempts = TestPackage::query()->find($pkg['id'])->test_attempts;
            $this->assertSame(['FAILED', 'PASSED'], array_column($attempts, 'result'));
            $this->assertEquals([15.0, 20.0], array_column($attempts, 'test_pressure_bar'));
            $this->assertSame([[$joint->id], [$joint->id]], array_column($attempts, 'joint_ids'));
            $this->assertSame('TESTED', $joint->fresh()->status);
        });
    }

    public function test_welding_map_sync_stays_inside_its_project(): void
    {
        $this->rolledBack(function () {
            [$projectA, $drawingA] = $this->auditProject('AUD-SAMA');
            [, $drawingB] = $this->auditProject('AUD-SAMA');
            $foreign = $this->auditJoint($drawingB, ['status' => 'PLANNED']);
            $this->actAs('engineer');

            $payload = [
                'project_id' => $projectA->id, 'drawing_id' => $drawingA->id, 'iso_drawing_no' => 'AUD-SAMA',
                'spool_no' => 'SP-01', 'joint_no' => 'J-01', 'size' => '4"', 'dia_inch' => 4, 'joint_type' => 'BW',
            ];
            $map = $this->postJson('/api/welding-maps', $payload)->assertCreated()->json();
            $joint = Joint::query()->where('project_id', $projectA->id)->sole();
            $this->assertSame(1, (int) $joint->seq);

            $this->postJson('/api/welding-maps', ['joint_no' => 'J-1'] + $payload)->assertStatus(422);
            $this->postJson('/api/welding-maps', ['joint_no' => 'TIE-IN'] + $payload)->assertStatus(422);

            // Ganti nomor memindahkan joint yang sama, bukan meninggalkan yatim.
            $this->putJson("/api/welding-maps/{$map['id']}", ['joint_no' => 'J-07'])->assertOk();
            $this->assertSame([$joint->id, 7], [
                Joint::query()->where('project_id', $projectA->id)->sole()->id, (int) $joint->fresh()->seq,
            ]);

            // Progres dan parameter las aktual tidak ditimpa rencana.
            $joint->update(['status' => 'WELDED', 'wps' => 'WPS-AKTUAL']);
            $this->putJson("/api/welding-maps/{$map['id']}", ['dia_inch' => 6, 'wps_no' => 'WPS-RENCANA'])->assertOk();
            $this->assertSame(['WELDED', 'WPS-AKTUAL', 6.0], [
                $joint->fresh()->status, $joint->fresh()->wps, (float) $joint->fresh()->size_in,
            ]);

            $this->deleteJson("/api/welding-maps/{$map['id']}")->assertStatus(422);
            $joint->update(['status' => 'PLANNED']);
            $this->deleteJson("/api/welding-maps/{$map['id']}")->assertOk();
            $this->assertNull($joint->fresh());
            $this->assertNotNull($foreign->fresh(), 'Joint project lain dengan nomor drawing sama tidak boleh ikut terhapus.');
        });
    }

    public function test_issuing_matches_equivalent_units_and_returns_free_bom_capacity(): void
    {
        $this->rolledBack(function () {
            [$project, $drawing] = $this->auditProject();
            $lot = $this->auditLot($project);
            $wrongSize = $this->auditLot($project, ['size' => '6"']);
            $bom = BillOfMaterial::create([
                'project_id' => $project->id, 'drawing_id' => $drawing->id, 'component_type' => 'Elbow 90 LR',
                'description' => 'Elbow', 'size' => '4", 4"', 'material_spec' => 'ASTM A234 WPB', 'qty' => 5, 'unit' => 'buah',
            ]);
            $this->actAs('material');
            $issue = fn (MaterialStoring $stock, int $qty) => $this->postJson('/api/material-issuings', [
                'project_id' => $project->id, 'issue_no' => 'MI-AUD-'.uniqid(), 'issue_date' => '2026-12-02',
                'material_storing_id' => $stock->id, 'bom_id' => $bom->id, 'requestor' => 'Audit', 'qty' => $qty,
            ]);

            $issue($wrongSize, 1)->assertStatus(422);
            $issuing = $issue($lot, 5)->assertCreated()->assertJsonPath('unit', 'pcs')->json();
            $issue($lot, 1)->assertStatus(422);

            $this->postJson('/api/material-returns', [
                'project_id' => $project->id, 'material_issuing_id' => $issuing['id'], 'qty' => 2, 'condition' => 'DAMAGED',
            ])->assertCreated();

            $row = collect($this->getJson("/api/material-requirements?project_id={$project->id}")->assertOk()->json('rows'))->sole();
            $this->assertEquals([3, 2], [$row['issued_qty'], $row['remaining_qty']]);

            $issue($lot, 2)->assertCreated();
            $issue($lot, 1)->assertStatus(422);
        });
    }

    public function test_issuing_number_and_links_come_from_server_and_bom_cannot_be_detached(): void
    {
        $this->rolledBack(function () {
            [$project, $drawing] = $this->auditProject('AUD-DWG-M');
            $lot = $this->auditLot($project);
            $bom = BillOfMaterial::create([
                'project_id' => $project->id, 'drawing_id' => $drawing->id, 'spool_no' => 'SP-07',
                'component_type' => 'Elbow 90 LR', 'description' => 'Elbow', 'size' => '4"',
                'material_spec' => 'ASTM A234 WPB', 'qty' => 5, 'unit' => 'pcs',
            ]);
            $this->actAs('material');
            $payload = [
                'project_id' => $project->id, 'issue_date' => '2026-12-09', 'requestor' => 'Audit',
                'material_storing_id' => $lot->id, 'bom_id' => $bom->id, 'qty' => 2,
                'issue_no' => 'HACK-001', 'drawing_no' => 'DWG-PALSU', 'target_spool_no' => 'SP-99',
            ];

            // [M-3] Nomor dibuat server berurutan; [M-2] drawing & spool dari BOM.
            $first = $this->postJson('/api/material-issuings', $payload)->assertCreated()->json();
            $second = $this->postJson('/api/material-issuings', ['qty' => 1] + $payload)->assertCreated()->json();
            $this->assertSame("MIS-{$project->job_no}-001", $first['issue_no']);
            $this->assertSame("MIS-{$project->job_no}-002", $second['issue_no']);
            $this->assertSame(['AUD-DWG-M', 'SP-07', $drawing->id], [$first['drawing_no'], $first['target_spool_no'], $first['drawing_id']]);

            $this->putJson("/api/material-issuings/{$first['id']}", [
                'issue_no' => 'HACK-002', 'drawing_no' => 'DWG-PALSU', 'target_spool_no' => 'SP-99', 'requestor' => 'Tim B',
            ])->assertOk()
                ->assertJsonPath('issue_no', $first['issue_no'])
                ->assertJsonPath('drawing_no', 'AUD-DWG-M')
                ->assertJsonPath('target_spool_no', 'SP-07')
                ->assertJsonPath('requestor', 'Tim B');

            // [M-1] BOM tidak bisa dilepas untuk menghindari batas sisa kebutuhan.
            $this->putJson("/api/material-issuings/{$first['id']}", ['bom_id' => null, 'qty' => 8])
                ->assertStatus(422)->assertJsonValidationErrors('bom_id');
            $this->putJson("/api/material-issuings/{$first['id']}", ['qty' => 5])
                ->assertStatus(422)->assertJsonValidationErrors('qty');
            $this->assertSame([2.0, $bom->id], [(float) MaterialIssuing::find($first['id'])->qty, MaterialIssuing::find($first['id'])->bom_id]);
        });
    }

    public function test_material_requirement_allocates_stock_per_row_by_full_identity(): void
    {
        $this->rolledBack(function () {
            [$project, $drawing] = $this->auditProject('AUD-DWG-REQ');
            $this->auditLot($project, ['stock_in' => 6, 'balance' => 6, 'schedule_rating' => 'Sch 40']);
            $this->auditLot($project, ['size' => '2', 'stock_in' => 50, 'balance' => 50, 'schedule_rating' => 'Sch 40']);
            $bom = fn (string $spool, string $size) => BillOfMaterial::create([
                'project_id' => $project->id, 'drawing_id' => $drawing->id, 'spool_no' => $spool,
                'component_type' => 'Elbow 90 LR', 'description' => 'Elbow', 'size' => $size, 'rating_sch' => 'SCH40',
                'material_spec' => 'ASTM A234 WPB', 'qty' => 5, 'unit' => 'buah',
            ]);
            $bom('SP-01', '4"');
            $bom('SP-02', '4"');
            $bom('SP-03', '3"');
            $this->actAs('material');

            $rows = collect($this->getJson("/api/material-requirements?project_id={$project->id}")->assertOk()->json('rows'))
                ->keyBy('spool_no');

            // [M-4] Stok 6 pcs ukuran 4" dibagi: SP-01 dapat 5 (siap), SP-02 sisa 1 (pengadaan 4).
            $this->assertSame([5, 'STOCK_READY', 6], [$rows['SP-01']['stock_balance'], $rows['SP-01']['procurement'], $rows['SP-01']['stock_total']]);
            $this->assertSame([1, 'TO_PROCURE', 4], [$rows['SP-02']['stock_balance'], $rows['SP-02']['procurement'], $rows['SP-02']['to_procure_qty']]);
            // Lot 2" tidak dihitung untuk kebutuhan 3" walau spesifikasinya sama.
            $this->assertSame([0, 'TO_PROCURE'], [$rows['SP-03']['stock_balance'], $rows['SP-03']['procurement']]);
        });
    }

    public function test_boq_sync_includes_legacy_welding_maps_and_belongs_to_engineering(): void
    {
        $this->rolledBack(function () {
            [$project, $drawing] = $this->auditProject('AUD-DWG-BOQ');
            $map = fn (array $link, string $no, int $dia) => WeldingMap::create($link + [
                'spool_no' => 'SP-01', 'joint_no' => $no, 'size' => '99"', 'dia_inch' => $dia,
                'location' => 'Shop', 'mat_a_group' => 'Carbon Steel',
            ]);
            $map(['project_id' => $project->id, 'drawing_id' => $drawing->id, 'iso_drawing_no' => $drawing->drawing_no], 'J-1', 4);
            // Data lama: tanpa project_id, terhubung lewat drawing_id atau hanya nomor iso.
            $map(['drawing_id' => $drawing->id, 'iso_drawing_no' => $drawing->drawing_no], 'J-2', 6);
            $map(['iso_drawing_no' => $drawing->drawing_no], 'J-3', 2);

            // Disinkron oleh superadmin (bukan ENG) tetap menjadi baris departemen ENG.
            $this->actAs('superadmin');
            $this->postJson('/api/engineering-boqs/sync-from-welding-map', ['project_id' => $project->id])->assertOk();
            $this->postJson('/api/engineering-boqs/sync-from-welding-map', [
                'project_id' => $project->id, 'drawing_id' => $drawing->id,
            ])->assertOk()->assertJsonPath('count', 1);

            $row = EngineeringBoq::query()->where('project_id', $project->id)->where('source', 'AUTO')->sole();
            $this->assertEquals(12, $row->dia_inch_total);
            $this->assertSame($drawing->id, $row->drawing_id);
            $this->assertSame(Department::query()->where('code', 'ENG')->value('id'), $row->department_id);
        });
    }

    public function test_stock_card_has_signed_qty_in_chronological_order(): void
    {
        $this->rolledBack(function () {
            [$project] = $this->auditProject('AUD-DWG-CARD');
            $lot = $this->auditLot($project);
            $this->actAs('material');

            $issuing = $this->postJson('/api/material-issuings', [
                'project_id' => $project->id, 'issue_date' => '2026-12-09', 'requestor' => 'Audit',
                'material_storing_id' => $lot->id, 'qty' => 3,
            ])->assertCreated()->json();
            $this->putJson("/api/material-issuings/{$issuing['id']}", ['qty' => 4])->assertOk();
            $this->deleteJson("/api/material-issuings/{$issuing['id']}")->assertOk();

            // [M-6] Keluar negatif, masuk positif, urut kronologis; jumlahnya = perubahan saldo.
            $movements = collect($this->getJson("/api/material-storings/{$lot->id}")->assertOk()->json('movements'));
            $this->assertSame(['OUT', 'ADJUSTMENT', 'REVERSAL'], $movements->pluck('type')->all());
            $this->assertEquals([-3, -1, 4], $movements->pluck('qty')->map(fn ($qty) => (float) $qty)->all());
            $this->assertEquals(10, (float) $lot->fresh()->balance);
            $this->assertEquals(0, $movements->sum(fn ($movement) => (float) $movement['qty']));
        });
    }

    public function test_bom_and_boq_totals_are_server_side_and_approved_boq_is_locked(): void
    {
        $this->rolledBack(function () {
            [$project, $drawing] = $this->auditProject('AUD-DWG-PRICE');
            $this->actAs('engineer');

            // [M-7] Total BOM = qty x harga satuan, nilai klien diabaikan.
            $bom = $this->postJson('/api/bill-of-materials', [
                'project_id' => $project->id, 'drawing_id' => $drawing->id, 'component_type' => 'Gasket',
                'description' => 'Gasket SW', 'size' => '2"', 'material_spec' => 'ASTM A105', 'qty' => 4, 'unit' => 'pcs', 'unit_price' => 1000, 'total_price' => 999999,
            ])->assertCreated()->json();
            $this->assertEquals(4000, BillOfMaterial::find($bom['id'])->total_price);
            $this->putJson("/api/bill-of-materials/{$bom['id']}", ['unit_price' => 1500, 'total_price' => 1])->assertOk();
            $this->assertEquals(6000, BillOfMaterial::find($bom['id'])->total_price);

            // Total BOQ bertarif = DI x tarif + biaya las; lump sum tanpa tarif tetap dari isian.
            $boq = $this->postJson('/api/engineering-boqs', [
                'project_id' => $project->id, 'item_code' => 'BOQ-AUD-1', 'work_scope' => 'Fabrikasi',
                'dia_inch_total' => 10, 'rate_per_di' => 50000, 'total_amount' => 1,
            ])->assertCreated()->json();
            $this->assertEquals(500000, EngineeringBoq::find($boq['id'])->total_amount);
            $lumpSum = $this->postJson('/api/engineering-boqs', [
                'project_id' => $project->id, 'item_code' => 'BOQ-AUD-2', 'work_scope' => 'Painting', 'total_amount' => 1000,
            ])->assertCreated()->json();
            $this->assertEquals(1000, EngineeringBoq::find($lumpSum['id'])->total_amount);

            // Baris APPROVED terkunci: isi tidak bisa diubah, tidak bisa dihapus.
            $this->putJson("/api/engineering-boqs/{$boq['id']}", ['status' => 'APPROVED'])->assertOk();
            $this->putJson("/api/engineering-boqs/{$boq['id']}", ['rate_per_di' => 1])->assertStatus(422);
            $this->deleteJson("/api/engineering-boqs/{$boq['id']}")->assertStatus(422);
            $this->putJson("/api/engineering-boqs/{$boq['id']}", ['status' => 'ESTIMATED', 'rate_per_di' => 50000])->assertOk();
            $this->putJson("/api/engineering-boqs/{$boq['id']}", ['rate_per_di' => 40000])->assertOk();
            $this->assertEquals(400000, EngineeringBoq::find($boq['id'])->total_amount);
        });
    }

    public function test_old_material_inspection_cannot_wipe_stock_or_move_lot(): void
    {
        $this->rolledBack(function () {
            [$project] = $this->auditProject();
            $receiving = MaterialReceiving::create([
                'project_id' => $project->id, 'arrival_date' => '2026-12-01', 'shipment_no' => 'SJ-AUD', 'po_no' => 'PO-AUD',
                'vendor' => 'Test Vendor', 'item_name' => 'Pipe', 'description' => 'Pipe', 'category' => 'PIPE',
                'specification' => 'A106-B', 'size' => '4"', 'heat_no' => 'HT-1', 'mtc_no' => 'MTC-1', 'qty' => 10, 'unit' => 'pcs',
                'storage_type' => 'OPEN_YARD', 'storage_site' => 'WORKSHOP', 'storage_location' => 'Flow Yard', 'status' => 'REQUESTED',
                'department_id' => Department::query()->where('code', 'MAT')->value('id'),
            ]);
            $this->actAs('material');
            $inspect = fn (array $data) => $this->postJson('/api/material-inspections', $data + [
                'material_receiving_id' => $receiving->id, 'inspection_date' => '2026-12-02',
            ])->assertCreated()->json();

            $hold = $inspect(['result' => 'HOLD']);
            $this->assertStringStartsWith("MIR-{$project->job_no}-", $hold['report_no']);
            $receiving->refresh()->update(['status' => 'REQUESTED']);
            $accepted = $inspect(['result' => 'ACCEPTED', 'accepted_qty' => 10]);
            $this->assertNotSame($hold['report_no'], $accepted['report_no']);

            $lot = MaterialStoring::query()->where('receiving_id', $receiving->id)->sole();
            $lot->update(['location_detail' => 'Flow Warehouse', 'storage_type' => 'WAREHOUSE']);

            $this->putJson("/api/material-inspections/{$hold['id']}", ['result' => 'REJECTED'])->assertStatus(422);
            $this->putJson("/api/material-inspections/{$hold['id']}", ['notes' => 'riwayat'])->assertOk();
            $this->putJson("/api/material-inspections/{$accepted['id']}", ['accepted_qty' => 8])->assertOk();

            $lot->refresh();
            $this->assertSame([8.0, 'AVAILABLE', 'Flow Warehouse'], [(float) $lot->balance, $lot->status, $lot->location_detail]);

            // Lot yang ditolak QC tidak bisa dihidupkan lagi lewat koreksi stok.
            $this->putJson("/api/material-inspections/{$accepted['id']}", ['result' => 'REJECTED'])->assertOk();
            $this->assertSame('VOID', $lot->fresh()->status);
            $this->actAs('material');
            $this->postJson('/api/material-adjustments', [
                'project_id' => $project->id, 'material_storing_id' => $lot->id, 'qty_delta' => 5, 'reason' => 'Hidupkan lagi',
            ])->assertStatus(422);
        });
    }

    public function test_adjustment_approval_uses_separate_permission_once_registered(): void
    {
        $this->rolledBack(function () {
            [$project] = $this->auditProject('AUD-DWG-ADJ');
            $lot = $this->auditLot($project);
            $this->actAs('superadmin');
            $adjustment = $this->postJson('/api/material-adjustments', [
                'project_id' => $project->id, 'material_storing_id' => $lot->id, 'qty_delta' => -1, 'reason' => 'Opname',
            ])->assertCreated()->json('id');
            $canApprove = fn () => $this->getJson("/api/material-adjustments?project_id={$project->id}")
                ->assertOk()->json('0.can_approve');

            // Sebelum track P mendaftarkan kodenya, stock.write tetap cukup.
            $this->actAs('material');
            $this->assertTrue($canApprove());

            // [M-8] Begitu stock.adjust.approve terdaftar, stock.write saja tidak cukup.
            $permission = Permission::create([
                'code' => 'stock.adjust.approve', 'group_name' => 'material', 'label' => 'Approve Adjustment Stok', 'sort' => 35,
            ]);
            $this->actAs('material');
            $this->assertFalse($canApprove());
            $this->postJson("/api/material-adjustments/{$adjustment}/approve")->assertForbidden();
            $this->postJson("/api/material-adjustments/{$adjustment}/reject")->assertForbidden();

            Role::query()->where('code', 'material')->firstOrFail()->permissions()->attach($permission);
            $this->actAs('material');
            $this->assertTrue($canApprove());
            $this->postJson("/api/material-adjustments/{$adjustment}/approve")->assertOk();
            $this->assertEquals(9, (float) $lot->fresh()->balance);
        });
    }

    public function test_material_movement_feed_reads_ledger_not_legacy_stock(): void
    {
        $this->rolledBack(function () {
            [$project] = $this->auditProject('AUD-DWG-FEED');
            $lot = $this->auditLot($project, ['heat_no' => 'HT-FEED']);
            $this->actAs('material');
            $this->postJson('/api/material-issuings', [
                'project_id' => $project->id, 'issue_date' => '2026-12-09', 'requestor' => 'Audit',
                'material_storing_id' => $lot->id, 'qty' => 2,
            ])->assertCreated();

            // [M-9] Feed Overview/CSV dari material_stock_movements, terbaru di atas, qty bertanda.
            $row = $this->getJson("/api/material-stock-movements?project_id={$project->id}")->assertOk()->json('0');
            $this->assertSame(['OUT', -2.0, 'HT-FEED', $lot->item_name], [$row['kind'], (float) $row['qty'], $row['heat_no'], $row['description']]);
            $this->assertNotNull($row['move_date']);

            $this->actAs('hse');
            $this->getJson('/api/material-stock-movements')->assertForbidden();
        });
    }

    public function test_package_without_test_pressure_cannot_be_ready_for_test(): void
    {
        $this->rolledBack(function (): void {
            [$project, $drawing] = $this->auditProject();
            $this->actAs('testpackage');
            $joint = $this->auditJoint($drawing, ['status' => 'NDT_OK']);

            $pkg = $this->postJson('/api/test-packages', [
                'project_id' => $project->id, 'system_name' => 'Tanpa Tekanan',
                'blinds_installed' => true, 'joint_ids' => [$joint->id],
            ])->assertCreated()->json();

            $this->putJson("/api/test-packages/{$pkg['id']}", ['status' => 'READY_FOR_TEST'])
                ->assertStatus(422)->assertJsonValidationErrors(['test_pressure_bar']);

            $this->putJson("/api/test-packages/{$pkg['id']}", ['status' => 'READY_FOR_TEST', 'test_pressure_bar' => 12])
                ->assertOk()->assertJsonPath('status', 'READY_FOR_TEST');
        });
    }

    public function test_access_denied_message_uses_permission_labels_without_internals(): void
    {
        $this->actAs('engineer');

        $response = $this->getJson('/api/stock')->assertForbidden();
        $message = (string) $response->json('message');

        $this->assertStringStartsWith('Akses ditolak', $message);
        $this->assertStringNotContainsString('stock.view', $message);
        $this->assertStringContainsString('Lihat Material Control', $message);
        $this->assertArrayNotHasKey('exception', $response->json());
        $this->assertArrayNotHasKey('trace', $response->json());
    }

    public function test_material_user_adds_vendor_from_receiving_without_duplicates(): void
    {
        $this->rolledBack(function (): void {
            $name = 'PT Vendor Uji '.substr(uniqid(), -6);

            $this->actAs('hse');
            $this->postJson('/api/material-masters/vendors', ['name' => $name])->assertForbidden();

            $this->actAs('material');
            $this->postJson('/api/material-masters/vendors', ['name' => '  '])
                ->assertStatus(422)->assertJsonValidationErrors(['name']);

            $created = $this->postJson('/api/material-masters/vendors', ['name' => "  {$name}  "])
                ->assertCreated()->json();
            $this->assertSame($name, $created['name']);

            // Nama sama beda huruf besar kecil memakai vendor yang sudah ada dan mengaktifkannya lagi.
            SystemParameter::query()->whereKey($created['id'])->update(['is_active' => false]);
            $again = $this->postJson('/api/material-masters/vendors', ['name' => strtoupper($name)])
                ->assertOk()->json();
            $this->assertSame($created['id'], $again['id']);
            $this->assertSame(1, SystemParameter::query()
                ->where('category', 'material_vendor')->whereRaw('LOWER(name) = ?', [strtolower($name)])->count());

            $names = array_column($this->getJson('/api/material-masters/vendors')->assertOk()->json(), 'name');
            $this->assertContains($name, $names);
        });
    }

    public function test_requester_cancels_own_adjustment_instead_of_rejecting_it(): void
    {
        $this->rolledBack(function () {
            [$project] = $this->auditProject('AUD-DWG-CANCEL');
            $lot = $this->auditLot($project);
            $request = fn () => $this->postJson('/api/material-adjustments', [
                'project_id' => $project->id, 'material_storing_id' => $lot->id, 'qty_delta' => -1, 'reason' => 'Opname',
            ])->assertCreated()->json('id');
            $row = fn (int $id) => collect($this->getJson("/api/material-adjustments?project_id={$project->id}")->assertOk()->json())
                ->firstWhere('id', $id);

            $material = $this->actAs('material');
            $own = $request();
            $this->assertSame([false, true], [$row($own)['can_approve'], $row($own)['can_cancel']]);

            // Pengaju tidak bisa menolak sendiri; jalurnya Batalkan.
            $this->postJson("/api/material-adjustments/{$own}/reject")->assertStatus(422);
            $this->postJson("/api/material-adjustments/{$own}/cancel")->assertOk()->assertJsonPath('status', 'CANCELLED');
            $cancelled = MaterialAdjustment::find($own);
            $this->assertSame([null, true], [$cancelled->approved_by, $cancelled->cancelled_at !== null]);
            $this->assertEquals(10, (float) $lot->fresh()->balance);
            $this->postJson("/api/material-adjustments/{$own}/cancel")->assertStatus(422);
            $this->postJson("/api/material-adjustments/{$own}/approve")->assertStatus(422);

            // Pengajuan orang lain tidak bisa dibatalkan, hanya diputuskan.
            $this->actAs('superadmin');
            $other = $request();
            $this->actAs('material');
            $this->assertFalse($row($other)['can_cancel']);
            $this->postJson("/api/material-adjustments/{$other}/cancel")->assertStatus(422);
            $this->postJson("/api/material-adjustments/{$other}/reject")->assertOk();
            $this->assertSame($material->id, MaterialAdjustment::find($other)->approved_by);
        });
    }

    public function test_size_normalisation_keeps_fractions(): void
    {
        $expected = [
            '3/4"' => '3/4', '1/2"' => '1/2', '1-1/2"' => '1 1/2', '1 1/2"' => '1 1/2', '1.5' => '1 1/2',
            '4"' => '4', '4"-8"' => '4', '10 inch' => '10', '' => null,
        ];

        foreach ($expected as $input => $normalized) {
            $this->assertSame($normalized, PipeSchedule::normalizeSize((string) $input), "Ukuran {$input}");
        }

        $this->assertTrue(MaterialText::sizeMatches('2"-8"', '4'));
        $this->assertFalse(MaterialText::sizeMatches('2"-8"', '10"'));
        $this->assertFalse(MaterialText::sizeMatches('4"', '4"x2"'));
        $this->assertLessThanOrEqual(32, mb_strlen(MaterialText::bomSize('1/2", 3/4", 1", 1-1/2", 2", 3", 4", 6", 8"')));
    }

    public function test_boq_sync_keeps_manual_rows_and_prices_each_material(): void
    {
        $this->rolledBack(function () {
            [$project, $drawing] = $this->auditProject();
            [, $second] = [null, Drawing::create(['project_id' => $project->id, 'drawing_no' => 'AUD-DWG-2'])];
            $map = fn (Drawing $iso, string $no, string $group, int $dia) => WeldingMap::create([
                'project_id' => $project->id, 'drawing_id' => $iso->id, 'iso_drawing_no' => $iso->drawing_no,
                'spool_no' => 'SP-01', 'joint_no' => $no, 'size' => '99"', 'dia_inch' => $dia, 'location' => 'Shop', 'mat_a_group' => $group,
            ]);
            $map($drawing, 'J-1', 'Carbon Steel', 10);
            $map($drawing, 'J-2', 'Stainless Steel', 2);
            $map($second, 'J-1', 'Carbon Steel', 5);
            $this->actAs('engineer');

            $manual = $this->postJson('/api/engineering-boqs', [
                'project_id' => $project->id, 'item_code' => 'BOQ-MANUAL', 'work_scope' => 'Painting', 'total_amount' => 1000,
            ])->assertCreated()->json();
            $sync = fn (?int $drawingId = null) => $this->postJson('/api/engineering-boqs/sync-from-welding-map', [
                'project_id' => $project->id, 'drawing_id' => $drawingId,
            ]);

            $sync()->assertOk()->assertJsonPath('count', 2);
            $rows = EngineeringBoq::query()->where('project_id', $project->id)->where('source', 'AUTO');
            $this->assertEquals([15 * 55000, 2 * 110000], (clone $rows)->orderBy('item_code')->pluck('total_amount')->all());

            // Sinkron per drawing tidak menghitung joint yang sama dua kali.
            $sync($drawing->id)->assertOk();
            $this->assertEquals(17, (clone $rows)->sum('dia_inch_total'));
            $this->assertDatabaseHas('engineering_boqs', ['id' => $manual['id'], 'source' => 'MANUAL']);

            (clone $rows)->first()->update(['status' => 'APPROVED']);
            $sync()->assertStatus(422);
        });
    }

    public function test_auto_bom_refuses_class_without_template_and_other_project_line(): void
    {
        $this->rolledBack(function () {
            [$project, $drawing] = $this->auditProject();
            [$otherProject] = $this->auditProject('AUD-LAIN');
            $drawing->update(['line_no' => 'AUD-LINE', 'size_range' => '4", 4"']);
            LineService::create(['project_id' => $otherProject->id, 'line_no' => 'AUD-LINE', 'service_name' => 'Audit', 'piping_class' => 'Z9Z']);
            $this->actAs('engineer');

            $items = $this->postJson("/api/drawings/{$drawing->id}/generate-bom")->assertOk()->json('items');
            $this->assertNotContains('buah', array_column($items, 'unit'));

            // Fit-up dengan komponen yang sama tidak menambah baris kembar.
            $pipe = collect($items)->firstWhere('component_type', 'Pipe');
            $this->putJson("/api/drawings/{$drawing->id}", [
                'fitup_specs' => [['component_type' => 'Pipe', 'size' => '4', 'schedule' => str_replace('Sch ', 'SCH', $pipe['rating_sch'])]],
            ])->assertOk();
            $this->assertSame(count($items), BillOfMaterial::query()->where('drawing_id', $drawing->id)->count());

            LineService::create(['project_id' => $project->id, 'line_no' => 'AUD-LINE', 'service_name' => 'Audit', 'piping_class' => 'Z9Z']);
            $this->postJson("/api/drawings/{$drawing->id}/generate-bom")->assertStatus(422)->assertJsonValidationErrors('piping_class');
        });
    }

    public function test_bom_totals_follow_qty_and_cancelled_issuing_does_not_lock(): void
    {
        $this->rolledBack(function () {
            [$project, $drawing] = $this->auditProject();
            $bom = BillOfMaterial::create([
                'project_id' => $project->id, 'drawing_id' => $drawing->id, 'component_type' => 'Valve', 'description' => 'Gate',
                'size' => '4"', 'material_spec' => 'A216', 'qty' => 2, 'unit' => 'pcs', 'unit_price' => 100, 'weight_kg' => 50, 'department_id' => $drawing->department_id,
            ]);
            $issuing = MaterialIssuing::create([
                'project_id' => $project->id, 'issue_no' => 'MI-AUD-'.uniqid(), 'issue_date' => '2026-12-02', 'requestor' => 'Audit',
                'item_name' => 'Valve', 'specification' => 'A216', 'size' => '4"', 'heat_no' => '-', 'qty' => 1, 'unit' => 'pcs', 'bom_id' => $bom->id, 'status' => 'ISSUED',
            ]);
            $this->actAs('engineer');

            $this->putJson("/api/bill-of-materials/{$bom->id}", ['qty' => 4])->assertStatus(422);
            $issuing->update(['status' => 'CANCELLED']);
            $updated = $this->putJson("/api/bill-of-materials/{$bom->id}", ['qty' => 4])->assertOk()->json();
            $this->assertEquals([400, 100], [$updated['total_price'], $updated['weight_kg']]);
        });
    }

    public function test_drawing_rename_and_delete_respect_dependents(): void
    {
        $this->rolledBack(function () {
            [$project, $drawing] = $this->auditProject('AUD-LAMA');
            [$otherProject, $otherDrawing] = $this->auditProject('AUD-LAMA');
            $joint = $this->auditJoint($drawing);
            $otherJoint = $this->auditJoint($otherDrawing);
            $this->actAs('engineer');

            $this->putJson("/api/drawings/{$drawing->id}", ['drawing_no' => 'AUD-BARU', 'title' => '', 'total_spools' => ''])->assertOk();
            $this->assertSame(['AUD-BARU', 'AUD-LAMA'], [$joint->fresh()->drawing_no, $otherJoint->fresh()->drawing_no]);

            $this->putJson("/api/drawings/{$drawing->id}", ['project_id' => $otherProject->id])->assertStatus(422);
            $this->deleteJson("/api/drawings/{$drawing->id}")->assertStatus(422);

            $this->actAs('superadmin');
            $this->deleteJson("/api/projects/{$project->id}")->assertStatus(422)->assertJsonValidationErrors('project');
            $joint->delete();
            $this->deleteJson("/api/drawings/{$drawing->id}")->assertOk();
            $this->deleteJson("/api/projects/{$project->id}")->assertOk();
        });
    }

    public function test_drawing_file_opens_for_roles_that_list_drawings(): void
    {
        $this->rolledBack(function () {
            Storage::fake('local');
            Storage::disk('local')->put('drawings/audit.pdf', '%PDF-1.4');
            [, $drawing] = $this->auditProject();
            $drawing->update(['scan_path' => 'drawings/audit.pdf']);

            foreach (['qaqc', 'fabrication', 'testpackage', 'material', 'project_manager'] as $role) {
                $this->actAs($role);
                $this->get("/api/drawings/{$drawing->id}/file")->assertOk();
                $this->getJson('/api/pipe-standards')->assertOk();
            }
            $this->actAs('hse');
            $this->getJson('/api/system-parameters')->assertOk();

            // Lokasi berkas tidak bisa diarahkan klien ke berkas lain di disk privat.
            Storage::disk('local')->put('material-documents/rahasia.pdf', '%PDF-1.4');
            $this->actAs('engineer');
            $this->putJson("/api/drawings/{$drawing->id}", [
                'scan_path' => 'drawings/../material-documents/rahasia.pdf',
            ])->assertOk();
            $this->assertSame('drawings/audit.pdf', $drawing->fresh()->scan_path);

            $drawing->update(['scan_path' => 'drawings/../material-documents/rahasia.pdf']);
            $this->get("/api/drawings/{$drawing->id}/file")->assertNotFound();
        });
    }

    public function test_delegated_admin_cannot_touch_equal_or_higher_roles(): void
    {
        $this->rolledBack(function () {
            $admin = User::query()->where('email', 'engineer@pcm.local')->firstOrFail();
            $ownRole = Role::query()->where('code', $admin->role)->firstOrFail();
            $ownRole->permissions()->syncWithoutDetaching(Permission::query()
                ->whereIn('code', ['role.update', 'user.update', 'user.reset-password', 'access.update'])->pluck('id'));
            $pmRole = Role::query()->where('code', 'project_manager')->firstOrFail();
            $materialRole = Role::query()->where('code', 'material')->firstOrFail();
            $pm = User::query()->where('email', 'manager@pcm.local')->firstOrFail();
            $this->actAs('engineer');

            $this->putJson("/api/admin/roles/{$ownRole->id}", ['level' => 999])->assertForbidden();
            $this->putJson("/api/admin/roles/{$pmRole->id}", ['level' => 10])->assertForbidden();
            $this->putJson("/api/admin/roles/{$materialRole->id}", ['level' => 90])->assertForbidden();
            $this->putJson("/api/admin/roles/{$materialRole->id}", ['name' => 'Material Control'])->assertOk();
            $this->postJson("/api/admin/users/{$pm->id}/password", ['password' => 'diambilalih'])->assertForbidden();
            $this->putJson("/api/admin/roles/{$pmRole->id}/permissions", ['permissions' => []])->assertForbidden();

            $this->assertSame(80, (int) $pmRole->fresh()->level);
            $this->assertSame(60, (int) $ownRole->fresh()->level);
        });
    }

    public function test_hse_permit_status_flow_is_enforced(): void
    {
        $this->rolledBack(function () {
            [$project] = $this->auditProject();
            // Diajukan pelaksana; HSE tidak boleh memutus permitnya sendiri.
            $this->actAs('fabrication');
            $permit = $this->postJson('/api/hse-permits', [
                'project_id' => $project->id, 'permit_type' => 'HOT_WORK', 'work_location' => 'Shop', 'work_scope' => 'Las',
                'applicant_name' => 'Mandor', 'valid_from' => '2026-12-02T01:00:00.000Z', 'valid_to' => '2026-12-02T10:00:00.000Z',
            ])->assertCreated()->json();
            $id = $permit['id'];
            $this->actAs('hse');

            // Tutup hanya dari APPROVED [H-4].
            $this->putJson("/api/hse-permits/{$id}", ['status' => 'CLOSED'])->assertStatus(422);

            // Approve hanya dari PENDING.
            $this->postJson("/api/hse-permits/{$id}/reject", ['rejection_reason' => 'APD kurang'])->assertOk();
            $this->postJson("/api/hse-permits/{$id}/approve")->assertStatus(422);
            $this->putJson("/api/hse-permits/{$id}", ['status' => 'APPROVED'])->assertStatus(422);

            $this->putJson("/api/hse-permits/{$id}", ['status' => 'PENDING'])->assertOk();
            $this->postJson("/api/hse-permits/{$id}/approve")->assertOk()->assertJsonPath('status', 'APPROVED');

            // Permit APPROVED dan CLOSED tidak bisa dihapus.
            $this->deleteJson("/api/hse-permits/{$id}")->assertStatus(422);
            $this->putJson("/api/hse-permits/{$id}", ['status' => 'CLOSED'])->assertOk();
            $this->deleteJson("/api/hse-permits/{$id}")->assertStatus(422);
            $this->assertNotNull(HsePermit::find($id));
        });
    }

    public function test_hse_permit_terms_and_closure_are_protected(): void
    {
        $this->rolledBack(function () {
            [$project] = $this->auditProject();
            $permitData = [
                'project_id' => $project->id, 'permit_type' => 'HOT_WORK', 'work_location' => 'Shop', 'work_scope' => 'Las',
                'applicant_name' => 'Mandor', 'valid_from' => '2026-12-02T01:00:00.000Z', 'valid_to' => '2026-12-02T10:00:00.000Z',
            ];

            // Petugas dengan hse.write saja tidak bisa menyetujui diri sendiri.
            $writer = $this->actAs('hse');
            $role = Role::query()->where('code', $writer->role)->firstOrFail();
            $approveId = Permission::query()->where('code', 'hse.approve')->value('id');
            $role->permissions()->detach($approveId);
            $this->actAs('hse');

            $permit = $this->postJson('/api/hse-permits', ['status' => 'APPROVED'] + $permitData)
                ->assertCreated()->assertJsonPath('status', 'PENDING')->json();
            $this->putJson("/api/hse-permits/{$permit['id']}", ['status' => 'APPROVED'])->assertForbidden();
            $this->putJson("/api/hse-permits/{$permit['id']}", ['valid_to' => '2026-12-01T00:00:00Z'])->assertStatus(422);

            HsePermit::whereKey($permit['id'])->update(['status' => 'APPROVED', 'approved_by' => $writer->id]);
            $this->putJson("/api/hse-permits/{$permit['id']}", ['status' => 'APPROVED', 'notes' => 'catatan'])
                ->assertOk()->assertJsonPath('status', 'APPROVED');
            $this->putJson("/api/hse-permits/{$permit['id']}", ['status' => 'APPROVED', 'work_scope' => 'Las di ketinggian'])
                ->assertOk()->assertJsonPath('status', 'PENDING')->assertJsonPath('approved_by', null);

            $role->permissions()->attach($approveId);
            $this->actAs('hse');
            HsePermit::whereKey($permit['id'])->update(['status' => 'CLOSED']);
            $this->putJson("/api/hse-permits/{$permit['id']}", ['status' => 'APPROVED'])->assertStatus(422);
            $this->postJson("/api/hse-permits/{$permit['id']}/approve")->assertStatus(422);
            $this->postJson("/api/hse-permits/{$permit['id']}/reject", ['rejection_reason' => 'x'])->assertStatus(422);
        });
    }

    public function test_hazard_overdue_follows_wib_day(): void
    {
        $this->rolledBack(function () {
            [$project] = $this->auditProject();
            HseHazard::create([
                'project_id' => $project->id, 'hazard_no' => 'HZD-WIB-'.uniqid(), 'found_date' => '2026-12-08', 'location' => 'Shop',
                'category' => 'UNSAFE_ACT', 'severity' => 'LOW', 'description' => 'Batas WIB', 'status' => 'OPEN',
                'due_date' => '2026-12-09', 'pic_name' => 'Mandor',
                'department_id' => Department::query()->where('code', 'HSE')->value('id'),
            ]);
            $this->actAs('hse');

            // 9 Des 20:00 UTC = 10 Des 03:00 WIB: tenggat 9 Des sudah lewat [H-7].
            $this->travelTo(Carbon::parse('2026-12-09 20:00:00', 'UTC'));
            $this->getJson("/api/hse-summary?project_id={$project->id}")->assertOk()->assertJsonPath('hazards.overdue', 1);
            $this->getJson("/api/hse-hazards?project_id={$project->id}&overdue=1")->assertOk()->assertJsonCount(1);

            // 9 Des 16:00 UTC = 9 Des 23:00 WIB: belum lewat.
            $this->travelTo(Carbon::parse('2026-12-09 16:00:00', 'UTC'));
            $this->getJson("/api/hse-summary?project_id={$project->id}")->assertOk()->assertJsonPath('hazards.overdue', 0);
            $this->travelBack();
        });
    }

    public function test_hazard_reporter_identity_follows_login(): void
    {
        $this->rolledBack(function () {
            [$project] = $this->auditProject();
            $hazard = [
                'project_id' => $project->id, 'location' => 'Shop', 'category' => 'UNSAFE_ACT', 'severity' => 'LOW',
                'description' => 'Audit pelapor', 'pic_name' => 'Mandor', 'pic_company' => 'PT Subcon',
                'reporter_name' => 'Nama Palsu', 'reporter_company' => 'PT Palsu',
            ];

            // Non-HSE tidak bisa melapor atas nama orang lain [H-6].
            $reporter = $this->actAs('construction');
            $this->postJson('/api/hse-hazards', $hazard)->assertCreated()
                ->assertJsonPath('reporter_name', $reporter->name)
                ->assertJsonPath('reporter_company', null)
                ->assertJsonPath('reported_by', $reporter->id);

            // HSE boleh mencatat atas nama pekerja tanpa akun; pengirim tetap tercatat.
            $this->app['auth']->forgetGuards();
            $hse = $this->actAs('hse');
            $this->postJson('/api/hse-hazards', $hazard)->assertCreated()
                ->assertJsonPath('reporter_name', 'Nama Palsu')
                ->assertJsonPath('reported_by', $hse->id);
        });
    }

    public function test_hazard_closure_and_anonymous_reporter_are_protected(): void
    {
        $this->rolledBack(function () {
            [$project] = $this->auditProject();
            $pic = User::query()->where('email', 'fabrication@pcm.local')->firstOrFail();
            $hazard = HseHazard::create([
                'project_id' => $project->id, 'hazard_no' => 'HZD-AUD-'.uniqid(), 'found_date' => '2026-12-02', 'location' => 'Shop',
                'category' => 'UNSAFE_ACT', 'severity' => 'LOW', 'description' => 'Audit', 'status' => 'OPEN', 'pic_user_id' => $pic->id,
                'is_anonymous' => true, 'reporter_name' => 'Nama Asli', 'reported_by' => $pic->id,
                'department_id' => Department::query()->where('code', 'HSE')->value('id'),
            ]);

            $this->actAs('hse');
            $this->getJson("/api/hse-hazards/{$hazard->id}")->assertJsonPath('reporter_name', 'Nama Asli');
            $this->putJson("/api/hse-hazards/{$hazard->id}", ['status' => 'CLOSED'])->assertStatus(422);

            $this->actAs('fabrication');
            $this->getJson("/api/hse-hazards/{$hazard->id}")->assertOk()->assertJsonPath('reporter_name', 'Anonim')->assertJsonPath('reported_by', null);
            $this->putJson("/api/hse-hazards/{$hazard->id}", ['status' => 'RESOLVED', 'corrective_action' => 'Diperbaiki'])
                ->assertOk()->assertJsonPath('reporter_name', 'Anonim');

            $hazard->refresh()->update(['status' => 'CLOSED']);
            $this->putJson("/api/hse-hazards/{$hazard->id}", ['status' => 'IN_PROGRESS'])->assertStatus(422);
        });
    }

    public function test_deactivated_user_loses_access_immediately(): void
    {
        $this->rolledBack(function () {
            $token = $this->token('material');
            $user = User::query()->where('email', 'material@pcm.local')->firstOrFail();
            $this->getJson('/api/me', ['Authorization' => "Bearer {$token}"])->assertOk();

            // Nonaktif langsung dari database pun harus memutus token lama.
            $user->update(['is_active' => false]);
            $this->app['auth']->forgetGuards();
            $this->getJson('/api/me', ['Authorization' => "Bearer {$token}"])->assertUnauthorized();

            $user->update(['is_active' => true]);
            $this->actAs('superadmin');
            $this->putJson("/api/admin/users/{$user->id}", ['is_active' => false])->assertOk();
            $this->assertSame(0, $user->tokens()->count());
        });
    }

    public function test_user_admin_cannot_escalate_privileges(): void
    {
        $this->rolledBack(function () {
            $admin = User::query()->where('email', 'engineer@pcm.local')->firstOrFail();
            $role = Role::query()->where('code', $admin->role)->firstOrFail();
            $grant = fn (array $codes) => $role->permissions()->syncWithoutDetaching(Permission::query()->whereIn('code', $codes)->pluck('id'));
            $grant(['user.create', 'user.update', 'user.delete', 'user.reset-password', 'access.update']);
            $superadmin = User::query()->where('role', 'superadmin')->firstOrFail();
            $target = User::query()->where('email', 'material@pcm.local')->firstOrFail();
            $this->actAs('engineer');

            $newUser = ['name' => 'Baru', 'email' => 'audit-baru@pcm.local', 'password' => 'rahasia123'];
            $this->postJson('/api/admin/users', ['role' => 'superadmin'] + $newUser)->assertForbidden();
            $this->postJson('/api/admin/users', ['role' => 'material'] + $newUser)->assertCreated();
            $this->postJson("/api/admin/users/{$superadmin->id}/password", ['password' => 'diambilalih'])->assertForbidden();
            $this->putJson("/api/admin/users/{$superadmin->id}", ['email' => 'curi@pcm.local'])->assertForbidden();
            $this->deleteJson("/api/admin/users/{$superadmin->id}")->assertForbidden();
            $this->putJson("/api/admin/users/{$target->id}", ['role' => 'fabrication'])->assertForbidden();
            $this->putJson("/api/admin/users/{$target->id}", ['name' => 'Nama Baru', 'role' => $target->role])->assertOk();

            $grant(['role.assign']);
            $this->actAs('engineer');
            $this->putJson("/api/admin/users/{$admin->id}/role", ['role' => 'material'])->assertForbidden();
            $this->putJson("/api/admin/users/{$target->id}/role", ['role' => 'project_manager'])->assertForbidden();
            $this->putJson("/api/admin/roles/{$role->id}/permissions", ['permissions' => ['user.view']])->assertForbidden();

            $materialRole = Role::query()->where('code', 'material')->firstOrFail();
            $this->putJson("/api/admin/roles/{$materialRole->id}/permissions", ['permissions' => ['project.delete']])->assertForbidden();
        });
    }

    public function test_reseeding_keeps_admin_changes(): void
    {
        $this->rolledBack(function () {
            $role = Role::query()->where('code', 'material')->firstOrFail();
            $role->permissions()->detach(Permission::query()->where('code', 'stock.write')->value('id'));
            $role->update(['name' => 'Gudang']);
            Permission::query()->where('code', 'hse.hazard.report')->delete();
            $user = User::query()->where('email', 'material@pcm.local')->firstOrFail();
            $user->update(['password' => 'sandi-baru-aman', 'is_active' => false]);
            $customPipe = PipeStandard::query()->create([
                'nps' => '99"', 'schedule' => 'Sch 99', 'outer_diameter_mm' => 1, 'wall_thickness_mm' => 1, 'weight_kg_m' => 1,
            ]);

            $this->seed();

            $codes = $role->fresh()->permissions()->pluck('code');
            $this->assertNotContains('stock.write', $codes, 'Izin yang dicabut admin tidak boleh kembali.');
            $this->assertContains('hse.hazard.report', $codes, 'Izin baru tetap dibagikan.');
            $this->assertSame('Gudang', $role->fresh()->name);
            $this->assertFalse($user->fresh()->is_active);
            $this->assertTrue(Hash::check('sandi-baru-aman', $user->fresh()->password));
            $this->assertNotNull($customPipe->fresh());
        });
    }

    public function test_project_manager_reads_material_data_of_every_department(): void
    {
        $this->rolledBack(function () {
            [$project] = $this->auditProject();
            $lot = $this->auditLot($project);
            $adjustment = MaterialAdjustment::create([
                'project_id' => $project->id, 'material_storing_id' => $lot->id, 'adjustment_no' => 'ADJ-AUD-'.uniqid(),
                'qty_delta' => 1, 'balance_before' => 10, 'reason' => 'Audit', 'status' => 'PENDING',
                'requested_by' => User::query()->where('email', 'material@pcm.local')->value('id'),
            ]);
            $this->actAs('project_manager');

            $this->getJson("/api/material-reports/stock?project_id={$project->id}")->assertOk()->assertSee($lot->item_code);
            $this->getJson("/api/material-documents?documentable_type=storing&documentable_id={$lot->id}")->assertOk();
            $this->getJson("/api/material-adjustments?project_id={$project->id}")->assertOk()->assertJsonPath('0.id', $adjustment->id);
            $this->getJson('/api/project-members')->assertOk();

            // Lot yang punya koreksi stok adalah riwayat, tidak bisa dihapus.
            $this->actAs('material');
            $this->deleteJson("/api/material-storings/{$lot->id}")->assertForbidden();
            $this->actAs('superadmin');
            $this->deleteJson("/api/material-storings/{$lot->id}")->assertStatus(422);
        });
    }

    public function test_overview_is_project_scoped_and_counts_ndt_only(): void
    {
        $this->rolledBack(function () {
            [$project, $drawing] = $this->auditProject();
            $joint = $this->auditJoint($drawing);
            foreach ([['VISUAL', 'FAIL'], ['RT', 'PASS'], ['RT', 'FAIL']] as $index => [$kind, $result]) {
                Inspection::create(['joint_id' => $joint->id, 'kind' => $kind, 'result' => $result, 'report_no' => 'AUD-'.uniqid().$index]);
            }
            $this->auditLot($project, ['item_name' => 'Gasket', 'stock_in' => 3, 'balance' => 3, 'min_stock_alert' => 5]);
            $this->actAs('project_manager');

            $overview = $this->getJson("/api/overview?project_id={$project->id}")->assertOk()->json();
            $this->assertEquals([1, 50], [$overview['joints_total'], $overview['ndt_reject_pct']]);
            $this->assertSame(['Gasket'], array_column($overview['stock_alerts'], 'description'));
            $this->assertSame([$joint->id], array_column($this->getJson("/api/joints?project_id={$project->id}")->json(), 'id'));
        });
    }

    public function test_overview_counts_repair_joints_at_their_reached_stage(): void
    {
        $this->rolledBack(function () {
            [$project, $drawing] = $this->auditProject();
            $visualPassed = $this->auditJoint($drawing, ['seq' => 1, 'status' => 'REPAIR', 'shop_field' => 'Shop', 'size_in' => 4]);
            Inspection::create(['joint_id' => $visualPassed->id, 'kind' => 'VISUAL', 'result' => 'PASS', 'report_no' => 'AUD-'.uniqid()]);
            $this->auditJoint($drawing, ['seq' => 2, 'status' => 'REPAIR', 'shop_field' => 'Shop', 'size_in' => 2]);
            $this->auditJoint($drawing, ['seq' => 3, 'status' => 'REPAIR', 'shop_field' => 'Shop', 'joint_type' => 'BOLTED', 'size_in' => 2]);
            $this->actAs('project_manager');

            $groups = collect($this->getJson("/api/overview?project_id={$project->id}")->assertOk()->json('joint_groups'));

            $this->assertSame(3, $groups->where('status', 'REPAIR')->sum('total'));
            $this->assertEquals(
                ['FITUP_OK' => 1, 'VISUAL_OK' => 1, 'WELDED' => 1],
                $groups->groupBy('reached_status')->map->sum('total')->sortKeys()->all()
            );
            $this->assertEquals(4.0, $groups->firstWhere('reached_status', 'VISUAL_OK')['dia_inch']);
        });
    }

    public function test_pmo_numbers_are_validated_and_milestone_reopens(): void
    {
        $this->rolledBack(function () {
            [$project] = $this->auditProject();
            $user = $this->actAs('superadmin');

            $this->postJson('/api/daily-progress', [
                'project_id' => $project->id, 'prog_date' => '2026-12-02', 'scope' => 'Las', 'qty' => -1,
            ])->assertStatus(422);
            $this->postJson('/api/daily-progress', [
                'project_id' => $project->id, 'prog_date' => '2026-12-02', 'scope' => 'Las', 'qty' => 5, 'team' => '',
            ])->assertCreated();
            $this->postJson('/api/budget-items', [
                'project_id' => $project->id, 'item_code' => 'B-1', 'scope_description' => 'X', 'unit_price' => -5,
            ])->assertStatus(422);

            $milestone = ProjectMilestone::create([
                'project_id' => $project->id, 'user_id' => $user->id, 'code' => 'M-AUD', 'name' => 'Audit', 'status' => 'PENDING',
            ]);
            $activity = $milestone->activities()->create(['day_number' => 1, 'activity' => 'Kerja', 'time_start' => '08:00', 'time_end' => '17:00']);
            $toggle = fn (bool $done) => $this->patchJson("/api/milestone-activities/{$activity->id}/toggle", ['is_done' => $done])->assertOk();

            $toggle(true)->assertJsonPath('status', 'COMPLETED');
            $toggle(false)->assertJsonPath('status', 'PENDING')->assertJsonPath('actual_date', null);
        });
    }

    public function test_project_report_endpoints_filter_per_project_and_count_passed_test_packages(): void
    {
        $this->rolledBack(function () {
            [$projectA, $drawingA] = $this->auditProject();
            [$projectB, $drawingB] = $this->auditProject();
            $jointA = $this->auditJoint($drawingA, ['seq' => 1]);
            $jointB = $this->auditJoint($drawingB, ['seq' => 1]);

            $inspA = Inspection::create([
                'joint_id' => $jointA->id,
                'kind' => 'RT',
                'result' => 'PASS',
                'report_no' => 'QC-A-'.uniqid(),
            ]);
            $inspB = Inspection::create([
                'joint_id' => $jointB->id,
                'kind' => 'RT',
                'result' => 'FAIL',
                'report_no' => 'QC-B-'.uniqid(),
            ]);

            $qaqcDeptId = Department::query()->where('code', 'QAQC')->value('id');
            $hseDeptId = Department::query()->where('code', 'HSE')->value('id');
            $matDeptId = Department::query()->where('code', 'MAT')->value('id');

            foreach (['DRAFT', 'PASSED', 'REINSTATED', 'CLOSED', 'FAILED'] as $idx => $status) {
                TestPackage::create([
                    'project_id' => $projectA->id,
                    'pkg_no' => "TP-A-{$idx}-".uniqid(),
                    'system_name' => 'Sys A',
                    'line_no' => 'L-A',
                    'status' => $status,
                    'department_id' => $qaqcDeptId,
                ]);
            }
            TestPackage::create([
                'project_id' => $projectB->id,
                'pkg_no' => 'TP-B-'.uniqid(),
                'system_name' => 'Sys B',
                'line_no' => 'L-B',
                'status' => 'PASSED',
                'department_id' => $qaqcDeptId,
            ]);

            HseLog::create([
                'project_id' => $projectA->id,
                'log_no' => 'HSE-A-1-'.uniqid(),
                'log_date' => '2026-12-01',
                'kind' => 'tbm',
                'description' => 'Log A1',
                'status' => 'open',
                'department_id' => $hseDeptId,
            ]);
            HseLog::create([
                'project_id' => $projectA->id,
                'log_no' => 'HSE-A-2-'.uniqid(),
                'log_date' => '2026-12-02',
                'kind' => 'tbm',
                'description' => 'Log A2',
                'status' => 'closed',
                'department_id' => $hseDeptId,
            ]);
            HseLog::create([
                'project_id' => $projectB->id,
                'log_no' => 'HSE-B-1-'.uniqid(),
                'log_date' => '2026-12-01',
                'kind' => 'tbm',
                'description' => 'Log B1',
                'status' => 'open',
                'department_id' => $hseDeptId,
            ]);

            $lotA = $this->auditLot($projectA, ['item_name' => 'Pipe Project A', 'department_id' => $matDeptId]);
            $lotB = $this->auditLot($projectB, ['item_name' => 'Pipe Project B', 'department_id' => $matDeptId]);

            MaterialReceiving::create([
                'project_id' => $projectA->id,
                'arrival_date' => '2026-12-01',
                'shipment_no' => 'SHP-A-'.uniqid(),
                'po_no' => 'PO-A-1',
                'vendor' => 'Vendor A',
                'item_name' => 'Pipe Project A',
                'description' => 'Pipe Project A',
                'specification' => 'A106-B',
                'size' => '4"',
                'qty' => 10,
                'unit' => 'm',
                'heat_no' => 'HT-A-1',
                'status' => 'ACCEPTED',
                'department_id' => $matDeptId,
            ]);
            MaterialReceiving::create([
                'project_id' => $projectB->id,
                'arrival_date' => '2026-12-01',
                'shipment_no' => 'SHP-B-'.uniqid(),
                'po_no' => 'PO-B-1',
                'vendor' => 'Vendor B',
                'item_name' => 'Pipe Project B',
                'description' => 'Pipe Project B',
                'specification' => 'A106-B',
                'size' => '4"',
                'qty' => 20,
                'unit' => 'm',
                'heat_no' => 'HT-B-1',
                'status' => 'ACCEPTED',
                'department_id' => $matDeptId,
            ]);

            $this->actAs('project_manager');

            $inspIds = array_column($this->getJson("/api/inspections?project_id={$projectA->id}")->assertOk()->json(), 'id');
            $this->assertContains($inspA->id, $inspIds);
            $this->assertNotContains($inspB->id, $inspIds);

            $tpRows = $this->getJson("/api/test-packages?project_id={$projectA->id}")->assertOk()->json();
            $this->assertCount(5, $tpRows);
            $this->assertSame([$projectA->id], array_values(array_unique(array_column($tpRows, 'project_id'))));

            $hseRows = $this->getJson("/api/hse?project_id={$projectA->id}")->assertOk()->json();
            $this->assertCount(2, $hseRows);
            $this->assertSame([$projectA->id], array_values(array_unique(array_column($hseRows, 'project_id'))));

            $recA = $this->getJson("/api/material-reports/receiving?project_id={$projectA->id}")->assertOk()->json('rows');
            $this->assertSame(['Pipe Project A'], array_column($recA, 'item_name'));

            $stockA = $this->getJson("/api/material-reports/stock?project_id={$projectA->id}")->assertOk()->json('rows');
            $this->assertSame([$lotA->item_code], array_column($stockA, 'item_code'));
            $this->assertNotContains($lotB->item_code, array_column($stockA, 'item_code'));

            $overviewA = $this->getJson("/api/overview?project_id={$projectA->id}")->assertOk()->json();
            $this->assertSame(5, $overviewA['test_packages_total']);
            $this->assertSame(3, $overviewA['test_packages_passed']);
            $this->assertSame(2, $overviewA['hse_total']);
            $this->assertSame(1, $overviewA['hse_open']);
        });
    }

    public function test_pm_resources_are_isolated_per_project_without_legacy_fallback(): void
    {
        $this->rolledBack(function () {
            [$projectA, $drawingA] = $this->auditProject();
            [$projectB, $drawingB] = $this->auditProject();
            $pm = $this->actAs('project_manager');
            $pmoDept = Department::query()->where('code', 'PMO')->value('id');

            $scopeA = Scope::create(['project_id' => $projectA->id, 'scope' => 'Scope A', 'unit' => 'DI', 'contract_qty' => 10, 'cumulative_qty' => 2, 'department_id' => $pmoDept]);
            $scopeB = Scope::create(['project_id' => $projectB->id, 'scope' => 'Scope B', 'unit' => 'DI', 'contract_qty' => 20, 'cumulative_qty' => 4, 'department_id' => $pmoDept]);

            $dailyA = DailyProgress::create(['project_id' => $projectA->id, 'prog_date' => '2026-12-01', 'scope' => 'Scope A', 'qty' => 2, 'department_id' => $pmoDept]);
            $dailyB = DailyProgress::create(['project_id' => $projectB->id, 'prog_date' => '2026-12-01', 'scope' => 'Scope B', 'qty' => 4, 'department_id' => $pmoDept]);

            $budgetA = BudgetItem::create(['project_id' => $projectA->id, 'item_code' => 'BUD-A-'.uniqid(), 'scope_description' => 'Budget A', 'total_budget' => 1000, 'department_id' => $pmoDept]);
            $budgetB = BudgetItem::create(['project_id' => $projectB->id, 'item_code' => 'BUD-B-'.uniqid(), 'scope_description' => 'Budget B', 'total_budget' => 2000, 'department_id' => $pmoDept]);

            $msA = ProjectMilestone::create(['project_id' => $projectA->id, 'user_id' => $pm->id, 'code' => 'MS-A', 'name' => 'MS A', 'department_id' => $pmoDept]);
            $msB = ProjectMilestone::create(['project_id' => $projectB->id, 'user_id' => $pm->id, 'code' => 'MS-B', 'name' => 'MS B', 'department_id' => $pmoDept]);

            $this->assertSame([$scopeA->id], array_column($this->getJson("/api/scopes?project_id={$projectA->id}")->assertOk()->json(), 'id'));
            $this->assertSame([$scopeB->id], array_column($this->getJson("/api/scopes?project_id={$projectB->id}")->assertOk()->json(), 'id'));
            $this->assertSame([$dailyA->id], array_column($this->getJson("/api/daily-progress?project_id={$projectA->id}")->assertOk()->json(), 'id'));
            $this->assertSame([$budgetA->id], array_column($this->getJson("/api/budget-items?project_id={$projectA->id}")->assertOk()->json(), 'id'));
            $this->assertSame([$msA->id], array_column($this->getJson("/api/project-milestones?project_id={$projectA->id}")->assertOk()->json(), 'id'));
            $this->assertNotContains($msB->id, array_column($this->getJson("/api/project-milestones?project_id={$projectA->id}")->assertOk()->json(), 'id'));
        });
    }

    public function test_budget_item_total_is_computed_on_server(): void
    {
        $this->rolledBack(function () {
            [$project] = $this->auditProject();
            $this->actAs('superadmin');

            $created = $this->postJson('/api/budget-items', [
                'project_id' => $project->id,
                'item_code' => 'BUD-CALC-'.uniqid(),
                'scope_description' => 'Fabrikasi Pipa',
                'contract_qty' => 2,
                'unit_price' => 150000,
                'labor_cost' => 500000,
                'equipment_cost' => 250000,
                'consumable_cost' => 100000,
                'total_budget' => 999999999,
            ])->assertCreated()->json();

            $this->assertEquals(1150000, (float) $created['total_budget']);

            $updated = $this->putJson("/api/budget-items/{$created['id']}", [
                'labor_cost' => 600000,
                'total_budget' => 1,
            ])->assertOk()->json();

            $this->assertEquals(1250000, (float) $updated['total_budget']);
        });
    }

    public function test_milestone_update_upserts_activities_without_deleting_ids_or_progress(): void
    {
        $this->rolledBack(function () {
            [$project] = $this->auditProject();
            $pm = $this->actAs('superadmin');

            $created = $this->postJson('/api/project-milestones', [
                'project_id' => $project->id,
                'user_id' => $pm->id,
                'code' => 'MS-UPSERT-'.uniqid(),
                'name' => 'Upsert Test',
                'start_date' => '2026-12-01',
                'target_date' => '2026-12-05',
                'activities' => [
                    ['day_number' => 1, 'time_start' => '08:00', 'time_end' => '10:00', 'activity' => 'Aktivitas 1'],
                    ['day_number' => 1, 'time_start' => '10:00', 'time_end' => '12:00', 'activity' => 'Aktivitas 2'],
                ],
            ])->assertCreated()->json();

            $act1 = $created['activities'][0];
            $act2 = $created['activities'][1];

            $this->patchJson("/api/milestone-activities/{$act1['id']}/toggle", ['is_done' => true])->assertOk();
            $this->patchJson("/api/milestone-activities/{$act1['id']}/note", ['notes' => 'Catatan awal'])->assertOk();

            $updated = $this->putJson("/api/project-milestones/{$created['id']}", [
                'name' => 'Upsert Test Edited',
                'activities' => [
                    ['id' => $act1['id'], 'day_number' => 1, 'time_start' => '08:00', 'time_end' => '10:00', 'activity' => 'Aktivitas 1 Revisi'],
                    ['day_number' => 2, 'time_start' => '08:00', 'time_end' => '11:00', 'activity' => 'Aktivitas 3 Baru'],
                ],
            ])->assertOk()->json();

            $this->assertCount(2, $updated['activities']);
            $kept = collect($updated['activities'])->firstWhere('id', $act1['id']);
            $this->assertNotNull($kept);
            $this->assertSame('Aktivitas 1 Revisi', $kept['activity']);
            $this->assertTrue((bool) $kept['is_done']);
            $this->assertSame('Catatan awal', $kept['notes']);
            $this->assertNull(collect($updated['activities'])->firstWhere('id', $act2['id']));
        });
    }

    public function test_read_cross_department_does_not_widen_write_scope_p8(): void
    {
        $this->rolledBack(function () {
            [, $drawing] = $this->auditProject();
            $matRole = Role::query()->where('code', 'material')->firstOrFail();
            $drawWriteId = Permission::query()->where('code', 'drawing.write')->value('id');
            $matRole->permissions()->syncWithoutDetaching([$drawWriteId]);

            // Material punya stock.view (baca lintas dept ke drawings), namun tidak boleh ubah/hapus drawing milik ENG.
            $this->actAs('material');
            $this->getJson('/api/drawings')->assertOk();
            $this->putJson("/api/drawings/{$drawing->id}", ['title' => 'Dibajak MAT'])->assertNotFound();
            $this->deleteJson("/api/drawings/{$drawing->id}")->assertNotFound();
        });
    }

    public function test_security_login_ip_throttle_sanctum_cors_and_friendly_errors_p9_p10_p12(): void
    {
        $this->rolledBack(function () {
            // P-9: expiry token Sanctum default 12 jam (720 menit) dan konfigurasi CORS dibatasi.
            $this->assertSame(720, (int) config('sanctum.expiration'));
            $this->assertNotContains('*', config('cors.allowed_origins'));

            // P-9: throttle login per IP meski email berbeda-beda.
            RateLimiter::clear('login-ip|127.0.0.1');
            for ($i = 1; $i <= 20; $i++) {
                $this->postJson('/api/login', [
                    'email' => "brute{$i}@pcm.local",
                    'password' => 'salah',
                ])->assertStatus(401);
            }
            $this->postJson('/api/login', [
                'email' => 'brute21@pcm.local',
                'password' => 'salah',
            ])->assertStatus(429);
            RateLimiter::clear('login-ip|127.0.0.1');

            // P-10: /overview wajib dashboard.view.
            $matRole = Role::query()->where('code', 'material')->firstOrFail();
            $dashId = Permission::query()->where('code', 'dashboard.view')->value('id');
            $matRole->permissions()->detach($dashId);
            $this->actAs('material');
            $resp403 = $this->getJson('/api/overview')->assertForbidden()->json('message');
            $this->assertStringNotContainsString('dashboard.view', $resp403);
            $matRole->permissions()->syncWithoutDetaching([$dashId]);

            // P-10: admin tidak boleh ubah email/departemen diri sendiri dan level role konsisten (>=).
            $admin = User::query()->where('email', 'engineer@pcm.local')->firstOrFail();
            $engRole = Role::query()->where('code', 'engineer')->firstOrFail();
            $grantIds = Permission::query()->whereIn('code', ['user.create', 'user.update'])->pluck('id');
            $engRole->permissions()->syncWithoutDetaching($grantIds);
            $otherDept = Department::query()->where('code', 'MAT')->value('id');
            $this->actAs('engineer');

            $this->putJson("/api/admin/users/{$admin->id}", ['email' => 'baru@pcm.local'])->assertForbidden();
            $this->putJson("/api/admin/users/{$admin->id}", ['department_id' => $otherDept])->assertForbidden();
            $this->postJson('/api/admin/users', [
                'name' => 'Setara', 'email' => 'setara@pcm.local', 'password' => 'rahasia123', 'role' => 'engineer',
            ])->assertForbidden();

            // P-12: 404 tidak membocorkan nama class model App\Models\... dan validasi berbahasa Indonesia.
            $resp404 = $this->getJson('/api/drawings/999999')->assertNotFound()->json('message');
            $this->assertStringNotContainsString('App\\Models', (string) $resp404);

            $errMsg = $this->postJson('/api/drawings', [])->assertStatus(422)->json('message');
            $this->assertStringContainsString('wajib diisi', $errMsg);
        });
    }

    public function test_access_decisions_d1_d5_d6_d7_p11(): void
    {
        $this->rolledBack(function () {
            // D-6: qaqc tidak lagi punya joint.write, tapi punya joint.view + inspection.write + report.view.
            $qaqc = User::query()->where('email', 'qaqc@pcm.local')->firstOrFail();
            $this->assertFalse($qaqc->hasPermission('joint.write'));
            $this->assertTrue($qaqc->hasPermission('joint.view'));
            $this->assertTrue($qaqc->hasPermission('inspection.write'));
            $this->assertTrue($qaqc->hasPermission('report.view'));

            // D-7: role operasional memiliki report.view.
            foreach (['engineer', 'material', 'fabrication', 'testpackage', 'hse'] as $code) {
                $email = "{$code}@pcm.local";
                $u = User::query()->where('email', $email)->firstOrFail();
                $this->assertTrue($u->hasPermission('report.view'), "{$code} harus punya report.view");
            }

            // Progress Control bersifat read-only untuk pemantauan progres & grafik.
            $fab = User::query()->where('email', 'fabrication@pcm.local')->firstOrFail();
            $pm = User::query()->where('email', 'manager@pcm.local')->firstOrFail();
            $this->assertFalse($fab->hasPermission('progress.write'));
            $this->assertFalse($pm->hasPermission('progress.write'));
            $this->assertTrue($pm->hasPermission('scope.view'));
            $this->assertTrue($pm->hasPermission('milestone.view'));
            $this->assertTrue($pm->hasPermission('report.view'));
        });
    }
}
