<?php

namespace Tests\Feature;

use App\Models\BillOfMaterial;
use App\Models\Department;
use App\Models\Drawing;
use App\Models\Joint;
use App\Models\Project;
use App\Models\User;
use Illuminate\Support\Facades\DB;
use Tests\TestCase;

/**
 * Nomor drawing boleh sama dalam satu project bila sheet-nya berbeda;
 * joint tiap sheet terpisah lewat drawing_id.
 */
class DrawingSheetTest extends TestCase
{
    public function test_same_drawing_number_is_allowed_only_for_a_different_sheet(): void
    {
        $this->rolledBack(function () {
            $project = $this->makeProject();
            $this->actAs('engineer');
            $post = fn (array $extra) => $this->postJson('/api/drawings', $extra + ['project_id' => $project->id, 'drawing_no' => 'DS-ISO-01']);

            $post(['sheet' => 'Sheet 1 of 2'])->assertCreated();
            $post(['sheet' => 'Sheet 2 of 2'])->assertCreated();

            // "1 of 2" sama dengan "Sheet 1 of 2"; sheet kosong juga tidak boleh dobel.
            $post(['sheet' => '1 of 2'])->assertStatus(422)->assertJsonValidationErrors('drawing_no');
            $post([])->assertCreated();
            $post([])->assertStatus(422)->assertJsonValidationErrors('drawing_no');

            // Mengubah sheet ke sheet yang sudah dipakai ditolak.
            $second = Drawing::query()->where('project_id', $project->id)->where('sheet', 'Sheet 2 of 2')->sole();
            $this->putJson("/api/drawings/{$second->id}", ['sheet' => 'Sheet 1 of 2'])->assertStatus(422)->assertJsonValidationErrors('drawing_no');

            $this->assertSame(3, Drawing::query()->where('project_id', $project->id)->where('drawing_no', 'DS-ISO-01')->count());
        });
    }

    public function test_each_sheet_keeps_its_own_joints(): void
    {
        $this->rolledBack(function () {
            $project = $this->makeProject();
            [$first, $second] = $this->makeSheets($project);
            $this->actAs('engineer');

            foreach ([$first, $second] as $drawing) {
                $this->putJson("/api/drawings/{$drawing->id}/joint-sheet", ['joints' => [$this->row('SP-01', 'J-01')]])
                    ->assertOk()->assertJsonCount(1);
            }

            // SP-01 J-01 ada di kedua sheet, masing-masing menunjuk drawing-nya.
            $joints = Joint::query()->where('project_id', $project->id)->where('drawing_no', 'DS-ISO-02')->orderBy('drawing_id')->get();
            $this->assertSame([$first->id, $second->id], $joints->pluck('drawing_id')->map(fn ($id) => (int) $id)->all());

            // Form tiap sheet hanya membaca joint miliknya.
            $this->getJson("/api/drawings/{$first->id}/joint-sheet")->assertOk()->assertJsonCount(1);
            $this->getJson("/api/drawings/{$second->id}/joint-sheet")->assertOk()->assertJsonCount(1);

            $this->actAs('qaqc');
            $this->getJson("/api/drawings/{$second->id}/qc-sheet")->assertOk()->assertJsonCount(1, 'rows');

            $report = collect($this->getJson("/api/projects/{$project->id}/iso-report")->assertOk()->json('drawings'));
            $this->assertSame([1, 1], $report->pluck('joints_total')->all());
        });
    }

    public function test_new_joint_on_a_shared_number_must_name_its_sheet(): void
    {
        $this->rolledBack(function () {
            $project = $this->makeProject();
            [, $second] = $this->makeSheets($project);
            $this->actAs('fabrication');
            $payload = ['project_id' => $project->id, 'drawing_no' => 'DS-ISO-02', 'spool_no' => 'FW-01', 'seq' => 1,
                'shop_field' => 'Field', 'erection_type' => 'FILL_WELD', 'joint_type' => 'BW'];

            $this->postJson('/api/joints', $payload)->assertStatus(422)->assertJsonValidationErrors('drawing_id');

            $pipe = BillOfMaterial::create([
                'project_id' => $project->id, 'drawing_id' => $second->id, 'spool_no' => 'SP-01', 'item_no' => '1',
                'component_type' => 'Pipe', 'description' => 'Pipe 4" Sch 40', 'size' => '4"', 'rating_sch' => 'Sch 40',
                'material_spec' => 'ASTM A106 Gr. B', 'qty' => 6, 'unit' => 'meter',
                'department_id' => Department::query()->where('code', 'ENG')->value('id'),
            ]);
            $created = $this->postJson('/api/joints', $payload + ['drawing_id' => $second->id, 'bom_a_id' => $pipe->id, 'bom_b_id' => $pipe->id])
                ->assertCreated()->json();
            $this->assertSame($second->id, (int) Joint::query()->findOrFail($created['id'])->drawing_id);
        });
    }

    private function makeProject(): Project
    {
        return Project::create(['name' => 'Drawing Sheet Project', 'job_no' => 'DS'.random_int(1000, 9999)]);
    }

    /**
     * @return array{0: Drawing, 1: Drawing}
     */
    private function makeSheets(Project $project): array
    {
        $eng = Department::query()->where('code', 'ENG')->value('id');
        $make = fn (string $sheet) => Drawing::create([
            'project_id' => $project->id, 'drawing_no' => 'DS-ISO-02', 'sheet' => $sheet, 'line_no' => 'DS-100', 'department_id' => $eng,
        ]);

        return [$make('Sheet 1 of 2'), $make('Sheet 2 of 2')];
    }

    /**
     * @param  array<string, mixed>  $extra
     * @return array<string, mixed>
     */
    private function row(string $spool, string $jointNo, array $extra = []): array
    {
        return array_merge([
            'spool_no' => $spool, 'joint_no' => $jointNo, 'location' => 'Shop', 'joint_type' => 'BW',
            'mat_a_item' => 'Pipe', 'mat_a_spec' => 'ASTM A106 Gr. B', 'mat_a_size' => '4"',
            'mat_b_item' => 'Elbow 90 LR', 'mat_b_spec' => 'ASTM A234 WPB', 'mat_b_size' => '4"',
            'size' => '4"', 'dia_inch' => 4,
        ], $extra);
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
