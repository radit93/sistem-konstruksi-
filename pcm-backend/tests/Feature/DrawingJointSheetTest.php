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
    public function test_engineer_saves_joints_and_welding_waits_for_fitup_approval(): void
    {
        $this->rolledBack(function () {
            $drawing = $this->makeDrawing();
            $this->actAs('engineer');
            $url = "/api/drawings/{$drawing->id}/joint-sheet";

            // D-9 (b): Welder & Welding Date ditolak sebelum QA/QC menyetujui fit-up.
            $this->putJson($url, ['joints' => [
                $this->row('SP-01', 'J-01', ['fit_date' => '2026-12-01', 'weld_date' => '2026-12-02', 'welder' => 'W-JS1']),
            ]])->assertStatus(422)->assertJsonValidationErrors('joints.0.welder');

            $this->putJson($url, ['joints' => [
                $this->row('SP-01', 'J-01', ['fit_date' => '2026-12-01', 'welding_process' => 'GTAW-JS']),
                $this->row('SP-01', 'J-02'),
            ]])->assertOk()->assertJsonCount(2)
                ->assertJsonPath('0.joint_no', 'J-01')
                ->assertJsonPath('0.fit_date', '2026-12-01')
                ->assertJsonPath('0.fitup_approved', false)
                ->assertJsonPath('1.welder', null);

            $joint = Joint::query()->where('drawing_no', $drawing->drawing_no)->where('seq', 1)->sole();
            $this->assertSame(['Shop', 'SHOP_WELD'], [$joint->shop_field, $joint->erection_type]);
            $this->assertSame(['PLANNED', 'GTAW-JS', 'Pipe', 'Elbow 90 LR'], [
                $joint->status, $joint->welding_process, $joint->item_a, $joint->item_b,
            ]);

            // Setelah fit-up disetujui, welder dan tanggal las boleh diisi; J-02 dibuang.
            $joint->update(['status' => 'FITUP_OK']);
            $rows = $this->getJson($url)->assertOk()->assertJsonPath('0.fitup_approved', true)->json();
            $this->putJson($url, ['joints' => [
                array_merge($rows[0], ['welder' => 'W-JS1', 'weld_date' => '2026-12-05']),
            ]])->assertOk()->assertJsonCount(1)
                ->assertJsonPath('0.welder', 'W-JS1')
                ->assertJsonPath('0.weld_date', '2026-12-05');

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
                $this->row('SP-01', 'J-02', ['location' => 'Field', 'fit_date' => '2026-12-01']),
            ]])->assertOk();
            Joint::query()->where('drawing_no', $drawing->drawing_no)->where('spool_no', 'SP-01')->where('seq', 2)
                ->update(['status' => 'WELDED', 'weld_date' => '2026-12-03', 'welder' => 'W-JS1']);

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

            $this->putJson($url, ['joints' => [
                $this->row('SP-01', 'J-01'),
                $this->row('SP-01', 'J-02', ['welder' => 'TIDAK-TERDAFTAR']),
            ]])->assertStatus(422)->assertJsonValidationErrors('joints.1.welder');
            $this->assertSame(0, WeldingMap::query()->where('drawing_id', $drawing->id)->count());

            $this->putJson($url, ['joints' => [$this->row('SP-01', 'J-01'), $this->row('SP-01', 'J-1')]])
                ->assertStatus(422)->assertJsonValidationErrors('joints.1.joint_no');

            $this->putJson($url, ['joints' => [$this->row('SP-01', 'J-01', ['fit_date' => '2026-12-05', 'weld_date' => '2026-12-01'])]])
                ->assertStatus(422)->assertJsonValidationErrors('joints.0.weld_date');

            // Welding Joint (Shop/Field) dan Type wajib dipilih, tidak ditebak server.
            $this->putJson($url, ['joints' => [$this->row('SP-01', 'J-01', ['location' => null, 'joint_type' => null])]])
                ->assertStatus(422)->assertJsonValidationErrors(['joints.0.location', 'joints.0.joint_type']);
        });
    }

    public function test_inspected_joint_keeps_its_welder(): void
    {
        $this->rolledBack(function () {
            $drawing = $this->makeDrawing();
            $this->actAs('engineer');
            $url = "/api/drawings/{$drawing->id}/joint-sheet";
            $saved = $this->putJson($url, ['joints' => [$this->row('SP-01', 'J-01')]])->assertOk()->json();
            Joint::query()->whereKey($saved[0]['joint_id'])->update(['status' => 'WELDED', 'welder' => 'W-JS1']);
            $rows = $this->getJson($url)->assertOk()->json();

            Inspection::create(['joint_id' => $rows[0]['joint_id'], 'kind' => 'VISUAL', 'result' => 'PASS', 'insp_date' => '2026-12-03']);

            $this->putJson($url, ['joints' => [array_merge($rows[0], ['welder' => 'W-JS2'])]])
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
