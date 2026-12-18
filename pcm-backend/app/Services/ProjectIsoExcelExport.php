<?php

namespace App\Services;

use App\Models\Project;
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
 * Excel laporan project per isometrik (bahasa Inggris, satu sheet).
 * Tiga tingkat grup Excel (bisa dibuka/tutup): baris ISO > baris spool > baris joint;
 * tiap baris menulis lengkap Drawing No, Sheet, Line Number (dan spool) miliknya.
 * Kolom PDF di depan berisi link bertanda tangan ke berkas ISO (tanpa login, berbatas waktu).
 */
class ProjectIsoExcelExport
{
    private const HEADER_FILL = 'DBE4F0';

    private const TITLE_FILL = '1E3A8A';

    private const ISO_FILL = 'DCE8FB';

    private const SPOOL_FILL = 'F1F5F9';

    private const LINK_COLOR = '1D4ED8';

    private const MUTED_COLOR = '64748B';

    private const SHEET_TITLE = 'ISO Report';

    /**
     * Kolom laporan: [grup, judul, kunci, lebar min, lebar maks]. Kunci "iso.*" dari data ISO.
     *
     * @var list<array{0: string, 1: string, 2: string, 3: int, 4: int}>
     */
    private const COLUMNS = [
        ['ISO', 'No', '_no', 5, 7],
        ['ISO', 'PDF', '_pdf', 6, 6],
        ['ISO', 'Drawing No', 'iso.drawing_no', 14, 34],
        ['ISO', 'Sheet', 'iso.sheet', 7, 10],
        ['ISO', 'Line Number', 'iso.line_no', 10, 24],
        ['Joint', 'Spool', 'spool_no', 8, 14],
        ['Joint', 'Joint No', 'joint_no', 8, 10],
        ['Joint', 'Connection', 'connection', 18, 32],
        ['Joint', 'Shop / Field', 'location', 7, 9],
        ['Joint', 'Work Type', 'work_type', 8, 12],
        ['Joint', 'Type', 'joint_type', 6, 9],
        ['Joint', 'Dia (inch)', 'dia_inch', 7, 9],
        ['Material A', 'Item', 'mat_a_item', 9, 20],
        ['Material A', 'Spec', 'mat_a_spec', 10, 28],
        ['Material A', 'Size', 'mat_a_size', 6, 9],
        ['Material A', 'Sch', 'mat_a_sch', 6, 9],
        ['Material B', 'Item', 'mat_b_item', 9, 20],
        ['Material B', 'Spec', 'mat_b_spec', 10, 28],
        ['Material B', 'Size', 'mat_b_size', 6, 9],
        ['Material B', 'Sch', 'mat_b_sch', 6, 9],
        ['Welding Procedure', 'WPS', 'wps', 8, 24],
        ['Welding Procedure', 'Method', 'welding_process', 8, 14],
        ['Fit-up', 'Fit-up Date', 'fit_date', 11, 11],
        ['Fit-up', 'QC Fit-up', 'fitup_qc_status', 9, 10],
        ['Fit-up', 'Inspector', 'fitup_inspector', 9, 16],
        ['Fit-up', 'QC Check Date', 'fitup_inspection_date', 11, 11],
        ['Welding', 'Welder', 'welder', 8, 14],
        ['Welding', 'Welding Date', 'weld_date', 11, 11],
        ['Welding', 'Filler', 'filler_material', 8, 16],
        ['Welding', 'Preheat (°C)', 'preheat', 8, 10],
        ['Welding', 'Interpass (°C)', 'interpass_temperature', 9, 11],
        ['Welding', 'Fabrication Remarks', 'construction_remarks', 12, 36],
        ['Visual (VT)', 'Result', 'visual_result', 7, 9],
        ['Visual (VT)', 'Date', 'visual_date', 11, 11],
        ['Visual (VT)', 'Report No', 'visual_report', 10, 22],
        ['NDT', 'Required', 'ndt_required', 8, 9],
        ['RT', 'Result', 'ndt_rt_result', 7, 9],
        ['RT', 'Date', 'ndt_rt_date', 11, 11],
        ['RT', 'Report No', 'ndt_rt_report', 10, 22],
        ['UT', 'Result', 'ndt_ut_result', 7, 9],
        ['UT', 'Date', 'ndt_ut_date', 11, 11],
        ['UT', 'Report No', 'ndt_ut_report', 10, 22],
        ['PT', 'Result', 'ndt_pt_result', 7, 9],
        ['PT', 'Date', 'ndt_pt_date', 11, 11],
        ['PT', 'Report No', 'ndt_pt_report', 10, 22],
        ['MT', 'Result', 'ndt_mt_result', 7, 9],
        ['MT', 'Date', 'ndt_mt_date', 11, 11],
        ['MT', 'Report No', 'ndt_mt_report', 10, 22],
        ['PMI', 'Result', 'ndt_pmi_result', 7, 9],
        ['PMI', 'Date', 'ndt_pmi_date', 11, 11],
        ['PMI', 'Report No', 'ndt_pmi_report', 10, 22],
        ['Repair', 'No', 'repair_no', 7, 10],
        ['Repair', 'Defect', 'repair_defect', 9, 30],
        ['Repair', 'Method', 'repair_method', 8, 20],
        ['Repair', 'Date', 'repair_date', 11, 11],
        ['Repair', 'Status', 'repair_status', 8, 10],
        ['Test Package', 'No', 'test_package', 8, 18],
        ['Test Package', 'Status', 'test_package_status', 8, 14],
        ['Status', 'Joint Status', 'joint_status', 10, 12],
    ];

    private const DATE_KEYS = [
        'fit_date', 'fitup_inspection_date', 'weld_date', 'visual_date',
        'ndt_rt_date', 'ndt_ut_date', 'ndt_pt_date', 'ndt_mt_date', 'ndt_pmi_date', 'repair_date',
    ];

    /** Status joint ditampilkan dalam kata yang mudah dibaca. */
    private const STATUS_LABELS = [
        'PLANNED' => 'Planned', 'RECEIVED' => 'Received', 'ISSUED' => 'Issued', 'FITUP_OK' => 'Fit-up OK',
        'REPAIR' => 'Repair', 'WELDED' => 'Welded', 'VISUAL_OK' => 'Visual OK', 'NDT_OK' => 'NDT OK',
        'TESTED' => 'Tested', 'REINSTATED' => 'Reinstated', 'OPEN' => 'Open', 'CLOSED' => 'Closed',
    ];

    private const QC_LABELS = ['APPROVED' => 'Approved', 'REJECTED' => 'Rejected'];

    /**
     * @param  array{drawings: list<array<string, mixed>>, totals: array<string, int>}  $report
     */
    public function build(Project $project, array $report): string
    {
        $spreadsheet = new Spreadsheet;
        $spreadsheet->getDefaultStyle()->getFont()->setName('Calibri')->setSize(10);

        $sheet = $spreadsheet->getActiveSheet();
        $sheet->setTitle(self::SHEET_TITLE);
        $this->writeSheet($sheet, $project, $report);

        ob_start();
        (new Xlsx($spreadsheet))->save('php://output');

        return (string) ob_get_clean();
    }

    public function fileName(Project $project): string
    {
        $code = preg_replace('/[^A-Za-z0-9._-]+/', '_', (string) ($project->job_no ?: $project->code ?: 'project')) ?: 'project';

        return "ISO_Report_{$code}_".now()->format('Ymd').'.xlsx';
    }

    /**
     * @param  array{drawings: list<array<string, mixed>>, totals: array<string, int>}  $report
     */
    private function writeSheet(Worksheet $sheet, Project $project, array $report): void
    {
        $lastColumn = Coordinate::stringFromColumnIndex(count(self::COLUMNS));
        $this->title($sheet, 'PROJECT ISO REPORT — JOINT DETAIL', $lastColumn);

        $totals = $report['totals'];
        $info = [
            ['Project', trim(($project->job_no ? $project->job_no.' — ' : '').($project->name ?? ''))],
            ['Export Date', now()->format('d/m/Y H:i')],
            ['Total', "{$totals['drawings']} ISO · {$totals['joints']} joints · fit-up OK {$totals['fitup_ok']} · welded {$totals['welded']} · visual OK {$totals['visual_ok']} · NDT OK {$totals['ndt_ok']} · tested {$totals['tested']}"],
            ['QC', "NDT required {$totals['ndt_required']} · fit-up rejected {$totals['fitup_rejected']} · repair {$totals['repair']} (open {$totals['repair_open']})"],
        ];
        $row = 3;
        foreach ($info as [$label, $value]) {
            $sheet->setCellValue("A{$row}", $label);
            $sheet->mergeCells("A{$row}:B{$row}");
            $sheet->setCellValueExplicit("C{$row}", (string) ($value ?: '-'), DataType::TYPE_STRING);
            $sheet->mergeCells("C{$row}:T{$row}");
            $sheet->getStyle("A{$row}")->getFont()->setBold(true);
            $row++;
        }

        $groupRow = $row + 1;
        $headerRow = $groupRow + 1;
        $this->writeHeader($sheet, $groupRow, $headerRow, $lastColumn);

        $row = $headerRow + 1;
        $firstDataRow = $row;
        foreach ($report['drawings'] as $isoIndex => $iso) {
            $isoNumber = $isoIndex + 1;
            $this->writeIsoRow($sheet, $row, $isoNumber, $iso, $lastColumn, $row > $firstDataRow);
            $row++;

            $jointNumber = 0;
            foreach ($this->bySpool($iso['joints']) as $spool => $joints) {
                $this->writeSpoolRow($sheet, $row, $iso, $spool, count($joints), $lastColumn);
                $row++;
                foreach ($joints as $joint) {
                    $this->writeJointRow($sheet, $row, $isoNumber.'.'.(++$jointNumber), $iso, $spool, $joint);
                    $row++;
                }
            }
        }
        if ($report['drawings'] === []) {
            $sheet->setCellValue("A{$row}", 'No isometric drawings in this project yet.');
            $sheet->mergeCells("A{$row}:{$lastColumn}{$row}");
            $sheet->getStyle("A{$row}")->getFont()->setItalic(true);
            $row++;
        }

        $lastRow = max($row - 1, $firstDataRow);
        $this->fitColumns($sheet, $headerRow, $lastRow);
        $this->box($sheet, "A{$groupRow}:{$lastColumn}{$lastRow}");
        $sheet->getStyle("A{$firstDataRow}:{$lastColumn}{$lastRow}")->getAlignment()->setVertical(Alignment::VERTICAL_CENTER);
        $sheet->setShowSummaryBelow(false);
        $sheet->setAutoFilter("A{$headerRow}:{$lastColumn}{$lastRow}");
        $sheet->freezePane($this->columnOf('connection').($headerRow + 1));
        $sheet->getPageSetup()->setRowsToRepeatAtTopByStartAndEnd($groupRow, $headerRow);
        $this->pageSetup($sheet);
    }

    private function writeHeader(Worksheet $sheet, int $groupRow, int $headerRow, string $lastColumn): void
    {
        $groups = [];
        foreach (self::COLUMNS as $index => [$group, $label]) {
            $sheet->setCellValue(Coordinate::stringFromColumnIndex($index + 1).$headerRow, $label);
            $groups[$group] ??= [$index + 1, $index + 1];
            $groups[$group][1] = $index + 1;
        }
        foreach ($groups as $group => [$from, $to]) {
            $start = Coordinate::stringFromColumnIndex($from);
            $sheet->setCellValue("{$start}{$groupRow}", $group);
            if ($to > $from) {
                $sheet->mergeCells("{$start}{$groupRow}:".Coordinate::stringFromColumnIndex($to).$groupRow);
            }
        }

        $style = $sheet->getStyle("A{$groupRow}:{$lastColumn}{$headerRow}");
        $style->getFont()->setBold(true);
        $style->getFill()->setFillType(Fill::FILL_SOLID)->getStartColor()->setRGB(self::HEADER_FILL);
        $style->getAlignment()->setHorizontal(Alignment::HORIZONTAL_CENTER)->setVertical(Alignment::VERTICAL_CENTER)->setWrapText(true);
        $sheet->getRowDimension($headerRow)->setRowHeight(28);
    }

    /**
     * Baris ISO: nomor, link PDF, identitas drawing, dan ringkasan jumlah joint.
     *
     * @param  array<string, mixed>  $iso
     */
    private function writeIsoRow(Worksheet $sheet, int $row, int $number, array $iso, string $lastColumn, bool $separator): void
    {
        $sheet->setCellValue("A{$row}", $number);
        $this->writeIsoColumns($sheet, $row, $iso);
        $joints = (int) $iso['joints_total'];
        $sheet->setCellValueExplicit($this->columnOf('connection').$row, $this->plural($joints, 'joint')." · {$iso['welded']} welded", DataType::TYPE_STRING);
        $sheet->setCellValueExplicit($this->columnOf('joint_status').$row, $this->label($iso['status'] ?? null), DataType::TYPE_STRING);

        $pdf = $this->columnOf('_pdf').$row;
        if (! empty($iso['file_url'])) {
            $sheet->setCellValue($pdf, (string) $iso['file_type']);
            $sheet->getCell($pdf)->getHyperlink()->setUrl((string) $iso['file_url'])->setTooltip('Open isometric drawing');
            $sheet->getStyle($pdf)->getFont()->setUnderline(true)->getColor()->setRGB(self::LINK_COLOR);
        } else {
            $sheet->setCellValue($pdf, '-');
        }
        $sheet->getStyle($pdf)->getAlignment()->setHorizontal(Alignment::HORIZONTAL_CENTER);
        $sheet->getStyle("A{$row}")->getAlignment()->setHorizontal(Alignment::HORIZONTAL_LEFT);

        $style = $sheet->getStyle("A{$row}:{$lastColumn}{$row}");
        $style->getFont()->setBold(true);
        $style->getFill()->setFillType(Fill::FILL_SOLID)->getStartColor()->setRGB(self::ISO_FILL);
        if ($separator) {
            $style->getBorders()->getTop()->setBorderStyle(Border::BORDER_MEDIUM);
        }
        $sheet->getRowDimension($row)->setRowHeight(18);
    }

    /**
     * @param  array<string, mixed>  $iso
     */
    private function writeSpoolRow(Worksheet $sheet, int $row, array $iso, string $spool, int $joints, string $lastColumn): void
    {
        $this->writeIsoColumns($sheet, $row, $iso);
        $sheet->setCellValueExplicit($this->columnOf('spool_no').$row, $spool, DataType::TYPE_STRING);
        $sheet->setCellValueExplicit($this->columnOf('connection').$row, $this->plural($joints, 'joint'), DataType::TYPE_STRING);
        $sheet->getStyle($this->columnOf('spool_no').$row)->getFont()->setBold(true);
        $sheet->getStyle($this->columnOf('connection').$row)->getFont()->getColor()->setRGB(self::MUTED_COLOR);
        $sheet->getStyle("A{$row}:{$lastColumn}{$row}")->getFill()->setFillType(Fill::FILL_SOLID)->getStartColor()->setRGB(self::SPOOL_FILL);
        $sheet->getRowDimension($row)->setOutlineLevel(1);
    }

    /**
     * Baris joint: data isometrik dan spool ikut ditulis lengkap agar tiap baris berdiri sendiri
     * (filter per Drawing No / Spool tetap membawa joint-nya).
     *
     * @param  array<string, mixed>  $iso
     * @param  array<string, mixed>  $joint
     */
    private function writeJointRow(Worksheet $sheet, int $row, string $number, array $iso, string $spool, array $joint): void
    {
        $this->writeIsoColumns($sheet, $row, $iso);
        $sheet->setCellValueExplicit($this->columnOf('spool_no').$row, $spool, DataType::TYPE_STRING);
        foreach (self::COLUMNS as $index => [, , $key]) {
            $cell = Coordinate::stringFromColumnIndex($index + 1).$row;
            if ($key === '_no') {
                $sheet->setCellValueExplicit($cell, $number, DataType::TYPE_STRING);
                $sheet->getStyle($cell)->getAlignment()->setHorizontal(Alignment::HORIZONTAL_RIGHT);

                continue;
            }
            if ($key === '_pdf' || $key === 'spool_no' || str_starts_with($key, 'iso.')) {
                continue;
            }

            $value = $this->jointValue($key, $joint[$key] ?? null);
            if ($key === 'dia_inch' && is_numeric($value)) {
                $sheet->setCellValue($cell, (float) $value);
                $sheet->getStyle($cell)->getNumberFormat()->setFormatCode('0.##');
                $sheet->getStyle($cell)->getAlignment()->setHorizontal(Alignment::HORIZONTAL_CENTER);
            } elseif (in_array($key, self::DATE_KEYS, true) && $value) {
                $sheet->setCellValue($cell, ExcelDate::PHPToExcel(new \DateTimeImmutable((string) $value)));
                $sheet->getStyle($cell)->getNumberFormat()->setFormatCode('dd/mm/yyyy');
                $sheet->getStyle($cell)->getAlignment()->setHorizontal(Alignment::HORIZONTAL_CENTER);
            } else {
                $sheet->setCellValueExplicit($cell, (string) ($value ?? ''), DataType::TYPE_STRING);
            }
        }
        $sheet->getStyle($this->columnOf('joint_no').$row)->getAlignment()->setIndent(1);
        $sheet->getRowDimension($row)->setOutlineLevel(2);
    }

    /**
     * @param  array<string, mixed>  $iso
     */
    private function writeIsoColumns(Worksheet $sheet, int $row, array $iso): void
    {
        foreach (['drawing_no', 'sheet', 'line_no'] as $key) {
            $value = (string) ($iso[$key] ?? '');
            if ($key === 'sheet') {
                $value = $this->sheetNumber($value);
            }
            $sheet->setCellValueExplicit($this->columnOf("iso.{$key}").$row, $value, DataType::TYPE_STRING);
        }
        $sheet->getStyle($this->columnOf('iso.sheet').$row)->getAlignment()->setHorizontal(Alignment::HORIZONTAL_CENTER);
    }

    /** "Sheet 1 of 5" ditulis ringkas: "1 of 5". */
    private function sheetNumber(string $sheet): string
    {
        return preg_match('/(\d+)\D+(\d+)/', $sheet, $match) ? "{$match[1]} of {$match[2]}" : (preg_replace('/\D+/', '', $sheet) ?: '');
    }

    private function jointValue(string $key, mixed $value): mixed
    {
        return match ($key) {
            'fitup_qc_status' => self::QC_LABELS[(string) $value] ?? 'Pending',
            'ndt_required' => $value === null ? '' : ($value ? 'Yes' : 'No'),
            'location' => $value ? ucfirst(strtolower((string) $value)) : '',
            'joint_status', 'repair_status' => $this->label($value),
            'test_package_status' => implode(', ', array_map(fn (string $status) => $this->label(trim($status)), array_filter(explode(',', (string) $value)))),
            default => $value,
        };
    }

    /**
     * Joint dikelompokkan per spool, urutan tetap seperti data (sudah urut spool lalu nomor).
     *
     * @param  list<array<string, mixed>>  $joints
     * @return array<string, list<array<string, mixed>>>
     */
    private function bySpool(array $joints): array
    {
        $groups = [];
        foreach ($joints as $joint) {
            $groups[trim((string) ($joint['spool_no'] ?? '')) ?: '(No spool)'][] = $joint;
        }

        return $groups;
    }

    /** Lebar kolom mengikuti isi terpanjang, dibatasi lebar min/maks per kolom. */
    private function fitColumns(Worksheet $sheet, int $headerRow, int $lastRow): void
    {
        foreach (self::COLUMNS as $index => [, $label, , $min, $max]) {
            $letter = Coordinate::stringFromColumnIndex($index + 1);
            $longest = mb_strlen($label);
            for ($row = $headerRow + 1; $row <= $lastRow; $row++) {
                $longest = max($longest, mb_strlen((string) $sheet->getCell("{$letter}{$row}")->getFormattedValue()));
            }
            $sheet->getColumnDimension($letter)->setWidth(max($min, min($max, $longest + 2)));
        }
    }

    private function label(?string $value): string
    {
        $value = trim((string) $value);
        if ($value === '') {
            return '';
        }

        return self::STATUS_LABELS[strtoupper($value)] ?? ($value === strtolower($value) ? ucfirst($value) : $value);
    }

    private function plural(int $count, string $word): string
    {
        return $count.' '.$word.($count === 1 ? '' : 's');
    }

    private function columnOf(string $key): string
    {
        return Coordinate::stringFromColumnIndex(array_search($key, array_column(self::COLUMNS, 2), true) + 1);
    }

    private function title(Worksheet $sheet, string $text, string $lastColumn): void
    {
        $sheet->setCellValue('A1', $text);
        $sheet->mergeCells("A1:{$lastColumn}1");
        $sheet->getStyle('A1')->getFont()->setBold(true)->setSize(13)->getColor()->setRGB('FFFFFF');
        $sheet->getStyle("A1:{$lastColumn}1")->getFill()->setFillType(Fill::FILL_SOLID)->getStartColor()->setRGB(self::TITLE_FILL);
        $sheet->getRowDimension(1)->setRowHeight(22);
    }

    private function pageSetup(Worksheet $sheet): void
    {
        $sheet->getPageSetup()
            ->setOrientation(PageSetup::ORIENTATION_LANDSCAPE)
            ->setPaperSize(PageSetup::PAPERSIZE_A3)
            ->setFitToWidth(1)
            ->setFitToHeight(0);
        $sheet->getPageMargins()->setLeft(0.3)->setRight(0.3)->setTop(0.5)->setBottom(0.5);
        $sheet->setSelectedCell('A1');
    }

    private function box(Worksheet $sheet, string $range): void
    {
        $sheet->getStyle($range)->getBorders()->getAllBorders()->setBorderStyle(Border::BORDER_THIN)->getColor()->setRGB('9AA5B1');
    }
}
