<?php

namespace Tests\Feature;

use App\Models\Department;
use App\Models\HseHazard;
use App\Models\HseManhour;
use App\Models\HsePermit;
use App\Models\Project;
use App\Models\User;
use App\Services\HseService;
use Illuminate\Support\Facades\DB;
use Tests\TestCase;

/**
 * Track H (STAGE.md): aturan hazard, permit oleh pelaksana (D-4), master
 * pilihan HSE, kedaluwarsa permit, dan safe man-hours sejak LTI.
 */
class HseTrackTest extends TestCase
{
    public function test_hazard_closes_only_through_verification_after_resolved(): void
    {
        $this->rolledBack(function () {
            $project = $this->makeProject();
            $pic = User::query()->where('email', 'fabrication@pcm.local')->firstOrFail();
            $hazard = $this->makeHazard($project, ['pic_user_id' => $pic->id, 'corrective_action' => 'Pasang toe board']);

            $this->actAs('hse');
            $this->putJson("/api/hse-hazards/{$hazard->id}", ['status' => 'CLOSED'])
                ->assertStatus(422)->assertJsonValidationErrors('status');
            $this->assertSame('OPEN', $hazard->fresh()->status);

            $this->actAs('fabrication');
            $this->putJson("/api/hse-hazards/{$hazard->id}", ['status' => 'RESOLVED'])->assertOk();

            $this->actAs('hse');
            $this->putJson("/api/hse-hazards/{$hazard->id}", ['status' => 'CLOSED'])
                ->assertOk()->assertJsonPath('status', 'CLOSED');
            $this->assertNotNull($hazard->fresh()->verified_by);

            // Temuan tertutup adalah catatan audit, tidak bisa dihapus.
            $this->deleteJson("/api/hse-hazards/{$hazard->id}")
                ->assertStatus(422)->assertJsonValidationErrors('status');
            $this->assertNotNull($hazard->fresh());
        });
    }

    public function test_pic_without_respond_permission_cannot_update_hazard(): void
    {
        $this->rolledBack(function () {
            $project = $this->makeProject();
            $pic = User::query()->where('email', 'fabrication@pcm.local')->firstOrFail();
            $hazard = $this->makeHazard($project, ['pic_user_id' => $pic->id]);
            $permissionId = DB::table('permissions')->where('code', 'hse.hazard.respond')->value('id');
            DB::table('permission_role')
                ->where('role_id', DB::table('roles')->where('code', 'fabrication')->value('id'))
                ->where('permission_id', $permissionId)
                ->delete();

            $this->actAs('fabrication');
            $this->putJson("/api/hse-hazards/{$hazard->id}", ['status' => 'IN_PROGRESS'])->assertForbidden();
        });
    }

    public function test_hse_codes_must_come_from_master(): void
    {
        $this->rolledBack(function () {
            $project = $this->makeProject();
            $this->actAs('hse');

            $this->postJson('/api/hse-hazards', [
                'project_id' => $project->id, 'location' => 'Area A', 'description' => 'Kabel terkelupas',
                'category' => 'APA_SAJA', 'severity' => 'SUPER',
            ])->assertStatus(422)->assertJsonValidationErrors(['category', 'severity']);

            $this->postJson('/api/hse-permits', $this->permitPayload($project, ['permit_type' => 'BEBAS']))
                ->assertStatus(422)->assertJsonValidationErrors('permit_type');

            $this->getJson('/api/hse-options')->assertOk()
                ->assertJsonPath('hazard_severities.0.0', 'LOW')
                ->assertJsonStructure(['permit_types', 'hazard_categories', 'log_kinds', 'shifts']);
        });
    }

    public function test_executor_requests_permit_and_hse_approves(): void
    {
        $this->rolledBack(function () {
            $project = $this->makeProject();

            $requester = $this->actAs('fabrication');
            $permitId = $this->postJson('/api/hse-permits', $this->permitPayload($project, ['applicant_name' => '']))
                ->assertCreated()
                ->assertJsonPath('status', 'PENDING')
                ->assertJsonPath('applicant_name', $requester->name)
                ->json('id');
            $permit = HsePermit::query()->findOrFail($permitId);
            $this->assertSame(Department::query()->where('code', 'HSE')->value('id'), $permit->department_id);

            // Pemohon tidak bisa menyetujui permitnya sendiri.
            $this->postJson("/api/hse-permits/{$permitId}/approve")->assertForbidden();

            // Pelaksana lain hanya melihat, tidak bisa mengubah permit orang lain.
            $this->actAs('qaqc');
            $this->getJson("/api/hse-permits?project_id={$project->id}")->assertOk()->assertJsonFragment(['id' => $permitId]);
            $this->putJson("/api/hse-permits/{$permitId}", ['work_scope' => 'Diubah'])->assertForbidden();

            $this->actAs('hse');
            $this->postJson("/api/hse-permits/{$permitId}/reject", ['rejection_reason' => 'JSA belum ada'])->assertOk();

            // Permit ditolak yang diperbaiki pemohon kembali menunggu persetujuan.
            $this->actAs('fabrication');
            $this->putJson("/api/hse-permits/{$permitId}", ['jsa_ref' => 'JSA-07'])
                ->assertOk()->assertJsonPath('status', 'PENDING');

            $this->actAs('hse');
            $this->postJson("/api/hse-permits/{$permitId}/approve")->assertOk();

            // Setelah disetujui, pemohon hanya boleh menutup.
            $this->actAs('fabrication');
            $this->putJson("/api/hse-permits/{$permitId}", ['work_scope' => 'Lingkup baru'])
                ->assertStatus(422)->assertJsonValidationErrors('status');
            $this->putJson("/api/hse-permits/{$permitId}", ['status' => 'CLOSED'])
                ->assertOk()->assertJsonPath('status', 'CLOSED');
        });
    }

    public function test_approved_permit_past_valid_to_becomes_expired(): void
    {
        $this->rolledBack(function () {
            $project = $this->makeProject();
            $permit = HsePermit::create([
                'project_id' => $project->id, 'permit_no' => 'PTW-EXP-'.random_int(1000, 9999),
                'permit_type' => 'HOT_WORK', 'work_location' => 'Area A', 'work_scope' => 'Las',
                'applicant_name' => 'Budi', 'status' => 'APPROVED',
                'valid_from' => now()->subDays(2), 'valid_to' => now()->subHour(),
                'department_id' => Department::query()->where('code', 'HSE')->value('id'),
            ]);

            $this->actAs('hse');
            $this->getJson("/api/hse-summary?project_id={$project->id}")
                ->assertOk()->assertJsonPath('permits.expired', 1)->assertJsonPath('permits.active', 0);
            $this->assertSame('EXPIRED', $permit->fresh()->status);

            $this->putJson("/api/hse-permits/{$permit->id}", ['status' => 'CLOSED'])
                ->assertOk()->assertJsonPath('status', 'CLOSED');
        });
    }

    public function test_safe_manhours_restart_after_lti(): void
    {
        $this->rolledBack(function () {
            $project = $this->makeProject();
            $hse = Department::query()->where('code', 'HSE')->value('id');
            foreach (['2026-11-01' => 100, '2026-11-20' => 40] as $date => $hours) {
                HseManhour::create([
                    'project_id' => $project->id, 'work_date' => $date, 'worker_count' => 1,
                    'work_hours' => $hours, 'manhours' => $hours, 'department_id' => $hse,
                ]);
            }

            $this->actAs('hse');
            $this->postJson('/api/hse', [
                'project_id' => $project->id, 'log_date' => '2026-11-10', 'kind' => 'incident',
                'description' => 'Tangan terjepit, istirahat 2 hari', 'is_lti' => true,
            ])->assertCreated()->assertJsonPath('is_lti', true);

            // LTI hanya berlaku untuk jenis insiden.
            $this->postJson('/api/hse', [
                'project_id' => $project->id, 'log_date' => '2026-11-15', 'kind' => 'inspection',
                'description' => 'Inspeksi scaffolding', 'is_lti' => true,
            ])->assertCreated()->assertJsonPath('is_lti', false);

            $this->getJson("/api/hse-summary?project_id={$project->id}")
                ->assertOk()
                ->assertJsonPath('manhours.total', 140)
                ->assertJsonPath('lti.last_lti_date', '2026-11-10')
                ->assertJsonPath('lti.since_last_lti', 40)
                ->assertJsonPath('lti.lti_total', 1);
        });
    }

    public function test_document_number_continues_after_gap(): void
    {
        $this->rolledBack(function () {
            $project = $this->makeProject();
            $prefix = "HZD-{$project->job_no}-";
            $this->makeHazard($project, ['hazard_no' => $prefix.'003']);

            $this->assertSame($prefix.'004', app(HseService::class)->nextNumber(HseHazard::class, 'hazard_no', $prefix));
        });
    }

    public function test_pic_options_follow_project_members_and_include_email(): void
    {
        $this->rolledBack(function () {
            $project = $this->makeProject();
            $member = User::query()->where('email', 'fabrication@pcm.local')->firstOrFail();
            DB::table('project_members')->insert([
                'project_id' => $project->id, 'user_id' => $member->id, 'project_role' => 'Supervisor', 'created_at' => now(), 'updated_at' => now(),
            ]);

            $this->actAs('hse');
            $rows = $this->getJson("/api/hse-pic-options?project_id={$project->id}")->assertOk()->json();

            $this->assertSame([$member->id], array_column($rows, 'id'));
            $this->assertSame('fabrication@pcm.local', $rows[0]['email']);
        });
    }

    public function test_hazard_due_date_cannot_precede_found_date(): void
    {
        $this->rolledBack(function () {
            $project = $this->makeProject();
            $payload = [
                'project_id' => $project->id,
                'found_date' => '2026-12-10',
                'location' => 'MPP Area',
                'category' => 'UNSAFE_CONDITION',
                'severity' => 'MEDIUM',
                'description' => 'Kabel las di jalur forklift',
            ];

            // Pelapor non-HSE boleh tanpa PIC, tapi due date tidak boleh mundur.
            $this->actAs('fabrication');
            $this->postJson('/api/hse-hazards', $payload + ['due_date' => '2026-12-01'])
                ->assertStatus(422)->assertJsonValidationErrors('due_date');
            $hazardId = $this->postJson('/api/hse-hazards', $payload + ['due_date' => '2026-12-10'])
                ->assertCreated()->json('id');

            $this->actAs('hse');
            $this->putJson("/api/hse-hazards/{$hazardId}", ['due_date' => '2026-12-09'])
                ->assertStatus(422)->assertJsonValidationErrors('due_date');
            $this->putJson("/api/hse-hazards/{$hazardId}", ['due_date' => '2026-12-12'])->assertOk();
        });
    }

    public function test_permit_is_decided_by_another_hse_member_only(): void
    {
        $this->rolledBack(function () {
            $project = $this->makeProject();

            $creator = $this->actAs('hse');
            $permitId = $this->postJson('/api/hse-permits', $this->permitPayload($project))
                ->assertCreated()->json('id');

            // Pembuat tidak bisa menyetujui, menolak, atau mengubah status sendiri.
            $this->postJson("/api/hse-permits/{$permitId}/approve")->assertForbidden();
            $this->postJson("/api/hse-permits/{$permitId}/reject", ['rejection_reason' => 'x'])->assertForbidden();
            $this->putJson("/api/hse-permits/{$permitId}", ['status' => 'APPROVED'])->assertForbidden();

            // Atasan non-HSE (PM, Super Admin) tidak memutus permit.
            $this->actAs('project_manager');
            $this->postJson("/api/hse-permits/{$permitId}/approve")->assertForbidden();
            $this->actAs('superadmin');
            $this->postJson("/api/hse-permits/{$permitId}/approve")->assertForbidden();

            $colleague = User::factory()->create([
                'role' => 'hse',
                'department_id' => $creator->department_id,
                'is_active' => true,
            ]);
            $this->app['auth']->forgetGuards();
            $this->actingAs($colleague, 'sanctum');
            $this->postJson("/api/hse-permits/{$permitId}/approve")
                ->assertOk()
                ->assertJsonPath('status', 'APPROVED')
                ->assertJsonPath('approved_by', $colleague->id);
        });
    }

    public function test_global_dashboard_shows_hse_kpis_to_other_roles(): void
    {
        $this->rolledBack(function () {
            $project = $this->makeProject();
            $this->makeHazard($project, ['due_date' => now()->subDays(2)->toDateString()]);

            $this->actAs('engineer');
            $this->getJson("/api/overview?project_id={$project->id}")
                ->assertOk()
                ->assertJsonPath('hse.hazards.open', 1)
                ->assertJsonPath('hse.hazards.overdue', 1)
                ->assertJsonCount(1, 'hse.overdue_list')
                ->assertJsonStructure(['hse' => ['permits' => ['active', 'pending'], 'lti' => ['since_last_lti'], 'expiring_list']]);
        });
    }

    private function makeProject(): Project
    {
        return Project::create(['name' => 'Track H Project', 'job_no' => 'TH'.random_int(1000, 9999)]);
    }

    /**
     * @param  array<string, mixed>  $attributes
     */
    private function makeHazard(Project $project, array $attributes = []): HseHazard
    {
        return HseHazard::create(array_merge([
            'project_id' => $project->id,
            'hazard_no' => 'HZD-T-'.random_int(1000, 9999),
            'found_date' => now()->toDateString(),
            'location' => 'Area A',
            'category' => 'UNSAFE_CONDITION',
            'severity' => 'HIGH',
            'description' => 'Scaffolding tanpa toe board',
            'status' => 'OPEN',
            'department_id' => Department::query()->where('code', 'HSE')->value('id'),
        ], $attributes));
    }

    /**
     * @param  array<string, mixed>  $overrides
     * @return array<string, mixed>
     */
    private function permitPayload(Project $project, array $overrides = []): array
    {
        return array_merge([
            'project_id' => $project->id,
            'permit_type' => 'HOT_WORK',
            'work_location' => 'Area A',
            'work_scope' => 'Pengelasan spool',
            'applicant_name' => 'Budi',
            'valid_from' => now()->addHour()->format('Y-m-d H:i:s'),
            'valid_to' => now()->addHours(9)->format('Y-m-d H:i:s'),
        ], $overrides);
    }

    private function actAs(string $role): User
    {
        $email = $role === 'project_manager' ? 'manager@pcm.local' : "{$role}@pcm.local";
        $user = User::query()->where('email', $email)->firstOrFail();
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
