<?php

namespace Tests\Feature;

use App\Models\Department;
use App\Models\Drawing;
use App\Models\Joint;
use App\Models\Project;
use App\Models\SystemParameter;
use App\Models\User;
use App\Models\WeldingMap;
use Illuminate\Support\Facades\DB;
use Tests\TestCase;

/**
 * Lembar QC per isometrik: GET/PUT /api/drawings/{id}/qc-sheet.
 * QC memeriksa sebelum las (welder, welding type, method), Fabrication mengelas,
 * lalu QC mengisi Visual dan NDT (RT/MT/PT/UT/PMI).
 */
class QcSheetTest extends TestCase
{
    public function test_qc_approves_before_welding_and_owns_welder_and_method(): void
    {
        $this->rolledBack(function () {
            [$drawing, $joint] = $this->makeJoint();
            $this->actAs('qaqc');
            $url = "/api/drawings/{$drawing->id}/qc-sheet";

            $this->getJson($url)->assertOk()
                ->assertJsonPath('rows.0.stage', 'pre')
                ->assertJsonPath('rows.0.joint_no', 'J-03')
                ->assertJsonPath('rows.0.material_b.class', 'Class 150');

            // Welder harus terdaftar di master.
            $this->putJson($url, ['rows' => [['joint_id' => $joint->id, 'pre' => $this->pre(['welder' => 'W-ASAL'])]]])
                ->assertStatus(422)->assertJsonValidationErrors('rows.0.pre.welder');
            // Welder & Method wajib saat disetujui.
            $this->putJson($url, ['rows' => [['joint_id' => $joint->id, 'pre' => $this->pre(['welder' => null])]]])
                ->assertStatus(422)->assertJsonValidationErrors('rows.0.pre.welder');
            // Tolak wajib alasan, status tetap.
            $this->putJson($url, ['rows' => [['joint_id' => $joint->id, 'pre' => $this->pre(['decision' => 'REJECTED'])]]])
                ->assertStatus(422)->assertJsonValidationErrors('rows.0.pre.note');

            // QC langsung memeriksa joint PLANNED; tanggal periksa jadi Fit Up Date.
            $this->putJson($url, ['rows' => [['joint_id' => $joint->id, 'pre' => $this->pre(['joint_type' => 'SW'])]]])
                ->assertOk()
                ->assertJsonPath('rows.0.stage', 'weld')
                ->assertJsonPath('rows.0.welder', 'W-QC1')
                ->assertJsonPath('rows.0.fit_date', '2026-12-10');
            $joint->refresh();
            $this->assertSame(['FITUP_OK', 'SW', 'GTAW-QC', 'APPROVED'], [$joint->status, $joint->joint_type, $joint->welding_process, $joint->fitup_qc_status]);
            $this->assertSame('SW', WeldingMap::query()->where('drawing_id', $drawing->id)->value('joint_type'));

            // Fabrication tidak bisa mengganti welder / method, tapi bisa mengelas.
            $this->actAs('fabrication');
            $this->putJson("/api/joints/{$joint->id}", ['welder' => 'W-QC2'])
                ->assertStatus(422)->assertJsonValidationErrors('welder');
            $this->putJson("/api/joints/{$joint->id}", ['welding_process' => 'SMAW'])
                ->assertStatus(422)->assertJsonValidationErrors('welding_process');
            $this->putJson("/api/joints/{$joint->id}", ['status' => 'WELDED', 'weld_date' => '2026-12-11', 'welder' => 'W-QC1'])
                ->assertOk();

            // Role tanpa inspection.write tidak bisa menyimpan lembar QC.
            $this->putJson($url, ['rows' => [['joint_id' => $joint->id, 'pre' => $this->pre()]]])->assertForbidden();
        });
    }

    public function test_qc_sets_the_wps_in_initial_check(): void
    {
        $this->rolledBack(function () {
            [$drawing, $joint] = $this->makeJoint();
            SystemParameter::create(['category' => 'wps', 'code' => 'WPS-QC1', 'name' => 'WPS-QC1', 'is_active' => true]);
            $joint->update(['wps' => 'WPS-LAMA']);
            $this->actAs('qaqc');
            $url = "/api/drawings/{$drawing->id}/qc-sheet";

            // WPS harus terdaftar di WPS List.
            $this->putJson($url, ['rows' => [['joint_id' => $joint->id, 'pre' => $this->pre(['wps' => 'WPS-ASAL'])]]])
                ->assertStatus(422)->assertJsonValidationErrors('rows.0.pre.wps');

            // Tanpa kunci wps (klien lama), WPS yang sudah ada tidak dikosongkan.
            $this->putJson($url, ['rows' => [['joint_id' => $joint->id, 'pre' => $this->pre(['decision' => 'REJECTED', 'note' => 'Bevel'])]]])
                ->assertOk()->assertJsonPath('rows.0.wps', 'WPS-LAMA');

            $this->putJson($url, ['rows' => [['joint_id' => $joint->id, 'pre' => $this->pre(['wps' => 'WPS-QC1'])]]])
                ->assertOk()
                ->assertJsonPath('rows.0.stage', 'weld')
                ->assertJsonPath('rows.0.wps', 'WPS-QC1');
            $this->assertSame('WPS-QC1', $joint->fresh()->wps);
        });
    }

    public function test_qc_records_visual_and_ndt_after_welding(): void
    {
        $this->rolledBack(function () {
            [$drawing, $joint] = $this->makeJoint();
            $joint->update(['status' => 'WELDED', 'welder' => 'W-QC1', 'fit_date' => '2026-12-10', 'weld_date' => '2026-12-11', 'ndt_selected' => true]);
            $this->actAs('qaqc');
            $url = "/api/drawings/{$drawing->id}/qc-sheet";

            $this->getJson($url)->assertOk()->assertJsonPath('rows.0.stage', 'post');

            // NDT sebelum visual ditolak, seluruh simpan batal.
            $this->putJson($url, ['rows' => [['joint_id' => $joint->id, 'ndt' => [$this->inspection(['kind' => 'MT'])]]]])
                ->assertStatus(422)->assertJsonValidationErrors('rows.0.joint_id');
            $this->putJson($url, ['rows' => [['joint_id' => $joint->id, 'visual' => $this->inspection(['inspector' => 'BUKAN-QC'])]]])
                ->assertStatus(422)->assertJsonValidationErrors('rows.0.visual.inspector');

            // Jenis yang sama dua kali dalam satu baris ditolak.
            $this->putJson($url, ['rows' => [['joint_id' => $joint->id, 'visual' => $this->inspection(), 'ndt' => [
                $this->inspection(['kind' => 'MT']), $this->inspection(['kind' => 'MT']),
            ]]]])->assertStatus(422)->assertJsonValidationErrors('rows.0.ndt.0.kind');

            // Visual, MT, dan PMI dalam satu simpan: tiap jenis punya kolom & nomor laporan sendiri, joint NDT_OK.
            $this->putJson($url, ['rows' => [[
                'joint_id' => $joint->id,
                'visual' => $this->inspection(),
                'ndt' => [
                    $this->inspection(['kind' => 'PMI', 'date' => '2026-12-14']),
                    $this->inspection(['kind' => 'MT', 'date' => '2026-12-13']),
                ],
            ]]])->assertOk()
                ->assertJsonPath('rows.0.stage', 'done')
                ->assertJsonPath('rows.0.visual.result', 'PASS')
                ->assertJsonPath('rows.0.ndt_tests.MT.date', '2026-12-13')
                ->assertJsonPath('rows.0.ndt_tests.MT.inspector', 'QC-SHEET')
                ->assertJsonPath('rows.0.ndt_tests.PMI.result', 'PASS')
                ->assertJsonPath('rows.0.ndt_tests.RT', null);
            $joint->refresh();
            $this->assertSame('NDT_OK', $joint->status);
            $this->assertStringContainsString('-J03-MT-01', (string) $joint->inspections()->where('kind', 'MT')->value('report_no'));
        });
    }

    public function test_reject_after_welding_sends_joint_to_repair(): void
    {
        $this->rolledBack(function () {
            [$drawing, $joint] = $this->makeJoint();
            $joint->update(['status' => 'WELDED', 'welder' => 'W-QC1', 'fit_date' => '2026-12-10', 'weld_date' => '2026-12-11']);
            $this->actAs('qaqc');

            $this->putJson("/api/drawings/{$drawing->id}/qc-sheet", ['rows' => [[
                'joint_id' => $joint->id,
                'visual' => $this->inspection(['result' => 'FAIL']),
            ]]])->assertOk()->assertJsonPath('rows.0.stage', 'repair');
            $this->assertSame('REPAIR', $joint->fresh()->status);
        });
    }

    public function test_qc_sheet_rows_follow_the_engineering_form_order(): void
    {
        $this->rolledBack(function () {
            [$drawing] = $this->makeJoint();
            $this->putJson("/api/drawings/{$drawing->id}/joint-sheet", ['joints' => [
                $this->sheetJoint(['spool_no' => 'SP-02', 'joint_no' => 'J-01']),
                $this->sheetJoint(['spool_no' => 'SP-01', 'joint_no' => 'J-02']),
                $this->sheetJoint(['spool_no' => 'SP-01', 'joint_no' => 'J-03']),
            ]])->assertOk();
            $formOrder = collect($this->getJson("/api/drawings/{$drawing->id}/joint-sheet")->assertOk()->json())
                ->map(fn (array $row) => $row['spool_no'].' '.$row['joint_no'])->all();

            $this->actAs('qaqc');
            $qcOrder = collect($this->getJson("/api/drawings/{$drawing->id}/qc-sheet")->assertOk()->json('rows'))
                ->map(fn (array $row) => $row['spool_no'].' '.$row['joint_no'])->all();

            $this->assertSame(['SP-01 J-02', 'SP-01 J-03', 'SP-02 J-01'], $formOrder);
            $this->assertSame($formOrder, $qcOrder);
        });
    }

    /**
     * @param  array<string, mixed>  $extra
     * @return array<string, mixed>
     */
    private function sheetJoint(array $extra = []): array
    {
        return array_merge([
            'spool_no' => 'SP-01', 'joint_no' => 'J-03', 'location' => 'Shop', 'joint_type' => 'BW',
            'mat_a_item' => 'Pipe', 'mat_a_spec' => 'ASTM A106 Gr. B', 'mat_a_size' => '4"', 'mat_a_sch' => '40',
            'mat_b_item' => 'Flange', 'mat_b_spec' => 'ASTM A105', 'mat_b_size' => '4"', 'mat_b_sch' => '40', 'mat_b_class' => 'Class 150',
            'size' => '4"', 'dia_inch' => 4,
        ], $extra);
    }

    /**
     * @param  array<string, mixed>  $extra
     * @return array<string, mixed>
     */
    private function pre(array $extra = []): array
    {
        return array_merge([
            'decision' => 'APPROVED', 'joint_type' => 'BW', 'welder' => 'W-QC1', 'welding_process' => 'GTAW-QC',
            'inspector' => 'QC-SHEET', 'date' => '2026-12-10', 'note' => null,
        ], $extra);
    }

    /**
     * @param  array<string, mixed>  $extra
     * @return array<string, mixed>
     */
    private function inspection(array $extra = []): array
    {
        return array_merge(['result' => 'PASS', 'date' => '2026-12-12', 'inspector' => 'QC-SHEET'], $extra);
    }

    /**
     * @return array{0: Drawing, 1: Joint}
     */
    private function makeJoint(): array
    {
        foreach ([['welder', 'W-QC1'], ['welder', 'W-QC2'], ['welding_process', 'GTAW-QC'], ['qc_inspector', 'QC-SHEET']] as [$category, $name]) {
            SystemParameter::create(['category' => $category, 'code' => $name, 'name' => $name, 'is_active' => true]);
        }
        SystemParameter::query()->firstOrCreate(['category' => 'flange_class', 'name' => 'Class 150'], ['code' => 'CL150-Q', 'is_active' => true]);
        $project = Project::create(['name' => 'QC Sheet Project', 'job_no' => 'QS'.random_int(1000, 9999)]);
        $drawing = Drawing::create([
            'project_id' => $project->id,
            'drawing_no' => 'ISO-QS-'.random_int(1000, 9999),
            'line_no' => 'QS-100',
            'department_id' => Department::query()->where('code', 'ENG')->value('id'),
        ]);

        $this->actAs('engineer');
        $this->putJson("/api/drawings/{$drawing->id}/joint-sheet", ['joints' => [$this->sheetJoint()]])->assertOk();

        return [$drawing, Joint::query()->where('drawing_no', $drawing->drawing_no)->sole()];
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
