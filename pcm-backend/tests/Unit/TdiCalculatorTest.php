<?php

namespace Tests\Unit;

use App\Services\TdiCalculator;
use PHPUnit\Framework\TestCase;

class TdiCalculatorTest extends TestCase
{
    public function test_calculates_real_tdi_rules_for_all_material_categories(): void
    {
        $calc = new TdiCalculator;

        $this->assertEquals(8.0, $calc->calculateItem(['category' => 'Elbow Long Radius', 'size' => '4"', 'qty' => 1])['total_di']);
        $this->assertEquals(16.0, $calc->calculateItem(['category' => 'Elbow Short Radius', 'size' => '4"', 'qty' => 2])['total_di']);

        $this->assertEquals(10.0, $calc->calculateItem(['category' => 'Reducer Concentric', 'size' => '6" x 4"', 'qty' => 1])['total_di']);
        $this->assertEquals(20.0, $calc->calculateItem(['category' => 'Reducer Eccentric', 'size' => '6" x 4"', 'qty' => 2])['total_di']);

        $this->assertEquals(18.0, $calc->calculateItem(['category' => 'Tee', 'size' => '6"', 'qty' => 1])['total_di']);
        $this->assertEquals(16.0, $calc->calculateItem(['category' => 'Tee Reducer', 'size' => '6" x 4"', 'qty' => 1])['total_di']);

        $this->assertEquals(8.0, $calc->calculateItem(['category' => 'Flange', 'size' => '4"', 'qty' => 2])['total_di']);
        $this->assertEquals(0.0, $calc->calculateItem(['category' => 'Valve', 'schedule' => 'RF Flanged', 'size' => '4"', 'qty' => 1])['total_di']);
        $this->assertEquals(8.0, $calc->calculateItem(['category' => 'Valve', 'schedule' => 'BW Sch 40', 'size' => '4"', 'qty' => 1])['total_di']);

        $this->assertEquals(2.0, $calc->calculateItem(['category' => 'Weldolet', 'size' => '6" x 2"', 'qty' => 1])['total_di']);
        $this->assertEquals(4.0, $calc->calculateItem(['category' => 'Fitting', 'component_type' => 'Cap', 'size' => '4"', 'qty' => 1])['total_di']);
        $this->assertEquals(4.0, $calc->calculateItem(['category' => 'Fitting', 'component_type' => 'Coupling', 'size' => '2"', 'qty' => 1])['total_di']);

        $this->assertEquals(0.0, $calc->calculateItem(['category' => 'Pipe', 'size' => '4"', 'qty' => 12])['total_di']);
        $this->assertEquals(0.0, $calc->calculateItem(['category' => 'Gasket', 'size' => '4"', 'qty' => 4])['total_di']);
        $this->assertEquals(0.0, $calc->calculateItem(['category' => 'Fastener', 'size' => '3/4"', 'qty' => 16])['total_di']);
        $this->assertEquals(0.0, $calc->calculateItem(['category' => 'Consumable', 'size' => '3.2', 'qty' => 5])['total_di']);
    }

    public function test_parses_fractional_and_mixed_inch_sizes(): void
    {
        $calc = new TdiCalculator;

        $this->assertEqualsWithDelta(0.125, $calc->parseInch('1/8"'), 0.0001);
        $this->assertEqualsWithDelta(1.5, $calc->parseInch('1-1/2"'), 0.0001);
        $this->assertEquals([6.0, 4.0], $calc->parseSizes('6" x 4"'));
        $this->assertEquals([2.5, 1.5], $calc->parseSizes('2-1/2"×1-1/2"'));
    }

    public function test_summarizes_by_drawing_and_sorts_sizes_numerically(): void
    {
        $calc = new TdiCalculator;
        $summary = $calc->summarizeByDrawingAndSize([
            ['drawing_id' => 10, 'iso_drawing_no' => 'ISO-10', 'sheet' => 'Sheet 1', 'line_no' => 'L-1', 'size' => '10"', 'dia_inch' => 10],
            ['drawing_id' => 10, 'iso_drawing_no' => 'ISO-10', 'sheet' => 'Sheet 1', 'line_no' => 'L-1', 'size' => '2"', 'dia_inch' => 2],
            ['drawing_id' => 10, 'iso_drawing_no' => 'ISO-10', 'sheet' => 'Sheet 1', 'line_no' => 'L-1', 'size' => '1/4"', 'dia_inch' => 0.25],
            ['drawing_id' => 10, 'iso_drawing_no' => 'ISO-10', 'sheet' => 'Sheet 1', 'line_no' => 'L-1', 'size' => '2"', 'dia_inch' => 2],
        ]);

        $this->assertCount(1, $summary);
        $this->assertEquals(4, $summary[0]['total_joints']);
        $this->assertEquals(14.25, $summary[0]['total_di']);
        $this->assertSame(['1/4"', '2"', '10"'], array_column($summary[0]['sizes'], 'size'));
        $this->assertSame([0.25, 4.0, 10.0], array_column($summary[0]['sizes'], 'total_di'));
    }

    public function test_calculates_joint_dia_inch_for_reducer_tee_reducer_and_weldolet(): void
    {
        $calc = new TdiCalculator;

        // Reducer 4"x3" + Pipe 4" -> sambungan pada sisi 4" = 4 DI
        $this->assertEquals(4.0, $calc->calculateJointDiaInch([
            'mat_a_item' => 'Reducer Concentric', 'mat_a_size' => '4" x 3"',
            'mat_b_item' => 'Pipe', 'mat_b_size' => '4"',
        ]));

        // Elbow 3" + Reducer 4"x3" -> sambungan pada sisi 3" = 3 DI
        $this->assertEquals(3.0, $calc->calculateJointDiaInch([
            'mat_a_item' => 'Elbow 90 LR', 'mat_a_size' => '3"',
            'mat_b_item' => 'Reducer Concentric', 'mat_b_size' => '4" x 3"',
        ]));

        // Flange 2" + Reducer 3" (ukuran reducer ditulis tunggal) -> ikut sisi flange 2" = 2 DI
        $this->assertEquals(2.0, $calc->calculateJointDiaInch([
            'mat_a_item' => 'Flange SO RF', 'mat_a_size' => '2"',
            'mat_b_item' => 'Reducer Concentric', 'mat_b_size' => '3"',
        ]));

        // Tee Reducer 6"x3" + Pipe 6" -> sambungan run 6" = 6 DI (bukan 2x6+3 = 15 DI)
        $this->assertEquals(6.0, $calc->calculateJointDiaInch([
            'mat_a_item' => 'Pipe', 'mat_a_size' => '6"',
            'mat_b_item' => 'Tee Reducer', 'mat_b_size' => '6" x 3"',
        ]));

        // Tee Reducer 6"x3" + Pipe 3" -> sambungan branch 3" = 3 DI
        $this->assertEquals(3.0, $calc->calculateJointDiaInch([
            'mat_a_item' => 'Tee Reducer', 'mat_a_size' => '6" x 3"',
            'mat_b_item' => 'Pipe', 'mat_b_size' => '3"',
        ]));

        // Weldolet 6" header & 2" branch -> 1 x Branch = 2 DI
        $this->assertEquals(2.0, $calc->calculateJointDiaInch([
            'mat_a_item' => 'Pipe', 'mat_a_size' => '6"',
            'mat_b_item' => 'Weldolet', 'mat_b_size' => '2"',
        ]));

        // Pipe - Elbow 4" -> tetap 4 DI (1x per joint agar tidak double-count)
        $this->assertEquals(4.0, $calc->calculateJointDiaInch([
            'mat_a_item' => 'Pipe', 'mat_a_size' => '4"',
            'mat_b_item' => 'Elbow 90 LR', 'mat_b_size' => '4"',
        ]));

        // Pilihan joint_size eksplisit selalu dipakai 1x NPS tanpa penjumlahan
        $this->assertEquals(3.0, $calc->calculateJointDiaInch([
            'mat_a_item' => 'Tee Reducer', 'mat_a_size' => '6" x 3"',
            'mat_b_item' => 'Pipe', 'mat_b_size' => '6"',
            'joint_size' => '3"',
        ]));
        $this->assertSame(['6"', '3"'], $calc->extractJointNpsOptions([
            'mat_a_size' => '6" x 3"',
            'mat_b_size' => '6"',
        ]));
        $this->assertTrue($calc->needsManualJointSize(['mat_a_size' => '6" x 3"', 'mat_b_size' => '6"']));
        $this->assertTrue($calc->needsManualJointSize(['mat_a_size' => '2"', 'mat_b_size' => '3"']));
        $this->assertFalse($calc->needsManualJointSize(['mat_a_size' => '4"', 'mat_b_size' => '4"']));
    }
}
