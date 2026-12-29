<?php

namespace Tests\Feature;

use App\Models\Drawing;
use App\Models\LineService;
use App\Models\Project;
use App\Models\SystemParameter;
use Tests\TestCase;

class DrawingLineServiceTest extends TestCase
{
    private const DRAWING_NO = 'TEST-LS-ISO-SHT1';

    private const LINE_NO = 'TEST-LS-9901';

    protected function tearDown(): void
    {
        Drawing::where('drawing_no', 'like', 'TEST-LS-%')->delete();
        LineService::where('line_no', 'like', 'TEST-LS-%')->delete();
        SystemParameter::where('name', 'like', 'Test LS %')->delete();
        parent::tearDown();
    }

    private function token(string $email = 'engineer@pcm.local'): string
    {
        return $this->postJson('/api/login', ['email' => $email, 'password' => 'pcm123'])
            ->assertOk()->json('token');
    }

    private function saveDrawing(array $extra, string $drawingNo = self::DRAWING_NO)
    {
        return $this->withHeader('Authorization', 'Bearer '.$this->token())
            ->postJson('/api/drawings', array_merge([
                'project_id' => Project::query()->value('id'),
                'drawing_no' => $drawingNo,
                'rev' => '0',
                'status' => 'active',
            ], $extra));
    }

    public function test_manual_line_is_added_to_master_when_drawing_saved(): void
    {
        $this->saveDrawing([
            'line_no' => strtolower(self::LINE_NO),
            'line_service' => 'Cooling Water Return',
            'create_line_service' => '1',
        ])->assertCreated()->assertJsonPath('line_no', self::LINE_NO);

        $line = LineService::where('line_no', self::LINE_NO)->first();
        $this->assertNotNull($line);
        $this->assertSame('Cooling Water Return', $line->service_name);
        $this->assertSame((int) Project::query()->value('id'), (int) $line->project_id);
        $this->assertNotNull($line->department_id);
    }

    public function test_existing_line_is_not_duplicated(): void
    {
        LineService::create([
            'project_id' => Project::query()->value('id'),
            'line_no' => self::LINE_NO,
            'service_name' => 'Lama',
        ]);

        $this->saveDrawing([
            'line_no' => self::LINE_NO,
            'line_service' => 'Baru',
            'create_line_service' => '1',
        ])->assertCreated();

        $this->assertSame(1, LineService::where('line_no', self::LINE_NO)->count());
        $this->assertSame('Lama', LineService::where('line_no', self::LINE_NO)->value('service_name'));
    }

    public function test_new_line_requires_service_name_and_saves_nothing(): void
    {
        $this->saveDrawing([
            'line_no' => self::LINE_NO,
            'line_service' => '  ',
            'create_line_service' => '1',
        ])->assertStatus(422)->assertJsonValidationErrors('line_service');

        $this->assertFalse(Drawing::where('drawing_no', self::DRAWING_NO)->exists());
        $this->assertFalse(LineService::where('line_no', self::LINE_NO)->exists());
    }

    public function test_without_flag_master_is_untouched(): void
    {
        $this->saveDrawing([
            'line_no' => self::LINE_NO,
            'line_service' => 'Cooling Water Return',
        ])->assertCreated();

        $this->assertFalse(LineService::where('line_no', self::LINE_NO)->exists());
    }

    public function test_update_can_add_new_line(): void
    {
        $id = $this->saveDrawing(['line_no' => 'X'])->assertCreated()->json('id');

        $this->withHeader('Authorization', 'Bearer '.$this->token())
            ->putJson("/api/drawings/{$id}", [
                'line_no' => self::LINE_NO,
                'line_service' => 'Instrument Air',
                'create_line_service' => '1',
            ])->assertOk();

        $this->assertSame('Instrument Air', LineService::where('line_no', self::LINE_NO)->value('service_name'));
    }

    public function test_manual_plant_area_and_distribution_target_are_added_to_master(): void
    {
        $this->saveDrawing([
            'area' => '  Test LS Area Baru ',
            'create_plant_area' => '1',
            'distributed_to' => 'Test LS Tujuan',
            'create_distribution_target' => '1',
        ])->assertCreated()->assertJsonPath('area', 'Test LS Area Baru');

        $area = SystemParameter::where('category', 'plant_area')->where('name', 'Test LS Area Baru')->first();
        $this->assertNotNull($area);
        $this->assertSame('TEST_LS_AREA_BARU', $area->code);
        $this->assertTrue($area->is_active);
        $this->assertTrue(SystemParameter::where('category', 'distribution_target')->where('name', 'Test LS Tujuan')->exists());

        // Nama sama (beda huruf besar/kecil) tidak menambah baris baru.
        $this->saveDrawing([
            'area' => 'test ls area baru',
            'create_plant_area' => '1',
        ], 'TEST-LS-ISO-SHT2')->assertCreated();
        $this->assertSame(1, SystemParameter::where('category', 'plant_area')->where('name', 'like', 'Test LS Area%')->count());
    }

    public function test_plant_area_flag_without_value_is_rejected(): void
    {
        $this->saveDrawing(['area' => ' ', 'create_plant_area' => '1'])
            ->assertStatus(422)->assertJsonValidationErrors('area');

        $this->assertFalse(Drawing::where('drawing_no', self::DRAWING_NO)->exists());
    }

    public function test_line_service_accepts_blank_insulation(): void
    {
        $token = $this->token();
        $created = $this->withHeader('Authorization', 'Bearer '.$token)
            ->postJson('/api/line-services', [
                'project_id' => Project::query()->value('id'),
                'line_no' => self::LINE_NO,
                'service_name' => 'Fuel Gas Header',
                'insulation' => '',
                'test_medium' => '',
            ])->assertCreated();

        $id = $created->json('id');
        $this->assertSame('', LineService::whereKey($id)->value('insulation'));

        $this->withHeader('Authorization', 'Bearer '.$token)
            ->putJson("/api/line-services/{$id}", [
                'insulation' => null,
            ])->assertOk();

        $this->assertSame('', LineService::whereKey($id)->value('insulation'));
    }
}
