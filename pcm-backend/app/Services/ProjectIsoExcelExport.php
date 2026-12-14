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
use PhpOffice\PhpSpreadsheet\Worksheet\Drawing as SheetImage;
use PhpOffice\PhpSpreadsheet\Worksheet\PageSetup;
use PhpOffice\PhpSpreadsheet\Worksheet\Worksheet;
use PhpOffice\PhpSpreadsheet\Writer\Xlsx;

/**
 * Excel laporan project per isometrik.
 *   - Sheet "Laporan ISO": baris induk per isometrik, joint-joint-nya menjadi baris anak di
 *     bawahnya (grup Excel, bisa dibuka/tutup), dengan AutoFilter Excel di baris judul.
 *   - Sheet "Gambar ISO": gambar tiap isometrik (PDF halaman 1 / JPG / PNG); kolom "Gambar"
 *     di sheet laporan adalah link ke gambar itu di dalam file yang sama.
 */
class ProjectIsoExcelExport
{
    private const HEADER_FILL = 'DBE4F0';

    private const TITLE_FILL = '1E3A8A';

    private const PARENT_FILL = 'DCE8FB';

    private const CHILD_ISO_COLOR = '94A3B8';

    private const REPORT_SHEET = 'Laporan ISO';

    private const IMAGE_SHEET = 'Gambar ISO';

    /** Lebar tampilan gambar di sheet Gambar ISO (piksel). */
    private const IMAGE_WIDTH = 900;

    /**
     * Kolom laporan: [grup, judul, kunci, lebar]. Kunci "iso.*" dari data ISO, lainnya dari joint.
     *
     * @var list<array{0: string, 1: string, 2: string, 3: int}>
     */
    private const COLUMNS = [
        ['Isometrik', 'No', '_no', 5],
        ['Isometrik', 'Drawing No', 'iso.drawing_no', 22],
        ['Isometrik', 'Sheet', 'iso.sheet', 11],
        ['Isometrik', 'Rev', 'iso.rev', 5],
        ['Isometrik', 'Line Number', 'iso.line_no', 17],
        ['Isometrik', 'Line Service', 'iso.line_service', 15],
        ['Isometrik', 'Area', 'iso.area', 10],
        ['Isometrik', 'Gambar', '_image', 12],
        ['Joint', 'Spool', 'spool_no', 9],
        ['Joint', 'Joint No', 'joint_no', 9],
        ['Joint', 'Sambungan', 'connection', 26],
        ['Joint', 'Shop / Field', 'location', 9],
        ['Joint', 'Type', 'joint_type', 6],
        ['Joint', 'Dia (inch)', 'dia_inch', 8],
        ['Material Item A', 'Item', 'mat_a_item', 14],
        ['Material Item A', 'Spec', 'mat_a_spec', 16],
        ['Material Item A', 'Size', 'mat_a_size', 7],
        ['Material Item A', 'Sch', 'mat_a_sch', 8],
        ['Material Item B', 'Item', 'mat_b_item', 14],
        ['Material Item B', 'Spec', 'mat_b_spec', 16],
        ['Material Item B', 'Size', 'mat_b_size', 7],
        ['Material Item B', 'Sch', 'mat_b_sch', 8],
        ['Teknik Las', 'WPS', 'wps', 10],
        ['Teknik Las', 'Method', 'welding_process', 10],
        ['Fit-up', 'Fit Up Date', 'fit_date', 11],
        ['Fit-up', 'QC Fit-up', 'fitup_qc_status', 10],
        ['Fit-up', 'Inspector', 'fitup_inspector', 10],
        ['Fit-up', 'Tgl Cek QC', 'fitup_inspection_date', 11],
        ['Pengelasan', 'Welder', 'welder', 10],
        ['Pengelasan', 'Welding Date', 'weld_date', 11],
        ['Visual (VT)', 'Hasil', 'visual_result', 7],
        ['Visual (VT)', 'Tanggal', 'visual_date', 11],
        ['Visual (VT)', 'No Laporan', 'visual_report', 22],
        ['NDT', 'Wajib', 'ndt_required', 7],
        ['NDT', 'Jenis', 'ndt_kind', 6],
        ['NDT', 'Hasil', 'ndt_result', 7],
        ['NDT', 'Tanggal', 'ndt_date', 11],
        ['NDT', 'No Laporan', 'ndt_report', 22],
        ['Repair', 'No', 'repair_no', 8],
        ['Repair', 'Defect', 'repair_defect', 10],
        ['Repair', 'Status', 'repair_status', 9],
        ['Test Package', 'No', 'test_package', 12],
        ['Test Package', 'Status', 'test_package_status', 11],
        ['Status', 'Status Joint', 'joint_status', 12],
    ];

    private const DATE_KEYS = ['fit_date', 'fitup_inspection_date', 'weld_date', 'visual_date', 'ndt_date'];

    public function __construct(private readonly DrawingImageRenderer $images) {}

    /**
     * @param  array{drawings: list<array<string, mixed>>, totals: array<string, int>}  $report
     */
    public function build(Project $project, array $report): string
    {
        $spreadsheet = new Spreadsheet;
        $spreadsheet->getDefaultStyle()->getFont()->setName('Calibri')->setSize(10);

        $reportSheet = $spreadsheet->getActiveSheet();
        $reportSheet->setTitle(self::REPORT_SHEET);
        $imageSheet = $spreadsheet->createSheet();
        $imageSheet->setTitle(self::IMAGE_SHEET);

        try {
            $firstRows = $this->writeReportSheet($reportSheet, $project, $report);
            $imageRows = $this->writeImageSheet($imageSheet, $report['drawings'], $firstRows);
            $this->linkImages($reportSheet, $report['drawings'], $firstRows, $imageRows);

            $spreadsheet->setActiveSheetIndex(0);
            ob_start();
            (new Xlsx($spreadsheet))->save('php://output');

            return (string) ob_get_clean();
        } finally {
            $this->images->cleanup();
        }
    }

    public function fileName(Project $project): string
    {
        $code = preg_replace('/[^A-Za-z0-9._-]+/', '_', (string) ($project->job_no ?: $project->code ?: 'project')) ?: 'project';

        return "Laporan_ISO_{$code}_".now()->format('Ymd').'.xlsx';
    }

    /**
     * @param  array{drawings: list<array<string, mixed>>, totals: array<string, int>}  $report
     * @return array<int, array{first: int, last: int}> baris pertama/terakhir tiap ISO, per id drawing
     */
    private function writeReportSheet(Worksheet $sheet, Project $project, array $report): array
    {
        $lastColumn = Coordinate::stringFromColumnIndex(count(self::COLUMNS));
        $this->title($sheet, 'LAPORAN PROJECT PER ISOMETRIK — DETAIL JOINT', $lastColumn);

        $totals = $report['totals'];
        $info = [
            ['Project', trim(($project->job_no ? $project->job_no.' — ' : '').($project->name ?? ''))],
            ['Tanggal Export', now()->format('d/m/Y H:i')],
            ['Total', "{$totals['drawings']} ISO · {$totals['joints']} joint · fit-up OK {$totals['fitup_ok']} · welded {$totals['welded']} · visual OK {$totals['visual_ok']} · tested {$totals['tested']}"],
            ['Cara Pakai', 'Baris biru = isometrik, baris di bawahnya = joint-nya. Tombol +/− di kiri membuka/menutup joint (1/2 di pojok kiri atas = semua). Filter (▼) di baris judul menyaring per ISO, joint, material, welder, status, dll. Klik "Lihat" di kolom Gambar untuk membuka gambar isometrik.'],
        ];
        $row = 3;
        foreach ($info as [$label, $value]) {
            $sheet->setCellValue("A{$row}", $label);
            $sheet->mergeCells("A{$row}:B{$row}");
            $sheet->setCellValueExplicit("C{$row}", (string) ($value ?: '-'), DataType::TYPE_STRING);
            $sheet->mergeCells("C{$row}:P{$row}");
            $sheet->getStyle("A{$row}")->getFont()->setBold(true);
            $row++;
        }

        $groupRow = $row + 1;
        $headerRow = $groupRow + 1;
        $groups = [];
        foreach (self::COLUMNS as $index => [$group, $label, , $width]) {
            $letter = Coordinate::stringFromColumnIndex($index + 1);
            $sheet->getColumnDimension($letter)->setWidth($width);
            $sheet->setCellValue("{$letter}{$headerRow}", $label);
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
        $this->headerStyle($sheet, "A{$groupRow}:{$lastColumn}{$headerRow}");

        $row = $headerRow + 1;
        $firstDataRow = $row;
        $isoRows = [];
        foreach ($report['drawings'] as $isoIndex => $iso) {
            // Baris induk: satu isometrik beserta ringkasan joint-nya.
            $parent = $row;
            $this->writeIsoRow($sheet, $row, $isoIndex + 1, $iso);
            $parentStyle = $sheet->getStyle("A{$row}:{$lastColumn}{$row}");
            $parentStyle->getFont()->setBold(true);
            $parentStyle->getFill()->setFillType(Fill::FILL_SOLID)->getStartColor()->setRGB(self::PARENT_FILL);
            if ($row > $firstDataRow) {
                $parentStyle->getBorders()->getTop()->setBorderStyle(Border::BORDER_MEDIUM);
            }
            $row++;

            // Baris anak: joint-joint ISO ini, dikelompokkan (outline) agar bisa dibuka/tutup.
            foreach ($iso['joints'] as $jointIndex => $joint) {
                $this->writeJointRow($sheet, $row, ($isoIndex + 1).'.'.($jointIndex + 1), $iso, $joint);
                $sheet->getRowDimension($row)->setOutlineLevel(1);
                $row++;
            }
            $isoRows[(int) $iso['id']] = ['first' => $parent, 'last' => $row - 1];
        }
        if ($report['drawings'] === []) {
            $sheet->setCellValue("A{$row}", 'Belum ada isometrik di project ini.');
            $sheet->mergeCells("A{$row}:{$lastColumn}{$row}");
            $sheet->getStyle("A{$row}")->getFont()->setItalic(true);
            $row++;
        }

        $lastRow = max($row - 1, $firstDataRow);
        $this->box($sheet, "A{$groupRow}:{$lastColumn}{$lastRow}");
        $sheet->getStyle("A{$firstDataRow}:{$lastColumn}{$lastRow}")->getAlignment()->setVertical(Alignment::VERTICAL_CENTER);
        $sheet->setShowSummaryBelow(false);
        $sheet->setAutoFilter("A{$headerRow}:{$lastColumn}{$lastRow}");
        $sheet->freezePane('L'.($headerRow + 1));
        $sheet->getPageSetup()->setRowsToRepeatAtTopByStartAndEnd($groupRow, $headerRow);
        $this->pageSetup($sheet);

        return $isoRows;
    }

    /**
     * Baris induk ISO: data isometrik, jumlah joint, dan progres singkatnya.
     *
     * @param  array<string, mixed>  $iso
     */
    private function writeIsoRow(Worksheet $sheet, int $row, int $number, array $iso): void
    {
        $summary = [
            'spool_no' => $iso['joints_total'].' joint',
            'connection' => "Fit-up OK {$iso['fitup_ok']} · Welded {$iso['welded']} · Visual OK {$iso['visual_ok']} · Tested {$iso['tested']}",
            'joint_status' => $iso['status'] ?? null,
        ];

        foreach (self::COLUMNS as $index => [, , $key]) {
            $cell = Coordinate::stringFromColumnIndex($index + 1).$row;
            if ($key === '_no') {
                $sheet->setCellValue($cell, $number);
            } elseif (str_starts_with($key, 'iso.')) {
                $sheet->setCellValueExplicit($cell, (string) ($iso[substr($key, 4)] ?? ''), DataType::TYPE_STRING);
            } elseif (isset($summary[$key])) {
                $sheet->setCellValueExplicit($cell, (string) $summary[$key], DataType::TYPE_STRING);
            }
        }
    }

    /**
     * Baris anak: satu joint. Drawing No ditulis pudar supaya filter per ISO tetap jalan.
     *
     * @param  array<string, mixed>  $iso
     * @param  array<string, mixed>  $joint
     */
    private function writeJointRow(Worksheet $sheet, int $row, string $number, array $iso, array $joint): void
    {
        foreach (self::COLUMNS as $index => [, , $key]) {
            $cell = Coordinate::stringFromColumnIndex($index + 1).$row;
            if ($key === '_image') {
                continue;
            }
            if ($key === '_no') {
                $sheet->setCellValueExplicit($cell, $number, DataType::TYPE_STRING);
                $sheet->getStyle($cell)->getAlignment()->setHorizontal(Alignment::HORIZONTAL_RIGHT);

                continue;
            }
            if (str_starts_with($key, 'iso.')) {
                if ($key === 'iso.drawing_no') {
                    $sheet->setCellValueExplicit($cell, (string) $iso['drawing_no'], DataType::TYPE_STRING);
                    $sheet->getStyle($cell)->getFont()->setSize(8)->getColor()->setRGB(self::CHILD_ISO_COLOR);
                    $sheet->getStyle($cell)->getAlignment()->setIndent(1);
                }

                continue;
            }

            $value = $joint[$key] ?? null;
            if ($key === 'fitup_qc_status') {
                $value = ['APPROVED' => 'Disetujui', 'REJECTED' => 'Ditolak'][$value] ?? 'Menunggu';
            }
            if ($key === 'ndt_required') {
                $value = $value === null ? '' : ($value ? 'Ya' : 'Tidak');
            }

            if ($key === 'dia_inch' && is_numeric($value)) {
                $sheet->setCellValue($cell, (float) $value);
            } elseif (in_array($key, self::DATE_KEYS, true) && $value) {
                $sheet->setCellValue($cell, ExcelDate::PHPToExcel(new \DateTimeImmutable((string) $value)));
                $sheet->getStyle($cell)->getNumberFormat()->setFormatCode('dd/mm/yyyy');
            } else {
                $sheet->setCellValueExplicit($cell, (string) ($value ?? ''), DataType::TYPE_STRING);
            }
        }
        // Baris anak: indent kolom Spool agar terlihat menumpang di bawah baris ISO.
        // Posisi kolom dihitung dari COLUMNS (nanti bergeser kalau kolom ditambah/dihapus).
        $spoolIndex = array_search('spool_no', array_column(self::COLUMNS, 2), true);
        $sheet->getStyle(Coordinate::stringFromColumnIndex($spoolIndex + 1).$row)->getAlignment()->setIndent(1);
    }

    /**
     * @param  list<array<string, mixed>>  $drawings
     * @param  array<int, array{first: int, last: int}>  $isoRows
     * @return array<int, int> baris judul gambar per id drawing (hanya yang gambarnya ada)
     */
    private function writeImageSheet(Worksheet $sheet, array $drawings, array $isoRows): array
    {
        $this->title($sheet, 'GAMBAR ISOMETRIK', 'L');
        $sheet->getColumnDimension('A')->setWidth(14);
        $row = 3;
        $imageRows = [];

        foreach ($drawings as $iso) {
            $label = implode(' · ', array_filter([$iso['drawing_no'], $iso['sheet'], 'Rev '.($iso['rev'] ?? '0')]));
            $sheet->setCellValueExplicit("B{$row}", $label, DataType::TYPE_STRING);
            $sheet->getStyle("B{$row}")->getFont()->setBold(true)->setSize(12);
            $back = $isoRows[(int) $iso['id']]['first'] ?? null;
            if ($back) {
                $sheet->setCellValue("A{$row}", '← Laporan');
                $sheet->getCell("A{$row}")->getHyperlink()->setUrl("sheet://'".self::REPORT_SHEET."'!B{$back}");
                $sheet->getStyle("A{$row}")->getFont()->setUnderline(true)->getColor()->setRGB('1D4ED8');
            }

            $image = $iso['has_file'] ? $this->images->render($iso['scan_path'] ?? null) : null;
            if ($image === null) {
                $sheet->setCellValue('B'.($row + 1), $iso['has_file']
                    ? 'Berkas ini (mis. CAD) tidak bisa ditampilkan sebagai gambar. Buka di aplikasi.'
                    : 'Belum ada berkas drawing yang diunggah.');
                $sheet->getStyle('B'.($row + 1))->getFont()->setItalic(true)->getColor()->setRGB('64748B');
                $row += 3;

                continue;
            }

            $height = (int) round($image['height'] * self::IMAGE_WIDTH / max(1, $image['width']));
            $picture = new SheetImage;
            $picture->setName($iso['drawing_no']);
            $picture->setPath($image['path']);
            $picture->setResizeProportional(false);
            $picture->setWidth(self::IMAGE_WIDTH);
            $picture->setHeight($height);
            $picture->setCoordinates('B'.($row + 1));
            $picture->setWorksheet($sheet);

            $imageRows[(int) $iso['id']] = $row;
            // Tinggi baris bawaan 20 px; sisakan ruang sesuai tinggi gambar.
            $row += (int) ceil($height / 20) + 3;
        }

        $sheet->setSelectedCell('A1');

        return $imageRows;
    }

    /**
     * @param  list<array<string, mixed>>  $drawings
     * @param  array<int, array{first: int, last: int}>  $isoRows
     * @param  array<int, int>  $imageRows
     */
    private function linkImages(Worksheet $sheet, array $drawings, array $isoRows, array $imageRows): void
    {
        $column = Coordinate::stringFromColumnIndex(array_search('_image', array_column(self::COLUMNS, 2), true) + 1);

        foreach ($drawings as $iso) {
            $rows = $isoRows[(int) $iso['id']] ?? null;
            if (! $rows) {
                continue;
            }
            $target = $imageRows[(int) $iso['id']] ?? null;
            foreach ([$rows['first']] as $row) {
                $cell = "{$column}{$row}";
                if ($target === null) {
                    $sheet->setCellValue($cell, $iso['has_file'] ? 'CAD' : 'Belum ada');
                    $sheet->getStyle($cell)->getFont()->getColor()->setRGB('64748B');

                    continue;
                }
                $sheet->setCellValue($cell, 'Lihat');
                $sheet->getCell($cell)->getHyperlink()->setUrl("sheet://'".self::IMAGE_SHEET."'!A{$target}")->setTooltip('Lihat gambar isometrik');
                $sheet->getStyle($cell)->getFont()->setUnderline(true)->getColor()->setRGB('1D4ED8');
            }
        }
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
}
