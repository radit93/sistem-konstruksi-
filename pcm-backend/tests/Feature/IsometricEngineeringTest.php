<?php

namespace Tests\Feature;

use App\Models\BillOfMaterial;
use App\Models\Drawing;
use App\Models\EngineeringBoq;
use App\Models\Project;
use App\Models\SystemParameter;
use App\Models\User;
use Illuminate\Support\Facades\DB;
use Tests\TestCase;

class IsometricEngineeringTest extends TestCase
{
    public function test_iso_saves_material_bom_and_boq_atomically_and_blocks_independent_map_creation(): void
    {
        DB::beginTransaction();
        try {
            $this->actingAs(User::factory()->create(['role' => 'superadmin']), 'sanctum');
            $project = Project::create(['name' => 'Integration ISO']);
            $drawing = Drawing::create(['project_id' => $project->id, 'drawing_no' => 'ISO-SOURCE-TEST', 'sheet' => '1 of 2']);
            $material = ['key' => 'pipe-1', 'component_type' => 'Pipe', 'material_spec' => 'A106', 'size' => '4"', 'material_group' => 'Carbon Steel', 'qty' => 8, 'unit' => 'meter'];
            $row = ['spool_no' => 'SP-01', 'joint_no' => 'J-01', 'joint_type' => 'BW', 'location' => 'Shop', 'dia_inch' => 4, 'mat_a_key' => 'pipe-1', 'mat_b_key' => 'pipe-1'];
            $url = "/api/drawings/{$drawing->id}/joint-sheet";
            $saved = $this->putJson($url, ['materials' => [$material], 'joints' => [$row]])->assertOk()->json();
            $this->assertEquals(8, BillOfMaterial::where('drawing_id', $drawing->id)->sole()->qty);
            $boq = EngineeringBoq::where('drawing_id', $drawing->id)->where('source', 'ISO')->sole();
            $this->assertEquals(4, $boq->dia_inch_total);
            $this->postJson('/api/welding-maps', $row)->assertUnprocessable();
            $boq->update(['status' => 'APPROVED']);
            $material['size'] = '6"';
            $this->putJson($url, ['materials' => [$material], 'joints' => $saved])->assertOk();
            $this->assertEquals(4, $boq->fresh()->dia_inch_total);
            $this->assertTrue((bool) $boq->fresh()->needs_review);
            $saved[0]['mat_a_key'] = 'from-another-iso';
            $this->putJson($url, ['materials' => [$material], 'joints' => $saved])->assertUnprocessable();
            $this->assertSame('pipe-1', $drawing->fresh()->material_items[0]['key']);
        } finally {
            DB::rollBack();
        }
    }

    public function test_iso_material_qty_and_flange_class_sync_directly_to_bom_and_detail(): void
    {
        DB::beginTransaction();
        try {
            $this->actingAs(User::factory()->create(['role' => 'superadmin']), 'sanctum');
            SystemParameter::query()->firstOrCreate(
                ['category' => 'flange_class', 'name' => 'Class 150'],
                ['code' => 'CL150-ISO', 'is_active' => true]
            );
            $project = Project::create(['name' => 'ISO BOM Class']);
            $drawing = Drawing::create(['project_id' => $project->id, 'drawing_no' => 'ISO-BOM-CLASS', 'sheet' => '1 of 1']);
            $url = "/api/drawings/{$drawing->id}/joint-sheet";

            $pipe = ['key' => 'p1', 'component_type' => 'Pipe', 'material_spec' => 'ASTM A106 Gr. B', 'size' => '4"', 'schedule' => 'Sch 40', 'class' => 'Class 150', 'material_group' => 'Carbon Steel', 'qty' => 6, 'unit' => 'meter'];
            $flange = ['key' => 'f1', 'component_type' => 'Flange', 'material_spec' => 'ASTM A105', 'size' => '4"', 'schedule' => 'Sch 40', 'class' => 'Class 150', 'material_group' => 'Carbon Steel', 'qty' => 2, 'unit' => 'pcs'];

            // Invalid class rejected even without joints.
            $bad = $flange;
            $bad['class'] = 'Class 9999';
            $this->putJson($url, ['materials' => [$bad], 'joints' => []])
                ->assertUnprocessable()
                ->assertJsonValidationErrors('materials.0.class');

            $this->putJson($url, ['materials' => [$pipe, $flange], 'joints' => []])->assertOk();
            $bomPipe = BillOfMaterial::where('drawing_id', $drawing->id)->where('iso_material_key', 'p1')->sole();
            $bomFlange = BillOfMaterial::where('drawing_id', $drawing->id)->where('iso_material_key', 'f1')->sole();
            $this->assertNull($bomPipe->class);
            $this->assertSame('Sch 40', $bomPipe->rating_sch);
            $this->assertEquals(6, (float) $bomPipe->qty);
            $this->assertSame('Class 150', $bomFlange->class);
            $this->assertEquals(2, (float) $bomFlange->qty);

            // Editing qty in ISO updates BOM directly.
            $flange['qty'] = 4.5;
            $this->putJson($url, ['materials' => [$pipe, $flange], 'joints' => []])->assertOk();
            $this->assertEquals(4.5, (float) $bomFlange->fresh()->qty);

            $this->getJson("/api/drawings/{$drawing->id}/detail")
                ->assertOk()
                ->assertJsonFragment(['component_type' => 'Flange', 'class' => 'Class 150', 'rating_sch' => 'Sch 40', 'material_spec' => 'ASTM A105']);
        } finally {
            DB::rollBack();
        }
    }

    public function test_iso_without_qty_and_unit_leaves_bom_to_be_filled_and_preserves_it_on_resave(): void
    {
        DB::beginTransaction();
        try {
            $this->actingAs(User::factory()->create(['role' => 'superadmin']), 'sanctum');
            $project = Project::create(['name' => 'ISO Qty In BOM']);
            $drawing = Drawing::create(['project_id' => $project->id, 'drawing_no' => 'ISO-QTY-BOM', 'sheet' => '1 of 1']);
            $url = "/api/drawings/{$drawing->id}/joint-sheet";

            $pipe = ['key' => 'p-noqty', 'component_type' => 'Pipe', 'material_spec' => 'ASTM A106 Gr. B', 'size' => '4"', 'schedule' => 'Sch 40', 'material_group' => 'Carbon Steel'];
            $this->putJson($url, ['materials' => [$pipe], 'joints' => []])->assertOk();

            $bom = BillOfMaterial::where('drawing_id', $drawing->id)->where('iso_material_key', 'p-noqty')->sole();
            $this->assertEquals(0, (float) $bom->qty);
            $this->assertSame('', $bom->unit);

            // Engineer fills Qty & Unit in BOM (alias 'Meter' dinormalisasi ke kode kanonik 'meter').
            $this->putJson("/api/bill-of-materials/{$bom->id}", [
                'qty' => 12.5,
                'unit' => 'Meter',
            ])->assertOk();
            $this->assertEquals(12.5, (float) $bom->fresh()->qty);
            $this->assertSame('meter', $bom->fresh()->unit);

            // Re-saving Isometric without qty/unit preserves BOM qty/unit.
            $pipe['schedule'] = 'Sch 80';
            $this->putJson($url, ['materials' => [$pipe], 'joints' => []])->assertOk();
            $fresh = $bom->fresh();
            $this->assertSame('Sch 80', $fresh->rating_sch);
            $this->assertEquals(12.5, (float) $fresh->qty);
            $this->assertSame('meter', $fresh->unit);
        } finally {
            DB::rollBack();
        }
    }

    public function test_deleting_joint_succeeds_with_bom_fallback_zero_qty_and_empty_material_group(): void
    {
        DB::beginTransaction();
        try {
            $this->actingAs(User::factory()->create(['role' => 'superadmin']), 'sanctum');
            $project = Project::create(['name' => 'BOM Fallback Delete']);
            $drawing = Drawing::create(['project_id' => $project->id, 'drawing_no' => 'ISO-BOM-FALLBACK', 'sheet' => 'Sheet 3 of 9']);
            $bom = BillOfMaterial::create([
                'project_id' => $project->id,
                'drawing_id' => $drawing->id,
                'component_type' => 'Flange SO RF',
                'material_spec' => 'ASTM A105',
                'size' => '3"',
                'qty' => 0,
                'unit' => 'pcs',
            ]);
            $url = "/api/drawings/{$drawing->id}/joint-sheet";

            $fallbackMaterial = [
                'key' => "bom-{$bom->id}",
                'bom_id' => $bom->id,
                'component_type' => 'Flange SO RF',
                'material_spec' => 'ASTM A105',
                'size' => '3"',
                'material_group' => '',
                'qty' => 0,
                'unit' => 'pcs',
            ];
            $joint1 = [
                'spool_no' => 'SP-01', 'joint_no' => 'J-01', 'joint_type' => 'THD',
                'location' => 'Field', 'mat_a_key' => $fallbackMaterial['key'], 'mat_b_key' => '',
            ];
            $joint2 = [
                'spool_no' => 'SP-01', 'joint_no' => 'J-02', 'joint_type' => 'BW',
                'location' => 'Field', 'mat_a_key' => $fallbackMaterial['key'], 'mat_b_key' => $fallbackMaterial['key'],
            ];

            $saved = $this->putJson($url, ['materials' => [$fallbackMaterial], 'joints' => [$joint1, $joint2]])
                ->assertOk()
                ->assertJsonCount(2)
                ->json();

            // Hapus J-02 sementara BOM fallback masih punya qty=0 dan material_group kosong.
            $remaining = $saved[0];
            $remaining['mat_a_key'] = $fallbackMaterial['key'];
            $remaining['mat_b_key'] = '';
            $this->putJson($url, ['materials' => [$fallbackMaterial], 'joints' => [$remaining]])
                ->assertOk()
                ->assertJsonCount(1)
                ->assertJsonPath('0.joint_no', 'J-01');
        } finally {
            DB::rollBack();
        }
    }

    public function test_tee_reducer_and_na_material_group_compute_per_joint_di_without_multiplying(): void
    {
        DB::beginTransaction();
        try {
            $this->actingAs(User::factory()->create(['role' => 'superadmin']), 'sanctum');
            SystemParameter::query()->firstOrCreate(
                ['category' => 'flange_class', 'name' => 'Class 150'],
                ['code' => 'CL150-TR', 'is_active' => true]
            );
            $project = Project::create(['name' => 'Tee Reducer Per Joint DI']);
            $drawing = Drawing::create(['project_id' => $project->id, 'drawing_no' => 'ISO-TR-05', 'sheet' => 'Sheet 5 of 9']);
            $url = "/api/drawings/{$drawing->id}/joint-sheet";

            $materials = [
                ['key' => 'p6', 'component_type' => 'Pipe', 'material_spec' => 'ASTM A106 Gr. B', 'size' => '6"', 'schedule' => 'Sch 40', 'material_group' => 'Carbon Steel', 'qty' => 6, 'unit' => 'meter'],
                ['key' => 'p3', 'component_type' => 'Pipe', 'material_spec' => 'ASTM A106 Gr. B', 'size' => '3"', 'schedule' => 'Sch 40', 'material_group' => 'Carbon Steel', 'qty' => 3, 'unit' => 'meter'],
                ['key' => 'tr', 'component_type' => 'Tee Reducer', 'material_spec' => 'ASTM A234 WPB', 'size' => '6" x 3"', 'schedule' => 'Sch 40', 'material_group' => 'Carbon Steel', 'qty' => 1, 'unit' => 'pcs'],
                ['key' => 'fl', 'component_type' => 'Flange SO RF', 'material_spec' => 'ASTM A105', 'size' => '6"', 'class' => 'Class 150', 'material_group' => 'N/A', 'qty' => 1, 'unit' => 'pcs'],
            ];

            // Item 2+ ukuran wajib memilih joint_size secara eksplisit; jika kosong ditolak 422.
            $this->putJson($url, ['materials' => $materials, 'joints' => [
                ['spool_no' => 'SP-01', 'joint_no' => 'J-02', 'joint_type' => 'BW', 'location' => 'Shop', 'mat_a_key' => 'p6', 'mat_b_key' => 'tr'],
            ]])->assertUnprocessable()->assertJsonValidationErrors('joints.0.joint_size');

            // Ukuran di luar NPS Material A/B juga ditolak 422.
            $this->putJson($url, ['materials' => $materials, 'joints' => [
                ['spool_no' => 'SP-01', 'joint_no' => 'J-02', 'joint_type' => 'BW', 'location' => 'Shop', 'mat_a_key' => 'p6', 'mat_b_key' => 'tr', 'joint_size' => '10"'],
            ]])->assertUnprocessable()->assertJsonValidationErrors('joints.0.joint_size');

            $joints = [
                ['spool_no' => 'SP-01', 'joint_no' => 'J-02', 'joint_type' => 'BW', 'location' => 'Shop', 'mat_a_key' => 'p6', 'mat_b_key' => 'tr', 'joint_size' => '6"'],
                ['spool_no' => 'SP-01', 'joint_no' => 'J-09', 'joint_type' => 'BW', 'location' => 'Shop', 'mat_a_key' => 'tr', 'mat_b_key' => 'p3', 'joint_size' => '3"'],
                ['spool_no' => 'SP-01', 'joint_no' => 'J-08', 'joint_type' => 'BW', 'location' => 'Shop', 'mat_a_key' => 'p6', 'mat_b_key' => 'fl'],
            ];

            $saved = $this->putJson($url, ['materials' => $materials, 'joints' => $joints])
                ->assertOk()
                ->assertJsonCount(3)
                ->json();

            $byNo = collect($saved)->keyBy('joint_no');
            $this->assertSame('6"', $byNo['J-02']['joint_size']);
            $this->assertSame('6"', $byNo['J-02']['size']);
            $this->assertEquals(6.0, (float) $byNo['J-02']['dia_inch']);
            $this->assertSame('3"', $byNo['J-09']['joint_size']);
            $this->assertEquals(3.0, (float) $byNo['J-09']['dia_inch']);
            $this->assertSame('6"', $byNo['J-08']['joint_size']);
            $this->assertEquals(6.0, (float) $byNo['J-08']['dia_inch']);
            $this->assertSame('Carbon Steel', $byNo['J-08']['mat_b_group']);
            $this->assertEquals(15.0, (float) $drawing->fresh()->total_dia_inch);
        } finally {
            DB::rollBack();
        }
    }

    public function test_material_unit_is_canonicalized_and_master_prevents_alias_duplicates(): void
    {
        DB::beginTransaction();
        try {
            $this->actingAs(User::factory()->create(['role' => 'superadmin']), 'sanctum');
            $project = Project::create(['name' => 'Unit Canonical Test']);
            $drawing = Drawing::create(['project_id' => $project->id, 'drawing_no' => 'ISO-UNIT-01', 'sheet' => '1 of 1']);

            $res = $this->postJson('/api/bill-of-materials', [
                'project_id' => $project->id,
                'drawing_id' => $drawing->id,
                'component_type' => 'Elbow 90 LR',
                'size' => '4"',
                'material_spec' => 'ASTM A234 WPB',
                'qty' => 3,
                'unit' => 'Pieces',
            ])->assertCreated()->json();

            $this->assertSame('pcs', $res['unit']);

            $this->putJson("/api/bill-of-materials/{$res['id']}", ['qty' => 4, 'unit' => 'buah'])
                ->assertOk()
                ->assertJsonPath('unit', 'pcs');

            $this->postJson('/api/system-parameters', [
                'category' => 'material_unit',
                'code' => 'pieces',
                'name' => 'Pieces Duplikat',
            ])->assertUnprocessable()->assertJsonValidationErrors('code');

            $this->postJson('/api/system-parameters', [
                'category' => 'material_unit',
                'name' => 'Buah',
            ])->assertUnprocessable()->assertJsonValidationErrors('code');
        } finally {
            DB::rollBack();
        }
    }
}
