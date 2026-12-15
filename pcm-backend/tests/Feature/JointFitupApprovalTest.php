<?php

namespace Tests\Feature;

use App\Models\Department;
use App\Models\Drawing;
use App\Models\Joint;
use App\Models\Project;
use App\Models\SystemParameter;
use App\Models\User;
use Illuminate\Support\Facades\DB;
use Tests\TestCase;

/**
 * D-9 (b): Fabrication mengajukan fit-up (Fit Up Date), QA/QC menyetujui atau menolak.
 * Welder & Welding Date baru terbuka setelah fit-up disetujui.
 */
class JointFitupApprovalTest extends TestCase
{
    public function test_qc_approves_submitted_fitup_and_welding_opens(): void
    {
        $this->rolledBack(function () {
            $joint = $this->makeJoint(['status' => 'ISSUED', 'fit_date' => '2026-12-10']);
            $this->actAs('fabrication');

            // Fabrication tidak bisa lagi menyatakan FITUP_OK sendiri, dan belum boleh mengisi welder.
            $this->getJson('/api/joints')->assertOk();
            $this->putJson("/api/joints/{$joint->id}", ['status' => 'FITUP_OK'])
                ->assertStatus(422)->assertJsonValidationErrors('status');
            $this->putJson("/api/joints/{$joint->id}", ['welder' => 'W-FU1'])
                ->assertStatus(422)->assertJsonValidationErrors('welder');
            $this->putJson("/api/joints/{$joint->id}", ['weld_date' => '2026-12-11'])
                ->assertStatus(422)->assertJsonValidationErrors('weld_date');

            $this->actAs('qaqc');
            $this->postJson("/api/joints/{$joint->id}/fitup-approval", $this->decision('APPROVED'))
                ->assertOk()
                ->assertJsonPath('status', 'FITUP_OK')
                ->assertJsonPath('fitup_qc_status', 'APPROVED')
                ->assertJsonPath('fitup_inspector', 'QC-FU1');

            $this->actAs('fabrication');
            // Welder ditentukan QA/QC (lembar QC isometrik); Fabrication hanya mengelas.
            $this->putJson("/api/joints/{$joint->id}", ['welder' => 'W-FU1'])
                ->assertStatus(422)->assertJsonValidationErrors('welder');
            $this->putJson("/api/joints/{$joint->id}", ['weld_date' => '2026-12-11', 'status' => 'WELDED'])
                ->assertOk()->assertJsonPath('status', 'WELDED');
        });
    }

    public function test_qc_rejection_keeps_status_and_requires_reason(): void
    {
        $this->rolledBack(function () {
            $joint = $this->makeJoint(['status' => 'ISSUED', 'fit_date' => '2026-12-10']);
            $this->actAs('qaqc');
            $url = "/api/joints/{$joint->id}/fitup-approval";

            $this->postJson($url, $this->decision('REJECTED'))
                ->assertStatus(422)->assertJsonValidationErrors('fitup_qc_note');
            $this->postJson($url, $this->decision('REJECTED', ['fitup_qc_note' => 'Root gap terlalu lebar']))
                ->assertOk()
                ->assertJsonPath('status', 'ISSUED')
                ->assertJsonPath('fitup_qc_status', 'REJECTED')
                ->assertJsonPath('fitup_qc_note', 'Root gap terlalu lebar');
        });
    }

    public function test_approval_needs_issued_joint_with_fit_date_and_registered_inspector(): void
    {
        $this->rolledBack(function () {
            $this->actAs('qaqc');

            $planned = $this->makeJoint(['status' => 'PLANNED', 'fit_date' => '2026-12-10']);
            $this->postJson("/api/joints/{$planned->id}/fitup-approval", $this->decision('APPROVED'))
                ->assertStatus(422)->assertJsonValidationErrors('decision');

            $notSubmitted = $this->makeJoint(['status' => 'ISSUED', 'seq' => 2]);
            $this->postJson("/api/joints/{$notSubmitted->id}/fitup-approval", $this->decision('APPROVED'))
                ->assertStatus(422)->assertJsonValidationErrors('decision');

            $submitted = $this->makeJoint(['status' => 'ISSUED', 'seq' => 3, 'fit_date' => '2026-12-10']);
            $this->postJson("/api/joints/{$submitted->id}/fitup-approval", $this->decision('APPROVED', ['fitup_inspector' => 'QC-ASAL']))
                ->assertStatus(422)->assertJsonValidationErrors('fitup_inspector');
            $this->postJson("/api/joints/{$submitted->id}/fitup-approval", $this->decision('APPROVED', ['fitup_inspection_date' => '2026-12-09']))
                ->assertStatus(422)->assertJsonValidationErrors('fitup_inspection_date');
        });
    }

    public function test_only_qc_can_decide_fitup(): void
    {
        $this->rolledBack(function () {
            $joint = $this->makeJoint(['status' => 'ISSUED', 'fit_date' => '2026-12-10']);

            foreach (['fabrication', 'engineer'] as $role) {
                $this->actAs($role);
                $this->postJson("/api/joints/{$joint->id}/fitup-approval", $this->decision('APPROVED'))->assertForbidden();
            }
            $this->assertSame('ISSUED', $joint->fresh()->status);
        });
    }

    /**
     * @param  array<string, mixed>  $extra
     * @return array<string, mixed>
     */
    private function decision(string $decision, array $extra = []): array
    {
        return $extra + [
            'decision' => $decision,
            'fitup_inspector' => 'QC-FU1',
            'fitup_inspection_date' => '2026-12-10',
        ];
    }

    /**
     * @param  array<string, mixed>  $attributes
     */
    private function makeJoint(array $attributes = []): Joint
    {
        if (! SystemParameter::query()->where('category', 'qc_inspector')->where('name', 'QC-FU1')->exists()) {
            SystemParameter::create(['category' => 'qc_inspector', 'code' => 'QC-FU1', 'name' => 'QC-FU1', 'is_active' => true]);
            SystemParameter::create(['category' => 'welder', 'code' => 'W-FU1', 'name' => 'W-FU1', 'is_active' => true]);
        }
        $drawing = Drawing::query()->where('drawing_no', 'FU-DWG-1')->first() ?? Drawing::create([
            'project_id' => Project::create(['name' => 'Fit-up Project', 'job_no' => 'FU'.random_int(1000, 9999)])->id,
            'drawing_no' => 'FU-DWG-1',
            'department_id' => Department::query()->where('code', 'ENG')->value('id'),
        ]);

        return Joint::create($attributes + [
            'project_id' => $drawing->project_id,
            'drawing_no' => $drawing->drawing_no,
            'spool_no' => 'SP-01',
            'seq' => 1,
            'joint_type' => 'BW',
            'department_id' => Department::query()->where('code', 'CONS')->value('id'),
        ]);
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
