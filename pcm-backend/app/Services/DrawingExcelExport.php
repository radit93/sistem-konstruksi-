<?php

namespace App\Services;

use App\Models\Drawing;
use PhpOffice\PhpSpreadsheet\Cell\Coordinate;
use PhpOffice\PhpSpreadsheet\Cell\DataType;
use PhpOffice\PhpSpreadsheet\Shared\Date as ExcelDate;
use PhpOffice\PhpSpreadsheet\Spreadsheet;
use PhpOffice\PhpSpreadsheet\Style\Alignment;
use PhpOffice\PhpSpreadsheet\Style\Border;
use PhpOffice\PhpSpreadsheet\Style\Fill;
use PhpOffice\PhpSpreadsheet\Worksheet\PageSetup;
use PhpOffice\PhpSpreadsheet\Worksheet\Worksheet;
use PhpOffice\PhpSpreadsheet\Writer\Xlsx;

/**
 * Laporan Excel satu isometrik: kop drawing, daftar material (bagian 4), lalu
 * tabel Joint & Welding dengan urutan kolom sama seperti form input.
 */
class DrawingExcelExport
{
    private const HEADER_FILL = 'DBE4F0';

    private const TITLE_FILL = '1E3A8A';

    /**
     * Kolom tabel joint: [judul grup, judul kolom, kunci baris, lebar].
     *
     * @var list<array{0: string|null, 1: string, 2: string, 3: int}>
     */
    private const JOINT_COLUMNS = [
        [null, 'No', '_no', 5],
        [null, 'Spool', 'spool_no', 10],
        [null, 'Joint No', 'joint_no', 10],
        ['Material Item A', 'Item', 'mat_a_item', 14],
        ['Material Item A', 'Spec', 'mat_a_spec', 18],
        ['Material Item A', 'Size', 'mat_a_size', 8],
        ['Material Item A', 'Sch', 'mat_a_sch', 9],
        ['Material Item B', 'Item', 'mat_b_item', 14],
        ['Material Item B', 'Spec', 'mat_b_spec', 18],
        ['Material Item B', 'Size', 'mat_b_size', 8],
        ['Material Item B', 'Sch', 'mat_b_sch', 9],
        [null, 'Fit Up Date', 'fit_date', 12],
        [null, 'Welding Joint', 'location', 10],
        [null, 'Type', 'joint_type', 7],
        [null, 'Method', 'welding_process', 11],
        [null, 'Welder Stamp', 'welder', 12],
        [null, 'Welding Date', 'weld_date', 12],
        [null, 'Status', 'joint_status', 12],
    ];

    /**
     * Isi file .xlsx sebagai string biner.
     *
     * @param  list<array<string, mixed>>  $joints  baris joint sheet, sudah urut spool lalu nomor joint
     */
    public function build(Drawing $drawing, array $joints): string
    {
        $spreadsheet = new Spreadsheet;
        $spreadsheet->getDefaultStyle()->getFont()->setName('Calibri')->setSize(10);
        $sheet = $spreadsheet->getActiveSheet();
        $sheet->setTitle($this->sheetTitle((string) $drawing->drawing_no));
        $lastColumn = Coordinate::stringFromColumnIndex(count(self::JOINT_COLUMNS));

        $row = $this->writeHeader($sheet, $drawing, $lastColumn);
        $row = $this->writeMaterials($sheet, $drawing, $row + 1);
        $this->writeJoints($sheet, $joints, $row + 1, $lastColumn);

        foreach (self::JOINT_COLUMNS as $index => $column) {
            $sheet->getColumnDimensionByColumn($index + 1)->setWidth($column[3]);
        }

        $sheet->getPageSetup()
            ->setOrientation(PageSetup::ORIENTATION_LANDSCAPE)
            ->setPaperSize(PageSetup::PAPERSIZE_A4)
            ->setFitToWidth(1)
            ->setFitToHeight(0);
        $sheet->getPageMargins()->setLeft(0.4)->setRight(0.4)->setTop(0.5)->setBottom(0.5);
        $sheet->setSelectedCell('A1');

        ob_start();
        (new Xlsx($spreadsheet))->save('php://output');

        return (string) ob_get_clean();
    }

    public function fileName(Drawing $drawing): string
    {
        $safe = preg_replace('/[^A-Za-z0-9._-]+/', '_', (string) $drawing->drawing_no) ?: 'drawing';

        return "Isometrik_{$safe}_Rev{$drawing->rev}.xlsx";
    }

    private function writeHeader(Worksheet $sheet, Drawing $drawing, string $lastColumn): int
    {
        $sheet->setCellValue('A1', 'LAPORAN ISOMETRIK — JOINT & WELDING');
        $sheet->mergeCells("A1:{$lastColumn}1");
        $sheet->getStyle('A1')->getFont()->setBold(true)->setSize(13)->getColor()->setRGB('FFFFFF');
        $sheet->getStyle("A1:{$lastColumn}1")->getFill()->setFillType(Fill::FILL_SOLID)->getStartColor()->setRGB(self::TITLE_FILL);
        $sheet->getRowDimension(1)->setRowHeight(22);

        $project = $drawing->project;
        $fields = [
            ['Project', trim(($project?->job_no ? $project->job_no.' — ' : '').($project?->name ?? '')), 'Line Service', $drawing->line_service],
            ['Drawing No', $drawing->drawing_no, 'Line Number', $drawing->line_no],
            ['Judul', $drawing->title, 'Plant Area', $drawing->area],
            ['Revisi', 'Rev '.$drawing->rev, 'Distribusi', $drawing->distributed_to],
            ['Sheet', $drawing->sheet, 'Tanggal Export', now()->format('d/m/Y H:i')],
        ];

        $row = 3;
        foreach ($fields as [$labelLeft, $valueLeft, $labelRight, $valueRight]) {
            $sheet->setCellValue("A{$row}", $labelLeft);
            $sheet->mergeCells("A{$row}:B{$row}");
            $sheet->setCellValueExplicit("C{$row}", (string) ($valueLeft ?? '-') ?: '-', DataType::TYPE_STRING);
            $sheet->mergeCells("C{$row}:H{$row}");
            $sheet->setCellValue("I{$row}", $labelRight);
            $sheet->mergeCells("I{$row}:K{$row}");
            $sheet->setCellValueExplicit("L{$row}", (string) ($valueRight ?? '-') ?: '-', DataType::TYPE_STRING);
            $sheet->mergeCells("L{$row}:{$lastColumn}{$row}");
            $sheet->getStyle("A{$row}")->getFont()->setBold(true);
            $sheet->getStyle("I{$row}")->getFont()->setBold(true);
            $row++;
        }
        $this->box($sheet, "A3:{$lastColumn}".($row - 1));

        return $row;
    }

    private function writeMaterials(Worksheet $sheet, Drawing $drawing, int $row): int
    {
        $sheet->setCellValue("A{$row}", 'DAFTAR MATERIAL (FIT-UP SPECS)');
        $sheet->getStyle("A{$row}")->getFont()->setBold(true)->setSize(11);
        $row++;

        $headerRow = $row;
        $headers = [['A', 'A', 'No'], ['B', 'D', 'Jenis Komponen'], ['E', 'H', 'Material Specification'], ['I', 'J', 'Size (NPS)'], ['K', 'L', 'Schedule']];
        foreach ($headers as [$from, $to, $label]) {
            $sheet->setCellValue("{$from}{$row}", $label);
            if ($from !== $to) {
                $sheet->mergeCells("{$from}{$row}:{$to}{$row}");
            }
        }
        $this->headerStyle($sheet, "A{$row}:L{$row}");
        $row++;

        $specs = array_values(array_filter((array) ($drawing->fitup_specs ?? []), 'is_array'));
        if ($specs === []) {
            $sheet->setCellValue("A{$row}", 'Belum ada material.');
            $sheet->mergeCells("A{$row}:L{$row}");
            $sheet->getStyle("A{$row}")->getFont()->setItalic(true);
            $row++;
        }
        foreach ($specs as $index => $spec) {
            $values = [['A', 'A', $index + 1], ['B', 'D', $spec['component_type'] ?? ''], ['E', 'H', $spec['material_spec'] ?? ''], ['I', 'J', $spec['size'] ?? ''], ['K', 'L', $spec['schedule'] ?? '']];
            foreach ($values as [$from, $to, $value]) {
                if (is_int($value)) {
                    $sheet->setCellValue("{$from}{$row}", $value);

                    continue;
                }
                $sheet->setCellValueExplicit("{$from}{$row}", (string) ($value === '' ? '-' : $value), DataType::TYPE_STRING);
                if ($from !== $to) {
                    $sheet->mergeCells("{$from}{$row}:{$to}{$row}");
                }
            }
            $row++;
        }
        $this->box($sheet, "A{$headerRow}:L".($row - 1));
        $sheet->getStyle("A{$headerRow}:A".($row - 1))->getAlignment()->setHorizontal(Alignment::HORIZONTAL_CENTER);
        $sheet->getStyle("I{$headerRow}:L".($row - 1))->getAlignment()->setHorizontal(Alignment::HORIZONTAL_CENTER);

        return $row;
    }

    /**
     * @param  list<array<string, mixed>>  $joints
     */
    private function writeJoints(Worksheet $sheet, array $joints, int $row, string $lastColumn): void
    {
        $sheet->setCellValue("A{$row}", 'JOINT & WELDING ('.count($joints).' joint)');
        $sheet->getStyle("A{$row}")->getFont()->setBold(true)->setSize(11);
        $row++;

        // Dua baris judul: grup "Material Item A/B" di atas, nama kolom di bawah.
        $groupRow = $row;
        $columnRow = $row + 1;
        $groupStart = [];
        foreach (self::JOINT_COLUMNS as $index => [$group, $label]) {
            $letter = Coordinate::stringFromColumnIndex($index + 1);
            if ($group === null) {
                $sheet->setCellValue("{$letter}{$groupRow}", $label);
                $sheet->mergeCells("{$letter}{$groupRow}:{$letter}{$columnRow}");

                continue;
            }
            $sheet->setCellValue("{$letter}{$columnRow}", $label);
            $groupStart[$group] ??= $letter;
            $sheet->setCellValue("{$groupStart[$group]}{$groupRow}", $group);
            $sheet->mergeCells("{$groupStart[$group]}{$groupRow}:{$letter}{$groupRow}");
        }
        $this->headerStyle($sheet, "A{$groupRow}:{$lastColumn}{$columnRow}");
        $sheet->freezePane('D'.($columnRow + 1));
        $sheet->getPageSetup()->setRowsToRepeatAtTopByStartAndEnd($groupRow, $columnRow);

        $row = $columnRow + 1;
        $firstDataRow = $row;
        if ($joints === []) {
            $sheet->setCellValue("A{$row}", 'Belum ada joint.');
            $sheet->mergeCells("A{$row}:{$lastColumn}{$row}");
            $sheet->getStyle("A{$row}")->getFont()->setItalic(true);
            $row++;
        }

        $previousSpool = null;
        foreach ($joints as $number => $joint) {
            foreach (self::JOINT_COLUMNS as $index => [, , $key]) {
                $letter = Coordinate::stringFromColumnIndex($index + 1);
                $cell = "{$letter}{$row}";
                $value = $key === '_no' ? $number + 1 : ($joint[$key] ?? null);

                if (in_array($key, ['fit_date', 'weld_date'], true) && $value) {
                    $sheet->setCellValue($cell, ExcelDate::PHPToExcel(new \DateTimeImmutable((string) $value)));
                    $sheet->getStyle($cell)->getNumberFormat()->setFormatCode('dd/mm/yyyy');
                } elseif ($key === '_no') {
                    $sheet->setCellValue($cell, $value);
                } else {
                    $sheet->setCellValueExplicit($cell, (string) ($value ?? ''), DataType::TYPE_STRING);
                }
            }
            // Garis pemisah tebal antar spool supaya pengelompokan mudah dibaca.
            if ($previousSpool !== null && $previousSpool !== ($joint['spool_no'] ?? null)) {
                $sheet->getStyle("A{$row}:{$lastColumn}{$row}")->getBorders()->getTop()->setBorderStyle(Border::BORDER_MEDIUM);
            }
            $previousSpool = $joint['spool_no'] ?? null;
            if ($number % 2 === 1) {
                $sheet->getStyle("A{$row}:{$lastColumn}{$row}")->getFill()->setFillType(Fill::FILL_SOLID)->getStartColor()->setRGB('F5F7FA');
            }
            $row++;
        }

        $lastRow = max($row - 1, $firstDataRow);
        $this->box($sheet, "A{$groupRow}:{$lastColumn}{$lastRow}");
        $sheet->getStyle("A{$firstDataRow}:{$lastColumn}{$lastRow}")->getAlignment()->setVertical(Alignment::VERTICAL_CENTER);
        foreach (['A', 'B', 'C', 'F', 'G', 'J', 'K', 'L', 'M', 'N', 'O', 'P', 'Q', 'R'] as $letter) {
            $sheet->getStyle("{$letter}{$firstDataRow}:{$letter}{$lastRow}")->getAlignment()->setHorizontal(Alignment::HORIZONTAL_CENTER);
        }
    }

    private function headerStyle(Worksheet $sheet, string $range): void
    {
        $style = $sheet->getStyle($range);
        $style->getFont()->setBold(true);
        $style->getFill()->setFillType(Fill::FILL_SOLID)->getStartColor()->setRGB(self::HEADER_FILL);
        $style->getAlignment()->setHorizontal(Alignment::HORIZONTAL_CENTER)->setVertical(Alignment::VERTICAL_CENTER)->setWrapText(true);
    }

    private function box(Worksheet $sheet, string $range): void
    {
        $sheet->getStyle($range)->getBorders()->getAllBorders()->setBorderStyle(Border::BORDER_THIN)->getColor()->setRGB('9AA5B1');
    }

    /** Nama sheet Excel maksimal 31 karakter tanpa karakter terlarang. */
    private function sheetTitle(string $drawingNo): string
    {
        $title = trim(str_replace(['\\', '/', '?', '*', '[', ']', ':'], '-', $drawingNo));

        return mb_substr($title !== '' ? $title : 'Isometrik', 0, 31);
    }
}
