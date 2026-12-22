<?php

namespace App\Services;

use App\Models\Project;
use Illuminate\Support\Collection;
use PhpOffice\PhpSpreadsheet\Cell\Coordinate;
use PhpOffice\PhpSpreadsheet\Cell\DataType;
use PhpOffice\PhpSpreadsheet\Spreadsheet;
use PhpOffice\PhpSpreadsheet\Style\Alignment;
use PhpOffice\PhpSpreadsheet\Style\Border;
use PhpOffice\PhpSpreadsheet\Style\Fill;
use PhpOffice\PhpSpreadsheet\Worksheet\PageSetup;
use PhpOffice\PhpSpreadsheet\Worksheet\Worksheet;
use PhpOffice\PhpSpreadsheet\Writer\Xlsx;

class WeldingMapExcelExport
{
    private const TITLE_FILL = '1E3A8A';

    private const HEADER_FILL = 'DBE4F0';

    private const ZEBRA_FILL = 'F5F7FA';

    private const TOTAL_FILL = 'E2E8F0';

    public function fileName(Project $project): string
    {
        $parts = array_filter([
            $project->job_no ?: $project->code ?: null,
            $project->name ?: null,
        ]);
        $slug = preg_replace('/[^A-Za-z0-9._-]+/', '_', implode('_', $parts)) ?: 'Project';
        $slug = trim($slug, '_');

        return "Laporan_Welding_Map_{$slug}_".now()->format('Ymd').'.xlsx';
    }

    public function build(Project $project, Collection $maps): string
    {
        $calculator = app(TdiCalculator::class);
        $book = new Spreadsheet;
        $book->getDefaultStyle()->getFont()->setName('Calibri')->setSize(10);

        $summary = $book->getActiveSheet()->setTitle('Ringkasan');
        $bySize = $book->createSheet()->setTitle('DI per Ukuran');
        $register = $book->createSheet()->setTitle('Welding Map');
        $materials = $book->createSheet()->setTitle('Material Joint');

        $title = 'LAPORAN WELDING MAP — '.trim(($project->job_no ? 'JOB '.$project->job_no.' | ' : '').$project->name);
        $totalDiAll = round((float) $maps->sum('dia_inch'), 2);
        $metaLine = count($maps).' joint · '.round($totalDiAll, 2).' Total Dia-Inch · Diekspor '.now()->format('d/m/Y H:i');

        $this->header($summary, $title, $metaLine, ['Drawing No', 'Sheet', 'Line', 'Spool', 'Joint', 'Shop', 'Field', 'Total Dia-Inch']);
        $this->header($bySize, $title, $metaLine, ['Drawing No', 'Sheet', 'Line', 'Ukuran', 'Jumlah Joint', 'Total Dia-Inch']);
        $this->header($register, $title, $metaLine, ['Drawing No', 'Sheet', 'Line', 'Spool', 'Joint', 'Connection', 'Type', 'Ukuran', 'Dia-Inch', 'Shop / Field', 'Length (mm)', 'Thickness / Sch', 'WPS', 'Status']);
        $this->header($materials, $title, $metaLine, ['Drawing No', 'Sheet', 'Spool', 'Joint', 'Sisi', 'Item', 'Material Group', 'Spec', 'Size', 'Schedule', 'Class']);

        // Sheet 1: Ringkasan per Isometric
        $r = 4;
        $sumSpools = 0;
        $sumJoints = 0;
        $sumShop = 0;
        $sumField = 0;
        foreach ($maps->groupBy(fn ($map) => $map->drawing_id ? 'id:'.$map->drawing_id : 'legacy:'.$map->iso_drawing_no.'|'.$map->sheet) as $group) {
            $first = $group->first();
            $spools = $group->pluck('spool_no')->filter()->unique()->count();
            $joints = $group->count();
            $shop = $group->where('location', 'Shop')->count();
            $field = $group->where('location', 'Field')->count();
            $sumSpools += $spools;
            $sumJoints += $joints;
            $sumShop += $shop;
            $sumField += $field;

            $this->row($summary, $r, [
                $first->iso_drawing_no, $first->sheet, $first->line_no,
                $spools, $joints, $shop, $field, round((float) $group->sum('dia_inch'), 2),
            ], $r % 2 === 1);
            $r++;
        }
        $this->totalRow($summary, $r, 8, [
            1 => 'TOTAL',
            4 => $sumSpools,
            5 => $sumJoints,
            6 => $sumShop,
            7 => $sumField,
            8 => $totalDiAll,
        ]);

        // Sheet 2: DI per Ukuran per Isometric
        $sr = 4;
        foreach ($calculator->summarizeByDrawingAndSize($maps) as $isoGroup) {
            foreach ($isoGroup['sizes'] as $sizeRow) {
                $this->row($bySize, $sr, [
                    $isoGroup['iso_drawing_no'],
                    $isoGroup['sheet'],
                    $isoGroup['line_no'],
                    $sizeRow['size'],
                    $sizeRow['joints'],
                    (float) $sizeRow['total_di'],
                ], $sr % 2 === 1);
                $sr++;
            }
        }
        $this->totalRow($bySize, $sr, 6, [
            1 => 'TOTAL',
            5 => $maps->count(),
            6 => $totalDiAll,
        ]);

        // Sheet 3: Register Welding Map (dengan kolom Dia-Inch & baris Total Dia-Inch di paling bawah)
        $r = 4;
        $m = 4;
        $previousGroup = null;
        foreach ($maps as $idx => $map) {
            $groupKey = $map->iso_drawing_no.'|'.$map->spool_no;
            $this->row($register, $r, [
                $map->iso_drawing_no, $map->sheet, $map->line_no, $map->spool_no, $map->joint_no,
                implode(' - ', array_filter([$map->mat_a_item, $map->mat_b_item])), $map->joint_type,
                $map->size, (float) $map->dia_inch, $map->location,
                $map->length_mm === null ? null : (float) $map->length_mm, $map->thickness,
                $map->current_wps ?? $map->wps_no, $map->current_status,
            ], $idx % 2 === 1);
            if ($previousGroup !== null && $previousGroup !== $groupKey) {
                $register->getStyle("A{$r}:N{$r}")->getBorders()->getTop()->setBorderStyle(Border::BORDER_MEDIUM);
            }
            $previousGroup = $groupKey;
            $register->getRowDimension($r)->setOutlineLevel(1)->setVisible(true);
            $r++;

            foreach (['a' => 'A', 'b' => 'B'] as $side => $label) {
                $this->row($materials, $m, [
                    $map->iso_drawing_no, $map->sheet, $map->spool_no, $map->joint_no, $label,
                    $map->{"mat_{$side}_item"}, $map->{"mat_{$side}_group"}, $map->{"mat_{$side}_spec"},
                    $map->{"mat_{$side}_size"}, $map->{"mat_{$side}_sch"}, $map->{"mat_{$side}_class"},
                ], $m % 2 === 1);
                $m++;
            }
        }
        $this->totalRow($register, $r, 14, [
            1 => 'TOTAL DIA-INCH',
            5 => $maps->count().' joint',
            9 => $totalDiAll,
        ]);

        // Styling konsisten dengan format Laporan Isometrik
        foreach ($book->getAllSheets() as $sheet) {
            $last = max(4, $sheet->getHighestRow());
            $end = $sheet->getHighestColumn();
            $dataLast = max(3, $sheet->getTitle() === 'Material Joint' ? $last : $last - 1);
            if ($dataLast >= 3) {
                $sheet->setAutoFilter('A3:'.$end.$dataLast);
            }
            $sheet->freezePane('F4');
            $sheet->getPageSetup()
                ->setOrientation(PageSetup::ORIENTATION_LANDSCAPE)
                ->setPaperSize(PageSetup::PAPERSIZE_A4)
                ->setFitToWidth(1)
                ->setFitToHeight(0);
            $sheet->getPageSetup()->setRowsToRepeatAtTopByStartAndEnd(1, 3);
            $sheet->getStyle('A3:'.$end.$last)->getAlignment()->setHorizontal(Alignment::HORIZONTAL_LEFT)->setVertical(Alignment::VERTICAL_CENTER)->setWrapText(true);
            $sheet->getStyle('A3:'.$end.$last)->getBorders()->getAllBorders()->setBorderStyle(Border::BORDER_THIN)->getColor()->setRGB('9AA5B1');
        }

        // Format angka 2 desimal untuk kolom Dia-Inch
        $summary->getStyle('H4:H'.max(4, $summary->getHighestRow()))->getNumberFormat()->setFormatCode('#,##0.00');
        $bySize->getStyle('F4:F'.max(4, $bySize->getHighestRow()))->getNumberFormat()->setFormatCode('#,##0.00');
        $register->getStyle('I4:I'.max(4, $register->getHighestRow()))->getNumberFormat()->setFormatCode('#,##0.00');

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

    private function header(Worksheet $sheet, string $title, string $metaLine, array $columns): void
    {
        $end = Coordinate::stringFromColumnIndex(count($columns));
        $sheet->mergeCells('A1:'.$end.'1');
        $sheet->setCellValueExplicit('A1', $title, DataType::TYPE_STRING);
        $sheet->getStyle('A1:'.$end.'1')->getFill()->setFillType(Fill::FILL_SOLID)->getStartColor()->setRGB(self::TITLE_FILL);
        $sheet->getStyle('A1')->getFont()->setBold(true)->setSize(13)->getColor()->setRGB('FFFFFF');
        $sheet->getRowDimension(1)->setRowHeight(26);

        $sheet->mergeCells('A2:'.$end.'2');
        $sheet->setCellValueExplicit('A2', $metaLine, DataType::TYPE_STRING);
        $sheet->getStyle('A2')->getFont()->setSize(9)->getColor()->setRGB('475569');
        $sheet->getRowDimension(2)->setRowHeight(18);

        $this->row($sheet, 3, $columns, false);
        $sheet->getStyle('A3:'.$end.'3')->getFill()->setFillType(Fill::FILL_SOLID)->getStartColor()->setRGB(self::HEADER_FILL);
        $sheet->getStyle('A3:'.$end.'3')->getFont()->setBold(true);
        $sheet->getStyle('A3:'.$end.'3')->getAlignment()->setHorizontal(Alignment::HORIZONTAL_LEFT);
        $sheet->getRowDimension(3)->setRowHeight(22);

        foreach ($columns as $i => $label) {
            $sheet->getColumnDimension(Coordinate::stringFromColumnIndex($i + 1))->setWidth(in_array($label, ['Drawing No', 'Spec', 'Connection', 'Material Group'], true) ? 28 : 16);
        }
    }

    private function row(Worksheet $sheet, int $number, array $values, bool $zebra = false): void
    {
        foreach ($values as $i => $value) {
            $coordinate = Coordinate::stringFromColumnIndex($i + 1).$number;
            if (is_int($value) || is_float($value)) {
                $sheet->setCellValueExplicit($coordinate, $value, DataType::TYPE_NUMERIC);
            } else {
                $sheet->setCellValueExplicit($coordinate, $value === null || $value === '' ? '-' : (string) $value, DataType::TYPE_STRING);
            }
        }
        if ($zebra) {
            $end = Coordinate::stringFromColumnIndex(count($values));
            $sheet->getStyle("A{$number}:{$end}{$number}")->getFill()->setFillType(Fill::FILL_SOLID)->getStartColor()->setRGB(self::ZEBRA_FILL);
        }
    }

    /**
     * @param  array<int, int|float|string>  $cells  1-based column index => value
     */
    private function totalRow(Worksheet $sheet, int $rowNumber, int $columnCount, array $cells): void
    {
        $end = Coordinate::stringFromColumnIndex($columnCount);
        for ($c = 1; $c <= $columnCount; $c++) {
            $coord = Coordinate::stringFromColumnIndex($c).$rowNumber;
            if (! array_key_exists($c, $cells)) {
                $sheet->setCellValueExplicit($coord, '', DataType::TYPE_STRING);

                continue;
            }
            $val = $cells[$c];
            if (is_int($val) || is_float($val)) {
                $sheet->setCellValueExplicit($coord, $val, DataType::TYPE_NUMERIC);
            } else {
                $sheet->setCellValueExplicit($coord, (string) $val, DataType::TYPE_STRING);
            }
        }
        $range = "A{$rowNumber}:{$end}{$rowNumber}";
        $sheet->getStyle($range)->getFont()->setBold(true);
        $sheet->getStyle($range)->getFill()->setFillType(Fill::FILL_SOLID)->getStartColor()->setRGB(self::TOTAL_FILL);
        $sheet->getStyle($range)->getBorders()->getTop()->setBorderStyle(Border::BORDER_MEDIUM);
        $sheet->getRowDimension($rowNumber)->setRowHeight(22);
    }
}
