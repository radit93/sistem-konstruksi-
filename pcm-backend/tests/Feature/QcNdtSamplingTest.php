<?php

namespace Tests\Feature;

use App\Models\Department;
use App\Models\Joint;
use App\Models\Project;
use App\Models\User;
use Illuminate\Support\Facades\DB;
use Tests\TestCase;

/**
 * D-8 (b): persen NDT per line, sampel per welder (lot), progressive sampling
 * ASME B31.3 341.3.4, dan gate test package untuk joint yang bukan sampel.
 */
class QcNdtSamplingTest extends TestCase
{
    public function test_line_without_extent_still_requires_ndt_on_every_welded_joint(): void
    {
        $this->rolledBack(function () {
            $project = $this->makeProject();
            $joint = $this->makeJoint($project, 'L-100', 'W-1', 1);

            $this->actAs('qaqc');
            $row = collect($this->getJson('/api/joints')->assertOk()->json())->firstWhere('id', $joint->id);
            $this->assertSame([100, true], [$row['ndt_percent'], $row['ndt_required']]);

            $this->actAs('testpackage');
            $pkg = $this->makePackage($project, [$joint->id]);
            $this->putJson("/api/test-packages/{$pkg}", ['status' => 'READY_FOR_TEST'])
                ->assertStatus(422)->assertJsonValidationErrors('status');
        });
    }

    public function test_unsampled_joint_passes_once_lot_sample_clears_ndt(): void
    {
        $this->rolledBack(function () {
            $project = $this->makeProject();
            $joints = collect(range(1, 4))->map(fn (int $seq) => $this->makeJoint($project, 'L-200', 'W-1', $seq));

            $this->actAs('qaqc');
            $this->putJson('/api/qc/ndt-extents', ['project_id' => $project->id, 'line_no' => 'L-200', 'percent' => 5])->assertOk();
            $this->postJson('/api/qc/ndt-samples', ['project_id' => $project->id, 'line_no' => 'L-200'])
                ->assertOk()->assertJsonPath('selected', 1)
                ->assertJsonPath('plan.0.lots.0.target', 1)
                ->assertJsonPath('plan.0.lots.0.accepted', false);

            $sample = Joint::query()->whereIn('id', $joints->pluck('id'))->where('ndt_selected', true)->sole();
            $other = $joints->first(fn (Joint $joint) => $joint->id !== $sample->id);
            $this->assertSame('RANDOM', $sample->ndt_reason);

            // Lot belum diterima selama sampelnya belum lolos NDT.
            $this->actAs('testpackage');
            $pkg = $this->makePackage($project, [$other->id]);
            $this->putJson("/api/test-packages/{$pkg}", ['status' => 'READY_FOR_TEST'])->assertStatus(422);

            $this->actAs('qaqc');
            $this->postJson('/api/inspections', ['joint_id' => $sample->id, 'kind' => 'RT', 'result' => 'PASS'])->assertCreated();
            $this->assertSame('NDT_OK', $sample->fresh()->status);

            $this->actAs('testpackage');
            $this->putJson("/api/test-packages/{$pkg}", ['status' => 'READY_FOR_TEST'])
                ->assertOk()->assertJsonPath('status', 'READY_FOR_TEST');
        });
    }

    public function test_ndt_fail_escalates_penalty_samples_up_to_full_lot(): void
    {
        $this->rolledBack(function () {
            $project = $this->makeProject();
            $joints = collect(range(1, 8))->map(fn (int $seq) => $this->makeJoint($project, 'L-300', 'W-2', $seq));
            // Welder lain pada line yang sama tidak boleh ikut terkena penalti.
            $otherWelder = $this->makeJoint($project, 'L-300', 'W-9', 20);

            $this->actAs('qaqc');
            $this->putJson('/api/qc/ndt-extents', ['project_id' => $project->id, 'line_no' => 'L-300', 'percent' => 10])->assertOk();
            $rt = fn (Joint $joint, string $result) => $this->postJson('/api/inspections', [
                'joint_id' => $joint->id, 'kind' => 'RT', 'result' => $result,
            ])->assertCreated();
            $reasons = fn () => Joint::query()->whereIn('id', $joints->pluck('id'))->where('ndt_selected', true)
                ->pluck('ndt_reason')->countBy()->all();

            // Joint yang diperiksa tanpa dipilih otomatis menjadi sampel acak.
            $first = $joints[0];
            $rt($first, 'FAIL');
            $this->assertSame(['RANDOM' => 1, 'PENALTY_1' => 2], $reasons());
            $this->assertFalse((bool) $otherWelder->fresh()->ndt_selected);

            $penalty1 = Joint::query()->where('ndt_reason', 'PENALTY_1')->whereIn('id', $joints->pluck('id'))->first();
            $rt($penalty1, 'FAIL');
            $this->assertSame(['RANDOM' => 1, 'PENALTY_1' => 2, 'PENALTY_2' => 2], $reasons());

            $penalty2 = Joint::query()->where('ndt_reason', 'PENALTY_2')->whereIn('id', $joints->pluck('id'))->first();
            $rt($penalty2, 'FAIL');
            $this->assertSame(8, array_sum($reasons()));
            $this->assertSame(3, $reasons()['FULL_LOT']);

            // Pemeriksaan ulang setelah repair tidak memicu penalti baru.
            $this->actAs('fabrication');
            $this->putJson("/api/joints/{$first->id}", ['status' => 'WELDED'])->assertOk();
            $this->actAs('qaqc');
            $this->postJson('/api/inspections', ['joint_id' => $first->id, 'kind' => 'VISUAL', 'result' => 'PASS'])->assertCreated();
            $before = $reasons();
            $rt($first, 'FAIL');
            $this->assertSame($before, $reasons());
            $this->assertFalse((bool) $otherWelder->fresh()->ndt_selected);
        });
    }

    public function test_sample_selection_rules_and_access(): void
    {
        $this->rolledBack(function () {
            $project = $this->makeProject();
            $joints = collect(range(1, 3))->map(fn (int $seq) => $this->makeJoint($project, 'L-400', 'W-3', $seq));
            $fullLine = $this->makeJoint($project, 'L-401', 'W-3', 10);

            $this->actAs('fabrication');
            $this->getJson("/api/qc/ndt-plan?project_id={$project->id}")->assertForbidden();
            $this->putJson('/api/qc/ndt-extents', ['project_id' => $project->id, 'line_no' => 'L-400', 'percent' => 5])->assertForbidden();
            // ndt_selected milik server: tidak bisa diisi lewat form joint.
            $this->putJson("/api/joints/{$joints[0]->id}", ['ndt_selected' => true, 'ndt_reason' => 'FULL_LOT'])->assertOk();
            $this->assertFalse((bool) $joints[0]->fresh()->ndt_selected);

            $this->actAs('qaqc');
            $this->putJson('/api/qc/ndt-extents', ['project_id' => $project->id, 'line_no' => 'L-400', 'percent' => 150])
                ->assertStatus(422)->assertJsonValidationErrors('percent');
            $this->putJson('/api/qc/ndt-extents', ['project_id' => $project->id, 'line_no' => 'TIDAK-ADA', 'percent' => 5])
                ->assertStatus(422)->assertJsonValidationErrors('line_no');
            $this->putJson('/api/qc/ndt-extents', ['project_id' => $project->id, 'line_no' => 'L-400', 'percent' => 5])->assertOk();

            // Line 100% tidak memakai sampel.
            $this->putJson("/api/qc/ndt-selection/{$fullLine->id}", ['selected' => true])
                ->assertStatus(422)->assertJsonValidationErrors('joint_id');
            $this->postJson('/api/qc/ndt-samples', ['project_id' => $project->id, 'line_no' => 'L-401'])
                ->assertStatus(422)->assertJsonValidationErrors('line_no');

            $this->putJson("/api/qc/ndt-selection/{$joints[0]->id}", ['selected' => true])
                ->assertOk()->assertJsonPath('ndt_reason', 'RANDOM')->assertJsonPath('ndt_required', true);

            // Satu-satunya sampel tidak bisa dibatalkan sebelum ada pengganti.
            $this->putJson("/api/qc/ndt-selection/{$joints[0]->id}", ['selected' => false])
                ->assertStatus(422)->assertJsonValidationErrors('joint_id');
            $this->putJson("/api/qc/ndt-selection/{$joints[1]->id}", ['selected' => true])->assertOk();
            $this->putJson("/api/qc/ndt-selection/{$joints[0]->id}", ['selected' => false])
                ->assertOk()->assertJsonPath('ndt_required', false);

            $plan = collect($this->getJson("/api/qc/ndt-plan?project_id={$project->id}")->assertOk()->json());
            $line = $plan->firstWhere('line_no', 'L-400');
            $this->assertSame([5, false, 3], [$line['percent'], $line['is_default'], $line['welded']]);
            $this->assertSame(['welder' => 'W-3', 'target' => 1, 'sampled' => 1, 'shortfall' => 0, 'accepted' => false], array_intersect_key(
                $line['lots'][0], array_flip(['welder', 'target', 'sampled', 'shortfall', 'accepted'])
            ));
            $this->assertTrue($plan->firstWhere('line_no', 'L-401')['is_default']);
        });
    }

    public function test_qaqc_reads_test_packages_but_cannot_change_them(): void
    {
        $this->rolledBack(function () {
            $project = $this->makeProject();
            $joint = $this->makeJoint($project, 'L-500', 'W-5', 1);

            $this->actAs('testpackage');
            $pkg = $this->makePackage($project, [$joint->id]);

            // D-11 (a): QA/QC memantau paket uji, hanya baca. Izin menu harus ada
            // di akun (bukan hanya jalur baca API lewat inspection.view).
            $qaqc = $this->actAs('qaqc');
            $this->assertContains('testpackage.view', $qaqc->permissionCodes());
            $this->assertNotContains('testpackage.write', $qaqc->permissionCodes());
            $this->assertContains($pkg, collect($this->getJson('/api/test-packages')->assertOk()->json())->pluck('id')->all());
            $this->getJson("/api/test-packages/{$pkg}")->assertOk();
            $this->postJson('/api/test-packages', ['project_id' => $project->id, 'system_name' => 'QC'])->assertForbidden();
            $this->putJson("/api/test-packages/{$pkg}", ['status' => 'READY_FOR_TEST'])->assertForbidden();
        });
    }

    private function makeProject(): Project
    {
        return Project::create(['name' => 'NDT Sampling Project', 'job_no' => 'NDT'.random_int(1000, 9999)]);
    }

    private function makeJoint(Project $project, string $lineNo, string $welder, int $seq): Joint
    {
        return Joint::create([
            'project_id' => $project->id,
            'drawing_no' => 'ISO-'.$lineNo,
            'line_no' => $lineNo,
            'spool_no' => 'SP-'.$lineNo,
            'seq' => $seq,
            'joint_type' => 'BW',
            'welder' => $welder,
            'status' => 'VISUAL_OK',
            'department_id' => Department::query()->where('code', 'CONS')->value('id'),
        ]);
    }

    /**
     * @param  array<int>  $jointIds
     */
    private function makePackage(Project $project, array $jointIds): int
    {
        return (int) $this->postJson('/api/test-packages', [
            'project_id' => $project->id,
            'system_name' => 'NDT Sampling',
            'test_kind' => 'Hydrostatic Test',
            'test_pressure_bar' => 15,
            'holding_time_min' => 60,
            'punch_list_open' => 0,
            'blinds_installed' => true,
            'joint_ids' => $jointIds,
        ])->assertCreated()->json('id');
    }

    private function actAs(string $role): User
    {
        $user = User::query()->where('email', "{$role}@pcm.local")->firstOrFail();
        $this->app['auth']->forgetGuards();
        $this->actingAs($user, 'sanctum');

        return $user;
    }

    private function rolledBack(\Closure $scenario): void
    {
        DB::beginTransaction();

        try {
            $scenario();
        } finally {
            DB::rollBack();
        }
    }
}
