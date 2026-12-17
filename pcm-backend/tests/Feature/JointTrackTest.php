<?php

namespace Tests\Feature;

use App\Http\Controllers\CrudController;
use App\Models\BillOfMaterial;
use App\Models\Department;
use App\Models\Drawing;
use App\Models\Inspection;
use App\Models\Joint;
use App\Models\Project;
use App\Models\SystemParameter;
use App\Models\TestPackage;
use App\Models\User;
use App\Models\WeldingMap;
use Illuminate\Database\QueryException;
use Illuminate\Support\Facades\DB;
use Tests\TestCase;

/**
 * Track J (STAGE.md): status awal joint, identitas unik, dan kunci identitas.
 */
class JointTrackTest extends TestCase
{
    public function test_new_joint_is_always_planned(): void
    {
        $this->rolledBack(function () {
            $drawing = $this->makeDrawing();
            $this->actAs('fabrication');

            foreach (['RECEIVED', 'FITUP_OK', 'WELDED'] as $status) {
                $this->postJson('/api/joints', [
                    'project_id' => $drawing->project_id, 'drawing_no' => $drawing->drawing_no, 'seq' => 5, 'status' => $status,
                ])->assertStatus(422)->assertJsonValidationErrors('status');
            }

            $this->postJson('/api/joints', [
                'project_id' => $drawing->project_id, 'drawing_no' => $drawing->drawing_no, 'seq' => 5,
            ])->assertCreated()->assertJsonPath('status', 'PLANNED');

            // Default kolom DB juga PLANNED untuk insert yang tidak mengisi status.
            $raw = Joint::create([
                'project_id' => $drawing->project_id, 'drawing_no' => $drawing->drawing_no, 'seq' => 6,
            ]);
            $this->assertSame('PLANNED', $raw->fresh()->status);

            // Welding map tidak bisa menitipkan progres lapangan ke joint baru.
            $this->actAs('engineer');
            $this->postJson('/api/welding-maps', $this->mapPayload($drawing, ['joint_no' => 'J-07', 'status' => 'WELDED']))
                ->assertCreated();
            $this->assertSame('PLANNED', Joint::query()
                ->where('project_id', $drawing->project_id)->where('seq', 7)->sole()->status);
        });
    }

    public function test_joint_identity_is_unique_per_project_drawing_spool_and_seq(): void
    {
        $this->rolledBack(function () {
            $drawing = $this->makeDrawing();
            $this->makeJoint($drawing, ['spool_no' => null, 'seq' => 1]);

            // Spool kosong tetap dianggap satu nilai oleh index.
            $this->assertDuplicateRejected(fn () => $this->makeJoint($drawing, ['spool_no' => null, 'seq' => 1]));

            $other = $this->makeJoint($drawing, ['spool_no' => 'SP-02', 'seq' => 1]);
            $this->actAs('fabrication');

            // Memindah spool ke kombinasi yang sudah ada ditolak dengan pesan jelas.
            $this->putJson("/api/joints/{$other->id}", ['spool_no' => null])
                ->assertStatus(422)->assertJsonValidationErrors('seq');
            $this->assertSame('SP-02', $other->fresh()->spool_no);

            // Nomor sama di project lain tetap boleh.
            $foreign = $this->makeDrawing($drawing->drawing_no);
            $this->makeJoint($foreign, ['spool_no' => null, 'seq' => 1]);
            $this->assertSame(2, Joint::query()->where('drawing_no', $drawing->drawing_no)->whereNull('spool_no')->count());
        });
    }

    public function test_joint_identity_is_locked_once_pressure_test_starts(): void
    {
        $this->rolledBack(function () {
            $drawing = $this->makeDrawing();
            $joint = $this->makeJoint($drawing, ['status' => 'NDT_OK', 'welder' => 'W-01', 'wps' => 'WPS-01']);
            $package = TestPackage::create([
                'project_id' => $drawing->project_id, 'pkg_no' => 'TP-J2-'.uniqid(), 'status' => 'READY_FOR_TEST',
            ]);
            $package->joints()->attach($joint->id);
            $this->registerMaster('wps', ['WPS-02', 'WPS-99']);
            $this->actAs('fabrication');

            // Sebelum uji dimulai identitas masih bisa dikoreksi (welder kini milik QA/QC, WPS masih Fabrication).
            $this->putJson("/api/joints/{$joint->id}", ['wps' => 'WPS-02'])->assertOk();

            $package->update(['status' => 'TEST_IN_PROGRESS']);

            $this->putJson("/api/joints/{$joint->id}", ['wps' => 'WPS-99'])
                ->assertStatus(422)->assertJsonValidationErrors('joint');
            $this->putJson("/api/joints/{$joint->id}", ['seq' => 9, 'size_in' => 6])
                ->assertStatus(422)->assertJsonValidationErrors('joint');
            $this->assertSame(['WPS-02', 1], [$joint->fresh()->wps, (int) $joint->fresh()->seq]);

            // Form mengirim ulang nilai yang sama dan catatan non-identitas tetap boleh.
            $this->putJson("/api/joints/{$joint->id}", [
                'welder' => 'W-01', 'wps' => 'WPS-02', 'seq' => 1, 'spool_no' => 'SP-01',
                'drawing_no' => $drawing->drawing_no, 'construction_remarks' => 'cek ulang tag',
            ])->assertOk()->assertJsonPath('construction_remarks', 'cek ulang tag');

            // Joint TESTED terkunci walaupun tidak lewat paket.
            $tested = $this->makeJoint($drawing, ['seq' => 2, 'status' => 'TESTED']);
            $this->putJson("/api/joints/{$tested->id}", ['wps' => 'WPS-99'])
                ->assertStatus(422)->assertJsonValidationErrors('joint');
        });
    }

    public function test_welding_map_cannot_change_an_inspected_joint(): void
    {
        $this->rolledBack(function () {
            $drawing = $this->makeDrawing();
            $this->actAs('engineer');
            $map = $this->postJson('/api/welding-maps', $this->mapPayload($drawing))->assertCreated()->json();
            $joint = Joint::query()->where('project_id', $drawing->project_id)->sole();

            // Belum diinspeksi: rencana Engineering masih mengalir ke joint.
            $this->putJson("/api/welding-maps/{$map['id']}", ['dia_inch' => 6])->assertOk();
            $this->assertSame(6.0, (float) $joint->fresh()->size_in);

            $joint->update(['status' => 'VISUAL_OK']);
            Inspection::create(['joint_id' => $joint->id, 'kind' => 'VISUAL', 'result' => 'PASS', 'report_no' => 'J2-'.uniqid()]);

            $this->putJson("/api/welding-maps/{$map['id']}", ['dia_inch' => 8])
                ->assertStatus(422)->assertJsonValidationErrors('joint');
            $this->putJson("/api/welding-maps/{$map['id']}", ['joint_no' => 'J-09'])
                ->assertStatus(422)->assertJsonValidationErrors('joint');
            $this->assertSame([6.0, 1], [(float) $joint->fresh()->size_in, (int) $joint->fresh()->seq]);
            $this->assertSame('J-01', WeldingMap::query()->findOrFail($map['id'])->joint_no);
        });
    }

    public function test_welder_wps_process_and_inspector_must_come_from_master(): void
    {
        $this->rolledBack(function () {
            $drawing = $this->makeDrawing();
            // FITUP_OK: welder baru boleh diubah setelah fit-up disetujui QC (D-9 b).
            $joint = $this->makeJoint($drawing, ['status' => 'FITUP_OK', 'welder' => 'W-LAMA', 'wps' => 'WPS-LAMA']);
            $this->registerMaster('welder', ['W-11']);
            $this->registerMaster('wps', ['WPS-11']);
            $this->registerMaster('welding_process', ['GTAW']);
            $this->registerMaster('qc_inspector', ['QC-11']);
            SystemParameter::create(['category' => 'welder', 'code' => 'W-OFF', 'name' => 'W-OFF', 'is_active' => false]);
            $this->actAs('fabrication');

            foreach ([
                'welder' => 'W-ASAL',
                'repair_welder' => 'W-ASAL',
                'wps' => 'WPS-ASAL',
                'welding_process' => 'GTAW+SMAW',
            ] as $field => $value) {
                $this->putJson("/api/joints/{$joint->id}", [$field => $value])
                    ->assertStatus(422)->assertJsonValidationErrors($field);
            }

            // Master nonaktif diperlakukan sama dengan belum terdaftar.
            $this->putJson("/api/joints/{$joint->id}", ['welder' => 'W-OFF'])
                ->assertStatus(422)->assertJsonValidationErrors('welder');

            // Nilai lama yang tidak diubah tetap boleh dikirim ulang oleh form.
            $this->putJson("/api/joints/{$joint->id}", [
                'welder' => 'W-LAMA', 'wps' => 'WPS-LAMA', 'construction_remarks' => 'cek',
            ])->assertOk();

            // Welder & Method ditentukan QA/QC (lembar QC); Fabrication tetap mengisi WPS & welder repair.
            $this->putJson("/api/joints/{$joint->id}", ['welder' => 'W-11'])
                ->assertStatus(422)->assertJsonValidationErrors('welder');
            $this->putJson("/api/joints/{$joint->id}", ['welding_process' => 'GTAW'])
                ->assertStatus(422)->assertJsonValidationErrors('welding_process');
            $this->putJson("/api/joints/{$joint->id}", [
                'repair_welder' => 'W-11', 'wps' => 'WPS-11',
            ])->assertOk()
                ->assertJsonPath('repair_welder', 'W-11')
                ->assertJsonPath('wps', 'WPS-11');

            // D-9 (b): inspector fit-up hanya diisi QA/QC lewat persetujuan fit-up.
            $this->putJson("/api/joints/{$joint->id}", ['fitup_inspector' => 'QC-11'])
                ->assertStatus(422)->assertJsonValidationErrors('fitup_inspector');

            // Kosong tetap boleh: belum diketahui bukan berarti salah.
            $this->putJson("/api/joints/{$joint->id}", ['wps' => ''])->assertOk();
        });
    }

    public function test_new_field_joint_takes_line_no_from_its_drawing(): void
    {
        $this->rolledBack(function () {
            $drawing = $this->makeDrawing();
            $drawing->update(['line_no' => '6"-P-1001-A1A']);
            $pipe = $this->makeBomRow($drawing, ['component_type' => 'Pipe']);
            $this->actAs('fabrication');

            $created = $this->postJson('/api/joints', [
                'project_id' => $drawing->project_id, 'drawing_no' => $drawing->drawing_no,
                'seq' => 5, 'erection_type' => 'FILL_WELD', 'line_no' => 'KETIK-BEBAS',
                'bom_a_id' => $pipe->id, 'bom_b_id' => $pipe->id,
            ])->assertCreated()->json();

            $this->assertSame('6"-P-1001-A1A', $created['line_no']);
        });
    }

    public function test_drawing_joint_total_follows_real_joints_not_the_old_estimate(): void
    {
        $this->rolledBack(function () {
            $drawing = $this->makeDrawing();
            $drawing->update(['total_joints' => 50, 'total_spools' => 9]);
            $pipe = $this->makeBomRow($drawing);
            $this->actAs('fabrication');

            $created = $this->postJson('/api/joints', [
                'project_id' => $drawing->project_id, 'drawing_no' => $drawing->drawing_no, 'spool_no' => 'SP-01',
                'seq' => 1, 'erection_type' => 'FILL_WELD', 'bom_a_id' => $pipe->id, 'bom_b_id' => $pipe->id,
            ])->assertCreated()->json();
            $this->assertSame([1, 1], [$drawing->fresh()->total_joints, $drawing->fresh()->total_spools]);

            $this->actAs('superadmin');
            $this->deleteJson("/api/joints/{$created['id']}")->assertOk();
            $this->assertSame(0, $drawing->fresh()->total_joints);

            // Migrasi pembersihan: drawing lama dengan estimasi dihitung ulang dari joint nyata.
            $drawing->update(['total_joints' => 131]);
            app(CrudController::class)->syncAllDrawingTotals();
            $this->assertSame(0, $drawing->fresh()->total_joints);
        });
    }

    public function test_new_field_joint_takes_its_materials_from_the_drawing_bom(): void
    {
        $this->rolledBack(function () {
            $drawing = $this->makeDrawing();
            $pipe = $this->makeBomRow($drawing, ['component_type' => 'Pipe', 'size' => '1-1/2"', 'material_spec' => 'ASTM A106 Gr. B']);
            $flange = $this->makeBomRow($drawing, ['item_no' => '2', 'component_type' => 'Flange WN', 'size' => '4"', 'material_spec' => 'ASTM A105']);
            $otherDrawingRow = $this->makeBomRow($this->makeDrawing('J-DWG-LAIN'));
            $this->actAs('fabrication');
            $base = ['project_id' => $drawing->project_id, 'drawing_no' => $drawing->drawing_no, 'spool_no' => 'SP-01', 'seq' => 7, 'erection_type' => 'ASSEMBLY'];

            $this->postJson('/api/joints', $base + ['item_a' => 'Ketik bebas', 'spec_a' => 'Random'])
                ->assertStatus(422)->assertJsonValidationErrors(['bom_a_id', 'bom_b_id']);

            $this->postJson('/api/joints', $base + ['bom_a_id' => $pipe->id, 'bom_b_id' => $otherDrawingRow->id])
                ->assertStatus(422)->assertJsonValidationErrors('bom_b_id');

            $created = $this->postJson('/api/joints', $base + [
                'bom_a_id' => $pipe->id, 'bom_b_id' => $flange->id, 'item_a' => 'Ketik bebas', 'size_in' => 99,
            ])->assertCreated()->json();

            $this->assertSame(['Pipe', 'ASTM A106 Gr. B', 'Flange WN', 'ASTM A105'], [$created['item_a'], $created['spec_a'], $created['item_b'], $created['spec_b']]);
            $this->assertEqualsWithDelta(1.5, (float) $created['size_in'], 0.001);
        });
    }

    public function test_fabrication_can_read_but_not_change_the_bom(): void
    {
        $this->rolledBack(function () {
            $drawing = $this->makeDrawing();
            $row = $this->makeBomRow($drawing);
            $this->actAs('fabrication');

            $this->getJson('/api/bill-of-materials?drawing_id='.$drawing->id)
                ->assertOk()->assertJsonFragment(['id' => $row->id]);
            $this->putJson('/api/bill-of-materials/'.$row->id, ['qty' => 99])->assertForbidden();
        });
    }

    public function test_joint_from_welding_map_does_not_guess_welding_process(): void
    {
        $this->rolledBack(function () {
            $drawing = $this->makeDrawing();
            $this->actAs('engineer');
            $this->postJson('/api/welding-maps', $this->mapPayload($drawing))->assertCreated();

            $joint = Joint::where('drawing_no', $drawing->drawing_no)->firstOrFail();
            $this->assertNull($joint->method);
            $this->assertNull($joint->welding_process);
        });
    }

    /**
     * @param  array<int, string>  $names
     */
    private function registerMaster(string $category, array $names): void
    {
        foreach ($names as $name) {
            SystemParameter::create(['category' => $category, 'code' => $name, 'name' => $name, 'is_active' => true]);
        }
    }

    private function assertDuplicateRejected(\Closure $insert): void
    {
        DB::statement('SAVEPOINT joint_duplicate');

        try {
            $insert();
            $this->fail('Joint duplikat seharusnya ditolak unique index.');
        } catch (QueryException $exception) {
            $this->assertSame(1062, (int) $exception->errorInfo[1]);
        } finally {
            DB::statement('ROLLBACK TO SAVEPOINT joint_duplicate');
        }
    }

    /**
     * @param  array<string, mixed>  $overrides
     * @return array<string, mixed>
     */
    private function mapPayload(Drawing $drawing, array $overrides = []): array
    {
        return $overrides + [
            'project_id' => $drawing->project_id, 'drawing_id' => $drawing->id, 'iso_drawing_no' => $drawing->drawing_no,
            'spool_no' => 'SP-01', 'joint_no' => 'J-01', 'size' => '4"', 'dia_inch' => 4, 'joint_type' => 'BW',
        ];
    }

    private function makeDrawing(string $drawingNo = 'J-DWG-1'): Drawing
    {
        $project = Project::create(['name' => 'Track J Project', 'job_no' => 'TJ'.random_int(1000, 9999)]);

        return Drawing::create([
            'project_id' => $project->id,
            'drawing_no' => $drawingNo,
            'department_id' => Department::query()->where('code', 'ENG')->value('id'),
        ]);
    }

    /**
     * @param  array<string, mixed>  $attributes
     */
    private function makeBomRow(Drawing $drawing, array $attributes = []): BillOfMaterial
    {
        return BillOfMaterial::create($attributes + [
            'project_id' => $drawing->project_id,
            'drawing_id' => $drawing->id,
            'spool_no' => 'SP-01',
            'item_no' => '1',
            'component_type' => 'Pipe',
            'description' => 'Pipe 4" Sch 40',
            'size' => '4"',
            'rating_sch' => 'Sch 40',
            'material_spec' => 'ASTM A106 Gr. B',
            'qty' => 6,
            'unit' => 'meter',
            'department_id' => Department::query()->where('code', 'ENG')->value('id'),
        ]);
    }

    /**
     * @param  array<string, mixed>  $attributes
     */
    private function makeJoint(Drawing $drawing, array $attributes = []): Joint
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
