<?php

namespace Tests\Unit;

use App\Models\Project;
use App\Models\WeldingMap;
use App\Services\IsometricEngineeringService;
use App\Services\WeldingMapExcelExport;
use PhpOffice\PhpSpreadsheet\IOFactory;
use PHPUnit\Framework\TestCase;

class EngineeringQuantitiesTest extends TestCase
{
    public function test_same_spool_on_two_sheets_is_counted_twice_without_duplicating_joints(): void
    {
        $rows = (new IsometricEngineeringService)->quantities([
            ['drawing_id' => 11, 'spool_no' => 'SP-01', 'location' => 'Shop', 'mat_a_group' => 'Carbon Steel', 'dia_inch' => 4],
            ['drawing_id' => 12, 'spool_no' => 'SP-01', 'location' => 'Shop', 'mat_a_group' => 'Carbon Steel', 'dia_inch' => 6],
        ]);
        $this->assertCount(1, $rows);
        $this->assertSame(2, $rows[0]['spools_count']);
        $this->assertSame(2, $rows[0]['joints_count']);
        $this->assertSame(10.0, $rows[0]['dia_inch_total']);
    }

    public function test_joint_material_descriptions_follow_the_selected_iso_item(): void
    {
        $rows = (new IsometricEngineeringService)->resolveMaterials([
            ['mat_a_key' => 'item-1', 'mat_b_key' => 'item-1', 'mat_a_spec' => 'Client override'],
        ], [['key' => 'item-1', 'component_type' => 'Pipe', 'material_spec' => 'Actual ISO spec', 'size' => '4"']]);
        $this->assertSame('Actual ISO spec', $rows[0]['mat_a_spec']);
        $this->assertSame('Actual ISO spec', $rows[0]['mat_b_spec']);
    }

    public function test_excel_preserves_identifiers_as_text_and_separates_same_number_sheets(): void
    {
        $maps = collect([
            new WeldingMap(['drawing_id' => 11, 'iso_drawing_no' => '=1+2', 'sheet' => '1 of 2', 'spool_no' => 'SP-01', 'joint_no' => 'J-01', 'size' => '4"', 'dia_inch' => 4, 'location' => 'Shop']),
            new WeldingMap(['drawing_id' => 12, 'iso_drawing_no' => '=1+2', 'sheet' => '2 of 2', 'spool_no' => 'SP-01', 'joint_no' => 'J-02', 'size' => '6"', 'dia_inch' => 6, 'location' => 'Field']),
        ]);
        $project = new Project(['job_no' => '0001', 'name' => 'Testing 01']);
        $export = new WeldingMapExcelExport;
        $this->assertMatchesRegularExpression('/^Laporan_Welding_Map_0001_Testing_01_\d{8}\.xlsx$/', $export->fileName($project));

        $bytes = $export->build($project, $maps);
        $path = tempnam(sys_get_temp_dir(), 'wm-test-');
        try {
            file_put_contents($path, $bytes);
            $book = IOFactory::load($path);
            $this->assertSame(['Ringkasan', 'DI per Ukuran', 'Welding Map', 'Material Joint'], $book->getSheetNames());
            $this->assertSame('=1+2', $book->getSheet(2)->getCell('A4')->getValue());
            $this->assertSame('s', $book->getSheet(2)->getCell('A4')->getDataType());
            $this->assertSame('TOTAL DIA-INCH', $book->getSheet(2)->getCell('A6')->getValue());
            $this->assertEquals(10, $book->getSheet(2)->getCell('I6')->getValue());
            $this->assertSame('2 of 2', $book->getSheet(0)->getCell('B5')->getValue());
            $this->assertEquals(6, $book->getSheet(0)->getCell('H5')->getValue());
            $this->assertSame('TOTAL', $book->getSheet(0)->getCell('A6')->getValue());
            $this->assertEquals(10, $book->getSheet(0)->getCell('H6')->getValue());
            $this->assertSame('4"', $book->getSheet(1)->getCell('D4')->getValue());
            $this->assertEquals(4, $book->getSheet(1)->getCell('F4')->getValue());
            $this->assertSame('6"', $book->getSheet(1)->getCell('D5')->getValue());
            $this->assertEquals(6, $book->getSheet(1)->getCell('F5')->getValue());
            $this->assertSame('TOTAL', $book->getSheet(1)->getCell('A6')->getValue());
            $this->assertEquals(10, $book->getSheet(1)->getCell('F6')->getValue());
            $book->disconnectWorksheets();
        } finally {
            unlink($path);
        }
    }
}
