<?php

namespace Tests\Feature;

use App\Models\MaterialStandard;
use App\Models\SystemParameter;
use App\Models\User;
use Illuminate\Support\Facades\DB;
use Tests\TestCase;

/**
 * QA/QC mendaftarkan welder, Inspector QC, dan WPS baru sendiri lewat
 * POST /api/system-parameters (menu Welder List, Inspector List, WPS List),
 * serta filler lewat POST /api/material-standards kategori Consumable (Filler List).
 * Mengubah, menghapus, dan kategori lain tetap milik admin.
 */
class QcMasterListTest extends TestCase
{
    public function test_qaqc_registers_a_new_welder_and_inspector(): void
    {
        $this->rolledBack(function () {
            $this->actAs('qaqc');

            $this->postJson('/api/system-parameters', [
                'category' => 'welder', 'name' => 'W-QA9', 'description' => 'Budi, SMAW 6G', 'is_active' => true,
            ])->assertCreated()->assertJsonPath('name', 'W-QA9');

            $this->postJson('/api/system-parameters', ['category' => 'qc_inspector', 'name' => 'Inspector QA9'])
                ->assertCreated()->assertJsonPath('category', 'qc_inspector');

            $this->getJson('/api/system-parameters')->assertOk()
                ->assertJsonFragment(['name' => 'W-QA9'])
                ->assertJsonFragment(['name' => 'Inspector QA9']);
        });
    }

    public function test_qaqc_cannot_edit_delete_or_add_other_masters(): void
    {
        $this->rolledBack(function () {
            $welder = SystemParameter::create(['category' => 'welder', 'name' => 'W-QA8', 'is_active' => true]);
            $this->actAs('qaqc');

            $this->postJson('/api/system-parameters', ['category' => 'plant_area', 'name' => 'Area QA'])->assertForbidden();
            $this->postJson('/api/system-parameters', ['name' => 'Tanpa kategori'])->assertForbidden();
            $this->putJson("/api/system-parameters/{$welder->id}", ['category' => 'welder', 'name' => 'W-QA7'])->assertForbidden();
            $this->deleteJson("/api/system-parameters/{$welder->id}")->assertForbidden();

            $this->actAs('fabrication');
            $this->postJson('/api/system-parameters', ['category' => 'welder', 'name' => 'W-FAB'])->assertForbidden();
        });
    }

    public function test_duplicate_welder_or_inspector_is_rejected(): void
    {
        $this->rolledBack(function () {
            SystemParameter::create(['category' => 'welder', 'name' => 'W-QA5', 'is_active' => true]);
            $other = SystemParameter::create(['category' => 'welder', 'name' => 'W-QA6', 'is_active' => true]);

            SystemParameter::create(['category' => 'qc_inspector', 'name' => 'Inspector QA5', 'is_active' => true]);

            $this->actAs('qaqc');
            $this->postJson('/api/system-parameters', ['category' => 'welder', 'name' => ' w-qa5 '])
                ->assertStatus(422)->assertJsonValidationErrors('name');
            $this->postJson('/api/system-parameters', ['category' => 'qc_inspector', 'name' => 'inspector qa5'])
                ->assertStatus(422)->assertJsonPath('errors.name.0', 'Inspector QC ini sudah terdaftar.');

            $this->actAs('superadmin');
            $this->putJson("/api/system-parameters/{$other->id}", ['category' => 'welder', 'name' => 'W-QA5'])
                ->assertStatus(422)->assertJsonValidationErrors('name');
            $this->putJson("/api/system-parameters/{$other->id}", ['category' => 'welder', 'name' => 'W-QA6', 'description' => 'baru'])
                ->assertOk();
            // Nama yang sama di kategori lain tidak dianggap dobel.
            $this->postJson('/api/system-parameters', ['category' => 'wps', 'name' => 'W-QA5'])->assertCreated();
        });
    }

    public function test_qaqc_registers_a_wps_with_the_standard_form(): void
    {
        $this->rolledBack(function () {
            SystemParameter::firstOrCreate(['category' => 'welding_process', 'code' => 'GTAW_QA'], ['name' => 'GTAW QA', 'is_active' => true]);
            $this->actAs('qaqc');
            $wps = ['category' => 'wps', 'name' => 'WPS-QA1', 'details' => [
                'revision' => '0', 'process' => 'GTAW QA', 'pqr_no' => 'PQR-QA1', 'p_no' => '1', 'filler' => 'ER70S-6',
                'thickness_min' => 3, 'thickness_max' => 12, 'position' => '6G', 'preheat_min_c' => 10, 'pwht' => false,
                'tidak_dikenal' => 'dibuang',
            ]];

            // Proses Las wajib dan harus terdaftar di master.
            $this->postJson('/api/system-parameters', ['category' => 'wps', 'name' => 'WPS-QA0'])
                ->assertStatus(422)->assertJsonValidationErrors('details');
            $this->postJson('/api/system-parameters', array_replace_recursive($wps, ['details' => ['process' => 'LAS ASAL']]))
                ->assertStatus(422)->assertJsonValidationErrors('details.process');
            $this->postJson('/api/system-parameters', array_replace_recursive($wps, ['details' => ['thickness_max' => 2]]))
                ->assertStatus(422)->assertJsonValidationErrors('details.thickness_max');
            $this->postJson('/api/system-parameters', array_replace_recursive($wps, ['details' => ['position' => '7G']]))
                ->assertStatus(422)->assertJsonValidationErrors('details.position');

            $this->postJson('/api/system-parameters', $wps)->assertCreated()
                ->assertJsonPath('details.pqr_no', 'PQR-QA1')
                ->assertJsonPath('details.position', '6G')
                ->assertJsonPath('description', 'Rev 0 · GTAW QA · P-No 1')
                ->assertJsonMissingPath('details.tidak_dikenal');

            $this->postJson('/api/system-parameters', array_replace($wps, ['name' => 'wps-qa1']))
                ->assertStatus(422)->assertJsonPath('errors.name.0', 'Nomor WPS ini sudah terdaftar.');
        });
    }

    public function test_qaqc_registers_a_filler_material_for_material_and_joints(): void
    {
        $this->rolledBack(function () {
            $this->actAs('qaqc');
            $filler = [
                'category' => 'Consumable', 'code' => 'ER-QA70', 'specification' => 'AWS A5.18 ER-QA70',
                'material_group' => 'Carbon Steel', 'size_range' => '2.4 - 3.2 mm', 'description' => 'Filler QA',
                'rating' => 'Class 9000', 'source' => 'ASAL',
            ];

            $this->postJson('/api/material-standards', array_replace($filler, ['specification' => '']))
                ->assertStatus(422)->assertJsonValidationErrors('specification');
            $this->postJson('/api/material-standards', array_replace($filler, ['material_group' => 'Kayu']))
                ->assertStatus(422)->assertJsonValidationErrors('material_group');

            $id = $this->postJson('/api/material-standards', $filler)->assertCreated()->json('id');
            $saved = MaterialStandard::findOrFail($id);
            // Pola sama dengan filler AWS bawaan; isian di luar form diabaikan.
            $this->assertSame(['Consumable', 'AWS', 'N/A', 'N/A', '2.4 - 3.2 mm'], [$saved->category, $saved->source, $saved->rating, $saved->class, $saved->size_range]);

            $this->postJson('/api/material-standards', array_replace($filler, ['code' => 'er-qa70']))
                ->assertStatus(422)->assertJsonPath('errors.code.0', 'Kode filler ini sudah terdaftar.');

            // Kategori lain, ubah, dan hapus tetap milik Engineer.
            $this->postJson('/api/material-standards', array_replace($filler, ['category' => 'Pipe', 'code' => 'PIPE-QA']))->assertForbidden();
            $this->putJson("/api/material-standards/{$id}", ['description' => 'ubah'])->assertForbidden();
            $this->deleteJson("/api/material-standards/{$id}")->assertForbidden();

            // Bagian Material bisa membaca filler baru.
            $this->actAs('material');
            $this->getJson('/api/material-standards')->assertOk()->assertJsonFragment(['code' => 'ER-QA70']);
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
