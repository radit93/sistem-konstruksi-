<?php

namespace Tests\Feature;

use App\Models\BillOfMaterial;
use App\Models\Drawing;
use App\Models\EngineeringBoq;
use App\Models\Project;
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
}
