<?php

namespace Tests\Feature;

use App\Models\BillOfMaterial;
use App\Models\Department;
use App\Models\DocumentControl;
use App\Models\Drawing;
use App\Models\Joint;
use App\Models\Project;
use App\Models\User;
use App\Models\WeldingMap;
use Illuminate\Http\UploadedFile;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Storage;
use Tests\TestCase;

/**
 * Modal detail isometrik Engineering: GET /api/drawings/{id}/detail
 * mengumpulkan data terkait drawing, dibatasi izin baca tiap bagian.
 */
class DrawingDetailTest extends TestCase
{
    public function test_detail_collects_related_data_and_joint_progress(): void
    {
        $this->rolledBack(function () {
            $drawing = $this->makeDrawing();
            $eng = Department::query()->where('code', 'ENG')->value('id');

            WeldingMap::create([
                'project_id' => $drawing->project_id, 'drawing_id' => $drawing->id, 'line_no' => 'DD-100', 'iso_drawing_no' => $drawing->drawing_no,
                'spool_no' => 'SP-1', 'joint_no' => 'J-01', 'joint_type' => 'BW', 'size' => '4"', 'department_id' => $eng,
            ]);
            BillOfMaterial::create([
                'project_id' => $drawing->project_id, 'drawing_id' => $drawing->id, 'spool_no' => 'SP-1',
                'item_no' => 1, 'component_type' => 'PIPE', 'description' => 'Pipe 4" Sch 40', 'size' => '4"', 'rating_sch' => 'SCH 40', 'material_spec' => 'ASTM A106 Gr. B', 'qty' => 6, 'unit' => 'M', 'department_id' => $eng,
            ]);
            DocumentControl::create([
                'project_id' => $drawing->project_id, 'drawing_id' => $drawing->id, 'document_no' => 'DOC-DD-1',
                'drawing_no' => $drawing->drawing_no, 'title' => 'Isometric DD-100', 'rev_no' => '1', 'status_doc' => 'IFC', 'transmittal_no' => 'TR-1', 'department_id' => $eng,
            ]);
            foreach (['WELDED', 'VISUAL_OK', 'NDT_OK', 'REPAIR', 'PLANNED'] as $seq => $status) {
                $this->makeJoint($drawing, $seq + 1, $status);
            }
            // Joint drawing lain tidak ikut dihitung.
            $this->makeJoint($drawing, 9, 'TESTED', 'ISO-LAIN');

            $this->actAs('manager');
            $this->getJson("/api/drawings/{$drawing->id}/detail")
                ->assertOk()
                ->assertJsonPath('drawing.drawing_no', $drawing->drawing_no)
                ->assertJsonCount(1, 'welding_map')
                ->assertJsonPath('iso_actual.joints', 1)
                ->assertJsonPath('iso_actual.spools', 1)
                ->assertJsonCount(1, 'bom')
                ->assertJsonPath('documents.0.transmittal_no', 'TR-1')
                ->assertJsonCount(5, 'joints')
                ->assertJsonPath('progress', [
                    'total' => 5, 'fitup' => 4, 'welded' => 4, 'visual' => 2,
                    'ndt' => 1, 'ndt_required' => 5, 'tested' => 0, 'repair_open' => 1,
                ]);
        });
    }

    public function test_sections_follow_read_permissions(): void
    {
        $this->rolledBack(function () {
            $drawing = $this->makeDrawing();
            $this->makeJoint($drawing, 1, 'WELDED');

            // Engineer membaca drawing, welding map, BOM, dokumen; bukan joint dan test package.
            $this->actAs('engineer');
            $this->getJson("/api/drawings/{$drawing->id}/detail")
                ->assertOk()
                ->assertJsonPath('joints', null)
                ->assertJsonPath('progress', null)
                ->assertJsonPath('test_packages', null)
                ->assertJsonPath('welding_map', []);

            $this->actAs('hse');
            $this->getJson("/api/drawings/{$drawing->id}/detail")->assertForbidden();
        });
    }

    public function test_upload_keeps_original_file_name_and_ignores_client_value(): void
    {
        Storage::fake('local');

        $this->rolledBack(function () {
            $this->actAs('engineer');
            $projectId = Project::query()->value('id');

            $this->post('/api/drawings', [
                'project_id' => $projectId,
                'drawing_no' => 'DD-UPLOAD-1',
                'file' => UploadedFile::fake()->create('ISO 2428 M15 SHT2.pdf', 10, 'application/pdf'),
            ])->assertCreated()->assertJsonPath('scan_original_name', 'ISO 2428 M15 SHT2.pdf');

            $this->post('/api/drawings', [
                'project_id' => $projectId,
                'drawing_no' => 'DD-UPLOAD-2',
                'scan_original_name' => 'palsu.pdf',
            ])->assertCreated()->assertJsonMissingPath('scan_original_name');
        });
    }

    private function makeDrawing(): Drawing
    {
        $project = Project::create(['name' => 'Drawing Detail Project', 'job_no' => 'DD'.random_int(1000, 9999)]);

        return Drawing::create([
            'project_id' => $project->id,
            'drawing_no' => 'ISO-DD-100',
            'line_no' => 'DD-100',
            'department_id' => Department::query()->where('code', 'ENG')->value('id'),
        ]);
    }

    private function makeJoint(Drawing $drawing, int $seq, string $status, ?string $drawingNo = null): Joint
    {
        return Joint::create([
            'project_id' => $drawing->project_id,
            'drawing_no' => $drawingNo ?? $drawing->drawing_no,
            'line_no' => $drawing->line_no,
            'spool_no' => 'SP-1',
            'seq' => $seq,
            'joint_type' => 'BW',
            'status' => $status,
            'department_id' => Department::query()->where('code', 'CONS')->value('id'),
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
