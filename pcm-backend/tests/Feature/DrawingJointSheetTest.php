<?php

namespace Tests\Feature;

use App\Models\Department;
use App\Models\Drawing;
use App\Models\Inspection;
use App\Models\Joint;
use App\Models\Project;
use App\Models\SystemParameter;
use App\Models\User;
use App\Models\WeldingMap;
use Illuminate\Support\Facades\DB;
use PhpOffice\PhpSpreadsheet\IOFactory;
use Tests\TestCase;

/**
 * Form isometrik bagian Joint & Welding: PUT/GET /api/drawings/{id}/joint-sheet.
 * Engineer mengisi welding map dan data pelaksanaan joint dalam satu transaksi.
 */
class DrawingJointSheetTest extends TestCase
{
    public function test_engineer_saves_joints_but_not_execution_fields(): void
    {
        $this->rolledBack(function () {
            $drawing = $this->makeDrawing();
            $this->actAs('engineer');
            $url = "/api/drawings/{$drawing->id}/joint-sheet";

            // Fit Up Date, Method, Welder, Welding Date kini milik QA/QC & Fabrication: diabaikan dari form Engineer.
            $this->putJson($url, ['joints' => [
                $this->row('SP-01', 'J-01', ['fit_date' => '2026-12-01', 'welding_process' => 'GTAW-JS', 'welder' => 'W-JS1']),
                $this->row('SP-01', 'J-02'),
            ]])->assertOk()->assertJsonCount(2)
                ->assertJsonPath('0.joint_no', 'J-01')
                ->assertJsonPath('0.fit_date', null)
                ->assertJsonPath('0.welder', null);

            $joint = Joint::query()->where('drawing_no', $drawing->drawing_no)->where('seq', 1)->sole();
            $this->assertSame(['Shop', 'SHOP_WELD', 'PLANNED', 'Pipe', 'Elbow 90 LR'], [
                $joint->shop_field, $joint->erection_type, $joint->status, $joint->item_a, $joint->item_b,
            ]);
            $this->assertNull($joint->welding_process);

            // J-02 dibuang dari form.
            $rows = $this->getJson($url)->assertOk()->json();
            $this->putJson($url, ['joints' => [$rows[0]]])->assertOk()->assertJsonCount(1);
            $this->assertSame(1, WeldingMap::query()->where('drawing_id', $drawing->id)->count());
            $this->assertSame(1, Joint::query()->where('drawing_no', $drawing->drawing_no)->count());
        });
    }

    public function test_excel_report_lists_joints_in_input_order(): void
    {
        $this->rolledBack(function () {
            $drawing = $this->makeDrawing();
            $drawing->update(['fitup_specs' => [['component_type' => 'Pipe', 'material_spec' => 'ASTM A106 Gr. B', 'size' => '4"', 'schedule' => 'SCH 40']]]);
            $this->actAs('engineer');
            $this->putJson("/api/drawings/{$drawing->id}/joint-sheet", ['joints' => [
                $this->row('SP-02', 'J-01'),
                $this->row('SP-01', 'J-10', ['mat_a_sch' => 'SCH 40']),
                $this->row('SP-01', 'J-02', ['location' => 'Field']),
            ]])->assertOk();
            Joint::query()->where('drawing_no', $drawing->drawing_no)->where('spool_no', 'SP-01')->where('seq', 2)
                ->update(['status' => 'WELDED', 'fit_date' => '2026-12-01', 'weld_date' => '2026-12-03', 'welder' => 'W-JS1']);

            $response = $this->get("/api/drawings/{$drawing->id}/excel")->assertOk()
                ->assertHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
            $this->assertStringContainsString($drawing->drawing_no, (string) $response->headers->get('Content-Disposition'));

            $file = tempnam(sys_get_temp_dir(), 'iso').'.xlsx';
            file_put_contents($file, $response->getContent());
            $cells = IOFactory::load($file)->getActiveSheet()->toArray(null, true, true, false);
            unlink($file);

            $text = collect($cells)->flatten()->filter()->map(fn ($value) => (string) $value);
            $this->assertTrue($text->contains($drawing->drawing_no));
            $this->assertTrue($text->contains('SCH 40'));

            // Baris joint: kolom B = spool, C = joint no; urut spool lalu nomor (J-02 sebelum J-10).
            $joints = collect($cells)->filter(fn (array $row) => is_numeric($row[0]) && str_starts_with((string) $row[2], 'J-'))->values();
            $this->assertSame([['SP-01', 'J-02'], ['SP-01', 'J-10'], ['SP-02', 'J-01']], $joints->map(fn (array $row) => [$row[1], $row[2]])->all());
            $this->assertSame(['01/12/2026', 'Field', 'W-JS1', '03/12/2026'], [$joints[0][11], $joints[0][12], $joints[0][15], $joints[0][16]]);
            $this->assertSame('SCH 40', $joints[1][6]);
        });
    }

    public function test_excel_report_respects_drawing_read_access(): void
    {
        $this->rolledBack(function () {
            $drawing = $this->makeDrawing();
            $this->get("/api/drawings/{$drawing->id}/excel")->assertUnauthorized();
        });
    }

    public function test_invalid_row_rolls_back_whole_sheet(): void
    {
        $this->rolledBack(function () {
            $drawing = $this->makeDrawing();
            $this->actAs('engineer');
            $url = "/api/drawings/{$drawing->id}/joint-sheet";

            $this->putJson($url, ['joints' => [$this->row('SP-01', 'J-01'), $this->row('SP-01', 'J-1')]])
                ->assertStatus(422)->assertJsonValidationErrors('joints.1.joint_no');
            $this->assertSame(0, WeldingMap::query()->where('drawing_id', $drawing->id)->count());

            $this->putJson($url, ['joints' => [$this->row('SP-01', 'J-01'), $this->row('SP-01', 'J-02', ['mat_b_item' => 'Flange', 'mat_b_class' => 'Class 9999'])]])
                ->assertStatus(422)->assertJsonValidationErrors('joints.1.mat_b_class');
            $this->assertSame(0, WeldingMap::query()->where('drawing_id', $drawing->id)->count());

            // Welding Joint (Shop/Field) dan Type wajib dipilih, tidak ditebak server.
            $this->putJson($url, ['joints' => [$this->row('SP-01', 'J-01', ['location' => null, 'joint_type' => null])]])
                ->assertStatus(422)->assertJsonValidationErrors(['joints.0.location', 'joints.0.joint_type']);
        });
    }

    public function test_inspected_joint_keeps_its_material(): void
    {
        $this->rolledBack(function () {
            $drawing = $this->makeDrawing();
            $this->actAs('engineer');
            $url = "/api/drawings/{$drawing->id}/joint-sheet";
            $saved = $this->putJson($url, ['joints' => [$this->row('SP-01', 'J-01')]])->assertOk()->json();
            Joint::query()->whereKey($saved[0]['joint_id'])->update(['status' => 'WELDED', 'welder' => 'W-JS1']);
            $rows = $this->getJson($url)->assertOk()->json();

            Inspection::create(['joint_id' => $rows[0]['joint_id'], 'kind' => 'VISUAL', 'result' => 'PASS', 'insp_date' => '2026-12-03']);

            $this->putJson($url, ['joints' => [array_merge($rows[0], ['mat_a_size' => '6"', 'dia_inch' => 6])]])
                ->assertStatus(422)->assertJsonValidationErrors('joints.0.joint');
            $this->putJson($url, ['joints' => []])->assertStatus(422)->assertJsonValidationErrors('joint_no');
        });
    }

    public function test_roles_without_drawing_write_cannot_use_joint_sheet(): void
    {
        $this->rolledBack(function () {
            $drawing = $this->makeDrawing();
            $this->actAs('qaqc');

            $this->getJson("/api/drawings/{$drawing->id}/joint-sheet")->assertForbidden();
            $this->putJson("/api/drawings/{$drawing->id}/joint-sheet", ['joints' => []])->assertForbidden();
        });
    }

    public function test_joints_without_welding_map_appear_in_form_and_are_adopted_on_save(): void
    {
        $this->rolledBack(function () {
            $drawing = $this->makeDrawing();
            $this->actAs('engineer');
            $url = "/api/drawings/{$drawing->id}/joint-sheet";
            $cons = Department::query()->where('code', 'CONS')->value('id');
            $field = fn (int $seq, array $extra = []) => Joint::create($extra + [
                'project_id' => $drawing->project_id, 'drawing_no' => $drawing->drawing_no, 'spool_no' => 'SP-02', 'seq' => $seq,
                'joint_type' => 'BW', 'shop_field' => 'Field', 'item_a' => 'Pipe', 'item_b' => 'Tee', 'size_in' => 2,
                'wps' => 'WPS-F1', 'status' => 'PLANNED', 'department_id' => $cons,
            ]);
            $welded = $field(3, ['status' => 'WELDED', 'fit_date' => '2026-12-01', 'weld_date' => '2026-12-03']);
            $planned = $field(4);
            $this->putJson($url, ['joints' => [$this->row('SP-01', 'J-01')]])->assertOk();

            // Form, detail, dan laporan memakai joint yang sama: welding map + joint tanpa welding map.
            $rows = $this->getJson($url)->assertOk()->assertJsonCount(3)->json();
            $this->assertSame([['SP-01', 'J-01'], ['SP-02', 'J-03'], ['SP-02', 'J-04']], array_map(fn (array $r) => [$r['spool_no'], $r['joint_no']], $rows));
            $this->assertNull($rows[1]['id']);
            $this->assertSame([$welded->id, 'Field', 'Pipe', '2"'], [$rows[1]['joint_id'], $rows[1]['location'], $rows[1]['mat_a_item'], $rows[1]['mat_a_size']]);
            $this->getJson("/api/drawings/{$drawing->id}/detail")->assertOk()
                ->assertJsonPath('actual.spools', 2)
                ->assertJsonPath('actual.joints', 3);
            $this->assertEquals(8, $this->getJson("/api/drawings/{$drawing->id}/detail")->json('actual.dia_inch'));

            // J-04 (belum dikerjakan) dibuang dari form -> joint-nya terhapus; J-03 diadopsi tanpa joint ganda.
            $this->putJson($url, ['removed_joint_ids' => [$planned->id], 'joints' => [
                $rows[0],
                array_merge($this->row('SP-02', 'J-03', ['location' => 'Field', 'mat_a_size' => '2"', 'mat_b_size' => '2"', 'dia_inch' => 2]), ['joint_id' => $welded->id]),
            ]])->assertOk()->assertJsonCount(2)->assertJsonPath('1.joint_id', $welded->id);
            $this->assertNull(Joint::query()->find($planned->id));
            $this->assertSame(2, Joint::query()->where('drawing_no', $drawing->drawing_no)->count());
            $map = WeldingMap::query()->where('drawing_id', $drawing->id)->where('spool_no', 'SP-02')->sole();
            $this->assertSame('WPS-F1', $map->wps_no);
            $this->assertSame(['WELDED', 'WPS-F1'], [$welded->fresh()->status, $welded->fresh()->wps]);

            // Joint yang sudah dikerjakan tidak bisa dihapus dari form; joint yang tidak disebut
            // (mis. dibuat Fabrication setelah form dibuka) tidak tersentuh.
            WeldingMap::query()->whereKey($map->id)->delete();
            $this->putJson($url, ['joints' => [$rows[0]]])->assertOk();
            $this->assertNotNull($welded->fresh());
            $this->putJson($url, ['removed_joint_ids' => [$welded->id], 'joints' => [$rows[0]]])
                ->assertStatus(422)->assertJsonValidationErrors('joints');
            $this->assertNotNull($welded->fresh());
        });
    }

    public function test_legacy_joint_without_project_is_ignored_when_drawing_number_is_shared(): void
    {
        $this->rolledBack(function () {
            $drawing = $this->makeDrawing();
            $this->actAs('engineer');
            $legacy = Joint::create([
                'project_id' => null, 'drawing_no' => $drawing->drawing_no, 'spool_no' => 'SP-01', 'seq' => 9,
                'joint_type' => 'BW', 'shop_field' => 'Shop', 'status' => 'PLANNED',
                'department_id' => Department::query()->where('code', 'CONS')->value('id'),
            ]);

            $this->getJson("/api/drawings/{$drawing->id}/joint-sheet")->assertOk()->assertJsonCount(1)->assertJsonPath('0.joint_id', $legacy->id);

            $other = Project::create(['name' => 'Other Project', 'job_no' => 'OT'.random_int(1000, 9999)]);
            Drawing::create(['project_id' => $other->id, 'drawing_no' => $drawing->drawing_no, 'department_id' => $drawing->department_id]);
            $this->getJson("/api/drawings/{$drawing->id}/joint-sheet")->assertOk()->assertJsonCount(0);
            $this->getJson("/api/drawings/{$drawing->id}/detail")->assertOk()->assertJsonPath('actual.joints', 0);
        });
    }

    public function test_drawing_totals_follow_saved_joints(): void
    {
        $this->rolledBack(function () {
            $drawing = $this->makeDrawing();
            $drawing->update(['total_spools' => 1, 'total_joints' => 1, 'spool_data' => [['spool_no' => 'SP-01', 'joints_count' => 1]]]);
            $this->actAs('engineer');

            $this->putJson("/api/drawings/{$drawing->id}/joint-sheet", ['joints' => [
                $this->row('SP-01', 'J-01'),
                $this->row('SP-01', 'J-02'),
                $this->row('SP-02', 'J-01', ['dia_inch' => 2]),
            ]])->assertOk();

            $drawing->refresh();
            $this->assertSame([2, 3, 10.0], [(int) $drawing->total_spools, (int) $drawing->total_joints, (float) $drawing->total_dia_inch]);
            $this->assertSame([
                ['spool_no' => 'SP-01', 'joints_count' => 2],
                ['spool_no' => 'SP-02', 'joints_count' => 1],
            ], $drawing->spool_data);
        });
    }

    public function test_flange_and_valve_keep_schedule_and_add_class_from_master(): void
    {
        $this->rolledBack(function () {
            $drawing = $this->makeDrawing();
            SystemParameter::query()->firstOrCreate(['category' => 'flange_class', 'name' => 'Class 150'], ['code' => 'CL150-T', 'is_active' => true]);
            $this->actAs('engineer');
            $url = "/api/drawings/{$drawing->id}/joint-sheet";

            $this->putJson($url, ['joints' => [
                $this->row('SP-01', 'J-01', ['mat_b_item' => 'Flange', 'mat_b_sch' => '40', 'mat_b_class' => 'Class 9999']),
            ]])->assertStatus(422)->assertJsonValidationErrors('joints.0.mat_b_class');

            // Class hanya untuk Flange: Class di item lain dibuang, Schedule tetap.
            $this->putJson($url, ['joints' => [
                $this->row('SP-01', 'J-01', ['mat_a_sch' => '40', 'mat_a_class' => 'Class 150', 'mat_b_item' => 'Flange', 'mat_b_sch' => '40', 'mat_b_class' => 'Class 150']),
            ]])->assertOk()
                ->assertJsonPath('0.mat_b_sch', '40')
                ->assertJsonPath('0.mat_b_class', 'Class 150')
                ->assertJsonPath('0.mat_a_sch', '40')
                ->assertJsonPath('0.mat_a_class', null);

            $this->putJson($url, ['joints' => [
                $this->row('SP-01', 'J-01', ['mat_b_item' => 'Valve', 'mat_b_sch' => '80', 'mat_b_class' => 'Class 150']),
            ]])->assertOk()
                ->assertJsonPath('0.mat_b_sch', '80')
                ->assertJsonPath('0.mat_b_class', 'Class 150');
        });
    }

    public function test_inserted_joints_with_letter_suffix_are_stored_distinctly_and_ordered(): void
    {
        $this->rolledBack(function () {
            $drawing = $this->makeDrawing();
            $this->actAs('engineer');
            $url = "/api/drawings/{$drawing->id}/joint-sheet";

            $res = $this->putJson($url, ['joints' => [
                $this->row('SP-01', 'J-04'),
                $this->row('SP-01', 'J-04B'),
                $this->row('SP-01', 'J-04A'),
                $this->row('SP-01', 'J-05'),
            ]])->assertOk();

            $this->assertSame(['J-04', 'J-04A', 'J-04B', 'J-05'], collect($res->json())->pluck('joint_no')->all());

            $joints = Joint::query()
                ->where('drawing_id', $drawing->id)
                ->orderBy('seq')
                ->orderBy('joint_suffix')
                ->get(['seq', 'joint_suffix']);
            $this->assertCount(4, $joints);
            $this->assertSame([
                [4, ''],
                [4, 'A'],
                [4, 'B'],
                [5, ''],
            ], $joints->map(fn (Joint $j) => [(int) $j->seq, (string) $j->joint_suffix])->all());

            // Duplikasi J-04A pada spool sama ditolak, sedangkan J-04A vs J-04 tetap diizinkan.
            $this->putJson($url, ['joints' => [
                $this->row('SP-01', 'J-04'),
                $this->row('SP-01', 'J-04A'),
                $this->row('SP-01', 'J-04A'),
            ]])->assertStatus(422)->assertJsonValidationErrors('joints.2.joint_no');

            $this->actAs('qaqc');
            $qc = $this->getJson("/api/drawings/{$drawing->id}/qc-sheet")->assertOk();
            $this->assertSame(['J-04', 'J-04A', 'J-04B', 'J-05'], collect($qc->json('rows'))->pluck('joint_no')->all());
        });
    }

    public function test_joint_deletable_flag_reflects_pre_weld_status_and_allows_deleting_fitup_ok(): void
    {
        $this->rolledBack(function () {
            $drawing = $this->makeDrawing();
            $this->actAs('engineer');
            $url = "/api/drawings/{$drawing->id}/joint-sheet";

            $saved = $this->putJson($url, ['joints' => [
                $this->row('SP-01', 'J-01'),
                $this->row('SP-01', 'J-02'),
                $this->row('SP-01', 'J-03'),
            ]])->assertOk()->json();

            Joint::query()->whereKey($saved[0]['joint_id'])->update(['status' => 'FITUP_OK']);
            Joint::query()->whereKey($saved[1]['joint_id'])->update(['status' => 'WELDED', 'welder' => 'W-JS1']);
            Joint::query()->whereKey($saved[2]['joint_id'])->update(['status' => 'WELDED', 'welder' => 'W-JS1']);
            Inspection::create(['joint_id' => $saved[2]['joint_id'], 'kind' => 'VISUAL', 'result' => 'PASS', 'insp_date' => '2026-12-03']);

            $rows = $this->getJson($url)->assertOk()->json();
            $this->assertFalse($rows[0]['joint_locked']);
            $this->assertTrue($rows[0]['joint_deletable']);
            $this->assertFalse($rows[1]['joint_locked']);
            $this->assertFalse($rows[1]['joint_deletable']);
            $this->assertTrue($rows[2]['joint_locked']);
            $this->assertFalse($rows[2]['joint_deletable']);

            // J-01 (FITUP_OK, belum di-weld) bisa dihapus; J-02 (WELDED tanpa inspeksi) tetap ditolak.
            $this->putJson($url, ['joints' => [$rows[1], $rows[2]]])
                ->assertOk()
                ->assertJsonCount(2);
            $this->putJson($url, ['joints' => [$rows[2]]])
                ->assertStatus(422)
                ->assertJsonValidationErrors('joint_no');
        });
    }

    /**
     * @param  array<string, mixed>  $extra
     * @return array<string, mixed>
     */
    private function row(string $spool, string $jointNo, array $extra = []): array
    {
        return array_merge([
            'spool_no' => $spool,
            'joint_no' => $jointNo,
            'location' => 'Shop',
            'joint_type' => 'BW',
            'mat_a_item' => 'Pipe', 'mat_a_spec' => 'ASTM A106 Gr. B', 'mat_a_size' => '4"',
            'mat_b_item' => 'Elbow 90 LR', 'mat_b_spec' => 'ASTM A234 WPB', 'mat_b_size' => '4"',
            'size' => '4"',
            'dia_inch' => 4,
        ], $extra);
    }

    private function makeDrawing(): Drawing
    {
        foreach ([['welder', 'W-JS1'], ['welder', 'W-JS2'], ['welding_process', 'GTAW-JS']] as [$category, $name]) {
            SystemParameter::create(['category' => $category, 'code' => $name, 'name' => $name, 'is_active' => true]);
        }
        $project = Project::create(['name' => 'Joint Sheet Project', 'job_no' => 'JS'.random_int(1000, 9999)]);

        return Drawing::create([
            'project_id' => $project->id,
            'drawing_no' => 'ISO-JS-'.random_int(1000, 9999),
            'line_no' => 'JS-100',
            'department_id' => Department::query()->where('code', 'ENG')->value('id'),
        ]);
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
