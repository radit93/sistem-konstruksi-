<?php

namespace Tests\Unit;

use App\Services\IsometricDetailData;
use PHPUnit\Framework\TestCase;

class IsometricDetailDataTest extends TestCase
{
    public function test_size_schedule_and_class_keep_real_pairs_without_inventing_a_range(): void
    {
        $result = (new IsometricDetailData)->build([
            ['size' => '2"', 'schedule' => '40', 'class' => ''],
            ['size' => '6"', 'schedule' => '80', 'class' => '150'],
            ['size' => '2"', 'schedule' => '40'],
        ], []);
        $this->assertSame(['2"', '6"'], $result['sizes']);
        $this->assertSame(['40', '80'], $result['schedules']);
        $this->assertSame(['150'], $result['classes']);
        $this->assertSame(0, $result['joints']);
    }

    public function test_only_registered_iso_rows_are_counted_once_regardless_of_material_sides_or_status(): void
    {
        $maps = [
            ['spool_no' => 'SP-01', 'dia_inch' => 2, 'mat_a_key' => 'a', 'mat_b_key' => 'b', 'status' => 'WELDED'],
            ['spool_no' => 'SP-01', 'dia_inch' => 6, 'status' => 'PLANNED'],
        ];
        $result = (new IsometricDetailData)->build([], $maps);
        $this->assertSame(2, $result['joints']);
        $this->assertSame(1, $result['spools']);
        $this->assertSame(8.0, $result['dia_inch']);
        array_pop($maps);
        $this->assertSame(1, (new IsometricDetailData)->build([], $maps)['joints']);
    }
}
