<?php

namespace Tests\Feature;

use App\Models\Drawing;
use App\Models\EngineeringBoq;
use App\Models\Project;
use App\Models\User;
use Illuminate\Support\Facades\DB;
use Tests\TestCase;

class ReferenceDrawingTest extends TestCase
{
    public function test_can_create_ga_and_pid_drawings_and_link_them_to_isometric(): void
    {
        DB::beginTransaction();
        try {
            $this->actingAs(User::factory()->create(['role' => 'superadmin']), 'sanctum');
            $project = Project::create(['name' => 'Ref Drawing Project', 'job_no' => 'REF01']);
            $otherProject = Project::create(['name' => 'Other Project', 'job_no' => 'REF02']);

            $ga = $this->postJson('/api/drawings', [
                'project_id' => $project->id,
                'drawing_type' => 'GA',
                'drawing_no' => 'GA-001',
                'title' => 'Unit 100 General Arrangement',
                'area' => 'Unit 100',
                'sheet' => 'Sheet 1 of 1',
                'rev' => '0',
                'status' => 'active',
            ])->assertCreated()->json();

            $pid = $this->postJson('/api/drawings', [
                'project_id' => $project->id,
                'drawing_type' => 'PID',
                'drawing_no' => 'PID-001',
                'title' => 'Process Flow & Piping Diagram',
                'area' => 'Unit 100',
                'sheet' => 'Sheet 1 of 1',
                'rev' => 'A',
                'status' => 'active',
            ])->assertCreated()->json();

            $otherPid = Drawing::create([
                'project_id' => $otherProject->id,
                'drawing_type' => 'PID',
                'drawing_no' => 'PID-OTHER',
            ]);

            // Cross-project or wrong-type reference rejected
            $this->postJson('/api/drawings', [
                'project_id' => $project->id,
                'drawing_type' => 'ISOMETRIC',
                'drawing_no' => 'ISO-BAD-1',
                'pid_drawing_id' => $otherPid->id,
            ])->assertUnprocessable()->assertJsonValidationErrors('pid_drawing_id');

            $this->postJson('/api/drawings', [
                'project_id' => $project->id,
                'drawing_type' => 'ISOMETRIC',
                'drawing_no' => 'ISO-BAD-2',
                'pid_drawing_id' => $ga['id'],
            ])->assertUnprocessable()->assertJsonValidationErrors('pid_drawing_id');

            // Valid Isometric linking both P&ID and GA
            $iso = $this->postJson('/api/drawings', [
                'project_id' => $project->id,
                'drawing_type' => 'ISOMETRIC',
                'drawing_no' => 'ISO-001',
                'title' => 'Isometric Line 100',
                'pid_drawing_id' => $pid['id'],
                'ga_drawing_id' => $ga['id'],
            ])->assertCreated()->json();

            $this->assertSame($pid['id'], $iso['pid_drawing_id']);
            $this->assertSame($ga['id'], $iso['ga_drawing_id']);

            // Filter by drawing_type
            $this->getJson("/api/drawings?project_id={$project->id}&drawing_type=GA")
                ->assertOk()->assertJsonCount(1)->assertJsonPath('0.drawing_no', 'GA-001');
            $this->getJson("/api/drawings?project_id={$project->id}&drawing_type=PID")
                ->assertOk()->assertJsonCount(1)->assertJsonPath('0.drawing_no', 'PID-001');
            $this->getJson("/api/drawings?project_id={$project->id}&drawing_type=ISOMETRIC")
                ->assertOk()->assertJsonCount(1)->assertJsonPath('0.drawing_no', 'ISO-001');

            // Detail returns pid_drawing and ga_drawing
            $this->getJson("/api/drawings/{$iso['id']}/detail")
                ->assertOk()
                ->assertJsonPath('drawing.pid_drawing.drawing_no', 'PID-001')
                ->assertJsonPath('drawing.ga_drawing.drawing_no', 'GA-001');

            // Project ISO Report excludes GA and P&ID
            $report = $this->getJson("/api/projects/{$project->id}/iso-report")->assertOk()->json();
            $this->assertCount(1, $report['drawings'] ?? []);
            $this->assertSame('ISO-001', $report['drawings'][0]['drawing_no']);
            $this->assertSame(0, EngineeringBoq::whereIn('drawing_id', [$ga['id'], $pid['id']])->count());
        } finally {
            DB::rollBack();
        }
    }
}
