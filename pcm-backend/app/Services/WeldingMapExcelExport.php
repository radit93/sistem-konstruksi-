<?php

namespace App\Services;

use App\Models\Project;
use Illuminate\Support\Collection;
use PhpOffice\PhpSpreadsheet\Cell\Coordinate;
use PhpOffice\PhpSpreadsheet\Cell\DataType;
use PhpOffice\PhpSpreadsheet\Spreadsheet;
use PhpOffice\PhpSpreadsheet\Style\Fill;
use PhpOffice\PhpSpreadsheet\Worksheet\PageSetup;
use PhpOffice\PhpSpreadsheet\Worksheet\Worksheet;
use PhpOffice\PhpSpreadsheet\Writer\Xlsx;

class WeldingMapExcelExport
{
    public function build(Project $project, Collection $maps): string
    {
        $calculator = app(TdiCalculator::class);
        $book = new Spreadsheet;
        $summary = $book->getActiveSheet()->setTitle('Ringkasan');
        $bySize = $book->createSheet()->setTitle('DI per Ukuran');
        $register = $book->createSheet()->setTitle('Welding Map');
        $materials = $book->createSheet()->setTitle('Material Joint');
        $title = trim(($project->job_no ? 'JOB '.$project->job_no.' | ' : '').$project->name);
        $this->header($summary, $title, ['Drawing No', 'Sheet', 'Line', 'Spool', 'Joint', 'Shop', 'Field', 'Total Dia-Inch']);
        $this->header($bySize, $title, ['Drawing No', 'Sheet', 'Line', 'Ukuran', 'Jumlah Joint', 'Total Dia-Inch']);
        $this->header($register, $title, ['Drawing No', 'Sheet', 'Line', 'Spool', 'Joint', 'Connection', 'Type', 'Ukuran', 'Dia-Inch', 'Shop / Field', 'Length (mm)', 'Thickness / Sch', 'WPS', 'Status']);
        $this->header($materials, $title, ['Drawing No', 'Sheet', 'Spool', 'Joint', 'Sisi', 'Item', 'Material Group', 'Spec', 'Size', 'Schedule', 'Class']);
        $r = 4;
        $m = 4;
        foreach ($maps->groupBy(fn ($map) => $map->drawing_id ? 'id:'.$map->drawing_id : 'legacy:'.$map->iso_drawing_no.'|'.$map->sheet) as $group) {
            $first = $group->first();
            $this->row($summary, $r++, [
                $first->iso_drawing_no, $first->sheet, $first->line_no,
                $group->pluck('spool_no')->filter()->unique()->count(), $group->count(),
                $group->where('location', 'Shop')->count(), $group->where('location', 'Field')->count(),
                round($group->sum('dia_inch'), 2),
            ]);
        }
        $sr = 4;
        foreach ($calculator->summarizeByDrawingAndSize($maps) as $isoGroup) {
            foreach ($isoGroup['sizes'] as $sizeRow) {
                $this->row($bySize, $sr++, [
                    $isoGroup['iso_drawing_no'],
                    $isoGroup['sheet'],
                    $isoGroup['line_no'],
                    $sizeRow['size'],
                    $sizeRow['joints'],
                    (float) $sizeRow['total_di'],
                ]);
            }
        }
        $r = 4;
        foreach ($maps as $map) {
            $this->row($register, $r, [
                $map->iso_drawing_no, $map->sheet, $map->line_no, $map->spool_no, $map->joint_no,
                implode(' - ', array_filter([$map->mat_a_item, $map->mat_b_item])), $map->joint_type,
                $map->size, (float) $map->dia_inch, $map->location,
                $map->length_mm === null ? null : (float) $map->length_mm, $map->thickness,
                $map->current_wps ?? $map->wps_no, $map->current_status,
            ]);
            $register->getRowDimension($r)->setOutlineLevel(1)->setVisible(true);
            $r++;
            foreach (['a' => 'A', 'b' => 'B'] as $side => $label) {
                $this->row($materials, $m++, [$map->iso_drawing_no, $map->sheet, $map->spool_no, $map->joint_no, $label,
                    $map->{"mat_{$side}_item"}, $map->{"mat_{$side}_group"}, $map->{"mat_{$side}_spec"},
                    $map->{"mat_{$side}_size"}, $map->{"mat_{$side}_sch"}, $map->{"mat_{$side}_class"}]);
            }
        }
        foreach ($book->getAllSheets() as $sheet) {
            $last = max(3, $sheet->getHighestRow());
            $end = $sheet->getHighestColumn();
            $sheet->setAutoFilter('A3:'.$end.$last);
            $sheet->freezePane('F4');
            $sheet->getPageSetup()->setOrientation(PageSetup::ORIENTATION_LANDSCAPE)->setFitToWidth(1)->setFitToHeight(0);
            $sheet->getPageSetup()->setRowsToRepeatAtTopByStartAndEnd(1, 3);
            $sheet->getStyle('A3:'.$end.$last)->getAlignment()->setVertical('center')->setWrapText(true);
            $sheet->getStyle('A3:'.$end.$last)->getBorders()->getBottom()->setBorderStyle('hair')->getColor()->setARGB('FFE2E8F0');
        }
        $stream = fopen('php://temp', 'w+b');
        try {
            (new Xlsx($book))->save($stream);
            rewind($stream);

            return stream_get_contents($stream);
        } finally {
            fclose($stream);
            $book->disconnectWorksheets();
        }
    }

    private function header(Worksheet $sheet, string $title, array $columns): void
    {
        $end = Coordinate::stringFromColumnIndex(count($columns));
        $sheet->mergeCells('A1:'.$end.'1');
        $sheet->setCellValueExplicit('A1', $title, DataType::TYPE_STRING);
        $sheet->getStyle('A1:'.$end.'1')->getFill()->setFillType(Fill::FILL_SOLID)->getStartColor()->setARGB('FF1E3A8A');
        $sheet->getStyle('A1')->getFont()->setBold(true)->setSize(14)->getColor()->setARGB('FFFFFFFF');
        $sheet->getRowDimension(1)->setRowHeight(32);
        $this->row($sheet, 3, $columns);
        $sheet->getStyle('A3:'.$end.'3')->getFill()->setFillType(Fill::FILL_SOLID)->getStartColor()->setARGB('FFDBE4F0');
        $sheet->getStyle('A3:'.$end.'3')->getFont()->setBold(true);
        foreach ($columns as $i => $label) {
            $sheet->getColumnDimension(Coordinate::stringFromColumnIndex($i + 1))->setWidth(in_array($label, ['Drawing No', 'Spec', 'Connection', 'Material Group'], true) ? 28 : 16);
        }
    }

    private function row(Worksheet $sheet, int $number, array $values): void
    {
        foreach ($values as $i => $value) {
            $coordinate = Coordinate::stringFromColumnIndex($i + 1).$number;
            if (is_int($value) || is_float($value)) {
                $sheet->setCellValueExplicit($coordinate, $value, DataType::TYPE_NUMERIC);
            } else {
                $sheet->setCellValueExplicit($coordinate, $value === null || $value === '' ? '-' : (string) $value, DataType::TYPE_STRING);
            }
        }
    }
}
