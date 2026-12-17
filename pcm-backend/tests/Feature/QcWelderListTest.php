<?php

namespace Tests\Feature;

use App\Models\SystemParameter;
use App\Models\User;
use Illuminate\Support\Facades\DB;
use Tests\TestCase;

/**
 * QA/QC mendaftarkan welder baru sendiri lewat POST /api/system-parameters.
 * Mengubah, menghapus, dan kategori lain tetap milik admin.
 */
class QcWelderListTest extends TestCase
{
    public function test_qaqc_registers_a_new_welder(): void
    {
        $this->rolledBack(function () {
            $this->actAs('qaqc');

            $this->postJson('/api/system-parameters', [
                'category' => 'welder', 'name' => 'W-QA9', 'description' => 'Budi, SMAW 6G', 'is_active' => true,
            ])->assertCreated()->assertJsonPath('name', 'W-QA9');

            $this->getJson('/api/system-parameters')->assertOk()->assertJsonFragment(['name' => 'W-QA9']);
        });
    }

    public function test_qaqc_cannot_edit_delete_or_add_other_masters(): void
    {
        $this->rolledBack(function () {
            $welder = SystemParameter::create(['category' => 'welder', 'name' => 'W-QA8', 'is_active' => true]);
            $this->actAs('qaqc');

            $this->postJson('/api/system-parameters', ['category' => 'wps', 'name' => 'WPS-QA'])->assertForbidden();
            $this->postJson('/api/system-parameters', ['name' => 'Tanpa kategori'])->assertForbidden();
            $this->putJson("/api/system-parameters/{$welder->id}", ['category' => 'welder', 'name' => 'W-QA7'])->assertForbidden();
            $this->deleteJson("/api/system-parameters/{$welder->id}")->assertForbidden();

            $this->actAs('fabrication');
            $this->postJson('/api/system-parameters', ['category' => 'welder', 'name' => 'W-FAB'])->assertForbidden();
        });
    }

    public function test_duplicate_welder_stamp_is_rejected(): void
    {
        $this->rolledBack(function () {
            SystemParameter::create(['category' => 'welder', 'name' => 'W-QA5', 'is_active' => true]);
            $other = SystemParameter::create(['category' => 'welder', 'name' => 'W-QA6', 'is_active' => true]);

            $this->actAs('qaqc');
            $this->postJson('/api/system-parameters', ['category' => 'welder', 'name' => ' w-qa5 '])
                ->assertStatus(422)->assertJsonValidationErrors('name');

            $this->actAs('superadmin');
            $this->putJson("/api/system-parameters/{$other->id}", ['category' => 'welder', 'name' => 'W-QA5'])
                ->assertStatus(422)->assertJsonValidationErrors('name');
            $this->putJson("/api/system-parameters/{$other->id}", ['category' => 'welder', 'name' => 'W-QA6', 'description' => 'baru'])
                ->assertOk();
            // Nama yang sama di kategori lain tidak dianggap dobel.
            $this->postJson('/api/system-parameters', ['category' => 'wps', 'name' => 'W-QA5'])->assertCreated();
        });
    }

    private function actAs(string $account): User
    {
        $user = User::query()->where('email', "{$account}@pcm.local")->firstOrFail();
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
