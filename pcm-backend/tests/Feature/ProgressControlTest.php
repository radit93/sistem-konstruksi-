<?php

namespace Tests\Feature;

use App\Models\BillOfMaterial;
use App\Models\Department;
use App\Models\Drawing;
use App\Models\EngineeringBoq;
use App\Models\Inspection;
use App\Models\Joint;
use App\Models\MaterialInspection;
use App\Models\MaterialReceiving;
use App\Models\Project;
use App\Models\ProjectMilestone;
use App\Models\Role;
use App\Models\User;
use Illuminate\Support\Facades\DB;
use Tests\TestCase;

class ProgressControlTest extends TestCase
{
    public function test_role_and_department_are_renamed_to_progress_control_with_readonly_permissions(): void
    {
        $role = Role::query()->where('code', 'project_manager')->firstOrFail();
        $dept = Department::query()->where('code', 'PMO')->firstOrFail();
        $user = User::query()->where('email', 'manager@pcm.local')->firstOrFail();

        $this->assertSame('Progress Control', $role->name);
        $this->assertSame('Progress Control', $dept->name);
        $this->assertTrue($user->hasPermission('dashboard.view'));
        $this->assertTrue($user->hasPermission('scope.view'));
        $this->assertTrue($user->hasPermission('drawing.view'));
        $this->assertTrue($user->hasPermission('joint.view'));
        $this->assertTrue($user->hasPermission('inspection.view'));
        $this->assertTrue($user->hasPermission('testpackage.view'));
        $this->assertTrue($user->hasPermission('hse.view'));
        $this->assertFalse($user->hasPermission('scope.write'));
        $this->assertFalse($user->hasPermission('progress.write'));
        $this->assertFalse($user->hasPermission('milestone.write'));
        $this->assertFalse($user->hasPermission('hse.approve'));
    }

    public function test_overview_returns_cross_department_chart_aggregations_for_progress_control(): void
    {
        DB::beginTransaction();
        try {
            $pm = User::query()->where('email', 'manager@pcm.local')->firstOrFail();
            $this->actingAs($pm, 'sanctum');

            $project = Project::create(['name' => 'Chart Control Proj', 'job_no' => 'PC-'.random_int(1000, 9999)]);
            $drawing = Drawing::create([
                'project_id' => $project->id,
                'drawing_no' => 'ISO-PC-01',
                'drawing_type' => 'ISOMETRIC',
                'area' => 'Area Process',
                'total_joints' => 2,
                'scan_path' => 'drawings/pc.pdf',
            ]);
            BillOfMaterial::create([
                'project_id' => $project->id,
                'drawing_id' => $drawing->id,
                'component_type' => 'Pipe',
                'material_spec' => 'A106B',
                'size' => '4"',
                'qty' => 10,
                'unit' => 'meter',
            ]);
            EngineeringBoq::create([
                'project_id' => $project->id,
                'drawing_id' => $drawing->id,
                'item_code' => 'ISO-PC-1',
                'work_scope' => 'Shop (Carbon Steel)',
                'dia_inch_total' => 8,
                'status' => 'APPROVED',
                'source' => 'ISO',
            ]);
            $recv = MaterialReceiving::create([
                'project_id' => $project->id,
                'arrival_date' => '2026-12-19',
                'shipment_no' => 'SHP-PC-'.uniqid(),
                'po_no' => 'PO-PC-1',
                'vendor' => 'Vendor PC',
                'item_name' => 'Pipe 4"',
                'description' => 'Pipe 4"',
                'category' => 'PIPE',
                'specification' => 'A106-B',
                'size' => '4"',
                'heat_no' => 'HT-PC-1',
                'mtc_no' => 'MTC-PC-1',
                'qty' => 5,
                'unit' => 'pcs',
                'storage_type' => 'OPEN_YARD',
                'storage_site' => 'WORKSHOP',
                'storage_location' => 'Yard A',
                'status' => 'RECEIVED',
            ]);
            MaterialInspection::create([
                'project_id' => $project->id,
                'material_receiving_id' => $recv->id,
                'report_no' => 'MI-PC-1',
                'inspection_date' => '2026-12-20',
                'inspector_name' => 'QC',
                'item_name' => 'Pipe 4"',
                'heat_no' => 'HT-PC-1',
                'result' => 'ACCEPTED',
                'accepted_qty' => 5,
            ]);
            $j1 = Joint::create([
                'project_id' => $project->id,
                'drawing_id' => $drawing->id,
                'drawing_no' => $drawing->drawing_no,
                'spool_no' => 'SP-01',
                'seq' => 1,
                'shop_field' => 'Shop',
                'joint_type' => 'BW',
                'size_in' => 4,
                'status' => 'VISUAL_OK',
                'fit_date' => '2026-12-21',
                'weld_date' => '2026-12-22',
            ]);
            Joint::create([
                'project_id' => $project->id,
                'drawing_id' => $drawing->id,
                'drawing_no' => $drawing->drawing_no,
                'spool_no' => 'SP-01',
                'seq' => 2,
                'shop_field' => 'Field',
                'joint_type' => 'BW',
                'size_in' => 4,
                'status' => 'FITUP_OK',
                'fit_date' => '2026-12-21',
            ]);
            Inspection::create([
                'joint_id' => $j1->id,
                'kind' => 'VISUAL',
                'result' => 'PASS',
                'insp_date' => '2026-12-23',
            ]);
            ProjectMilestone::create([
                'project_id' => $project->id,
                'code' => 'MS-PC-1',
                'name' => 'Fabrication Shop',
                'project_role' => 'Welder',
                'status' => 'IN_PROGRESS',
            ]);

            $json = $this->getJson("/api/overview?project_id={$project->id}")
                ->assertOk()
                ->json();

            $this->assertSame(1, $json['charts']['engineering']['total_drawings']);
            $this->assertSame(1, $json['charts']['engineering']['drawings_with_scan']);
            $this->assertSame(1, $json['charts']['engineering']['eng_boq_approved']);
            $this->assertSame(1, $json['charts']['material']['inspection_accepted']);
            $this->assertSame(1, $json['charts']['fabrication']['shop_welded']);
            $this->assertSame(1, $json['charts']['fabrication']['field_fitup']);
            $this->assertSame(1, $json['charts']['qaqc']['visual_pass']);
            $this->assertNotEmpty($json['charts']['timeline']);
            $this->assertSame('Area Process', $json['charts']['by_area'][0]['area']);
            $this->assertSame('Welder', $json['charts']['by_role_milestones'][0]['role']);
            $this->assertNotEmpty($json['charts']['by_line']);
            $this->assertSame(0, $json['charts']['alerts']['waiting_fitup']);
            $this->assertSame(1, $json['charts']['alerts']['waiting_post_weld_qc']);
            $this->assertSame(0, $json['charts']['alerts']['repair_joints']);
        } finally {
            DB::rollBack();
        }
    }
}
