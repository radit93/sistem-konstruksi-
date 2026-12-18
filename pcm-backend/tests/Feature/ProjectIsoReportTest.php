<?php

namespace Tests\Feature;

use App\Models\Department;
use App\Models\Drawing;
use App\Models\Inspection;
use App\Models\Joint;
use App\Models\Project;
use App\Models\TestPackage;
use App\Models\User;
use App\Services\ProjectIsoReport;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Storage;
use PhpOffice\PhpSpreadsheet\IOFactory;
use Tests\TestCase;

/**
 * Laporan project per isometrik: GET /api/projects/{id}/iso-report (+ /excel).
 */
class ProjectIsoReportTest extends TestCase
{
    public function test_report_nests_full_joint_history_under_each_iso(): void
    {
        $this->rolledBack(function () {
            [$project, $first, $second] = $this->makeProject();

            $report = $this->getJson("/api/projects/{$project->id}/iso-report")->assertOk()
                ->assertJsonPath('totals.drawings', 2)
                ->assertJsonPath('totals.joints', 3)
                ->assertJsonPath('totals.welded', 1)
                ->json();
            $isos = collect($report['drawings'])->keyBy('drawing_no');
            $this->assertSame([2, 1, 1], [$isos[$first->drawing_no]['joints_total'], $isos[$first->drawing_no]['fitup_ok'], $isos[$first->drawing_no]['welded']]);
            $this->assertStringEndsWith("/#engineering?drawing={$first->id}", $isos[$first->drawing_no]['link']);

            // Joint menjadi anak ISO dan membawa riwayatnya: sambungan, welder, inspeksi, test package.
            $welded = collect($isos[$first->drawing_no]['joints'])->firstWhere('joint_no', 'J-01');
            $this->assertSame('Pipe - Elbow', $welded['connection']);
            $this->assertSame(['W-REP', '2026-12-05', 'ACC', 'VT-IR-01'], [$welded['welder'], $welded['weld_date'], $welded['visual_result'], $welded['visual_report']]);
            $this->assertSame('TP-IR-01', $welded['test_package']);
            $this->assertSame('Pipe - Flange', $isos[$second->drawing_no]['joints'][0]['connection']);
            $this->assertArrayNotHasKey('joints', collect($report)->except('drawings')->all());
        });
    }

    public function test_report_keeps_every_post_weld_check_and_qc_totals(): void
    {
        $this->rolledBack(function () {
            [$project, $first] = $this->makeProject();
            $cons = Department::query()->where('code', 'CONS')->value('id');
            $joint = Joint::query()->where('project_id', $project->id)->where('drawing_no', $first->drawing_no)->where('seq', 1)->firstOrFail();
            Inspection::create(['joint_id' => $joint->id, 'kind' => 'UT', 'result' => 'ACC', 'report_no' => 'UT-IR-01', 'insp_date' => '2026-12-07', 'department_id' => $cons]);
            Inspection::create(['joint_id' => $joint->id, 'kind' => 'PMI', 'result' => 'ACC', 'report_no' => 'PMI-IR-01', 'insp_date' => '2026-12-08', 'department_id' => $cons]);
            $joint->update(['status' => 'NDT_OK', 'repair_no' => 'R-001', 'repair_status' => 'CLOSED']);
            Joint::query()->where('project_id', $project->id)->where('seq', 2)->update(['fitup_qc_status' => 'REJECTED']);

            $report = $this->getJson("/api/projects/{$project->id}/iso-report")->assertOk()
                ->assertJsonPath('totals.ndt_ok', 1)
                ->assertJsonPath('totals.fitup_rejected', 1)
                ->assertJsonPath('totals.repair', 1)
                ->assertJsonPath('totals.repair_open', 0)
                ->json();

            // UT dan PMI pada joint yang sama tercatat dua-duanya, tidak saling menimpa.
            $row = collect(collect($report['drawings'])->firstWhere('drawing_no', $first->drawing_no)['joints'])->firstWhere('joint_no', 'J-01');
            $this->assertSame(['ACC', '2026-12-07', 'UT-IR-01'], [$row['ndt_ut_result'], $row['ndt_ut_date'], $row['ndt_ut_report']]);
            $this->assertSame(['ACC', '2026-12-08', 'PMI-IR-01'], [$row['ndt_pmi_result'], $row['ndt_pmi_date'], $row['ndt_pmi_report']]);
            $this->assertNull($row['ndt_rt_result']);

            $response = $this->get("/api/projects/{$project->id}/iso-report/excel")->assertOk();
            $file = tempnam(sys_get_temp_dir(), 'isorep').'.xlsx';
            file_put_contents($file, $response->getContent());
            $sheet = IOFactory::load($file)->getSheet(0);
            unlink($file);
            $cells = collect($sheet->toArray(null, false, false))->flatten()->filter()->map(fn ($value) => (string) $value);
            foreach (['RT', 'UT', 'PT', 'MT', 'PMI', 'UT-IR-01', 'PMI-IR-01'] as $expected) {
                $this->assertContains($expected, $cells->all());
            }
            $this->assertTrue($cells->contains(fn (string $value) => str_contains($value, 'fit-up rejected 1 · repair 1 (open 0)')));
        });
    }

    public function test_excel_nests_spools_and_joints_under_each_iso_in_english(): void
    {
        $this->rolledBack(function () {
            [$project, $first] = $this->makeProject();
            Storage::fake('public');
            Storage::disk('public')->put('drawings/ir-iso-001.pdf', '%PDF-1.4 test');
            $first->update(['scan_path' => '/storage/drawings/ir-iso-001.pdf']);

            $response = $this->get("/api/projects/{$project->id}/iso-report/excel")->assertOk()
                ->assertHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
            $this->assertStringContainsString('ISO_Report_', (string) $response->headers->get('Content-Disposition'));

            $file = tempnam(sys_get_temp_dir(), 'isorep').'.xlsx';
            file_put_contents($file, $response->getContent());
            $book = IOFactory::load($file);
            unlink($file);

            // Satu sheet saja (sheet gambar dihapus), judul bahasa Inggris.
            $this->assertSame(['ISO Report'], $book->getSheetNames());
            $sheet = $book->getSheet(0);
            $header = null;
            for ($r = 1; $r <= $sheet->getHighestRow(); $r++) {
                if ($sheet->getCell("C{$r}")->getValue() === 'Drawing No') {
                    $header = $r;

                    break;
                }
            }
            $this->assertNotNull($header);
            $headers = [];
            foreach (range('A', 'H') as $column) {
                $headers[] = $sheet->getCell("{$column}{$header}")->getValue();
            }
            $this->assertSame(['No', 'PDF', 'Drawing No', 'Sheet', 'Line Number', 'Spool', 'Joint No', 'Connection'], $headers);
            $allHeaders = $sheet->rangeToArray("A{$header}:".$sheet->getHighestColumn().$header)[0];
            foreach (['Rev', 'Line Service', 'Area', 'Gambar', 'Sambungan'] as $removed) {
                $this->assertNotContains($removed, $allHeaders);
            }

            // Tingkat: ISO (outline 0) > spool (1) > joint (2). Tiap baris menulis lengkap Drawing No dan spool-nya.
            $levels = [];
            for ($r = $header + 1; $r <= $sheet->getHighestRow(); $r++) {
                $levels[] = [
                    $sheet->getRowDimension($r)->getOutlineLevel(),
                    (string) $sheet->getCell("C{$r}")->getValue(),
                    (string) $sheet->getCell("F{$r}")->getValue(),
                    (string) $sheet->getCell("G{$r}")->getValue(),
                    (string) $sheet->getCell("H{$r}")->getValue(),
                ];
            }
            $this->assertSame([
                [0, 'IR-ISO-001', '', '', '2 joints · 1 welded'],
                [1, 'IR-ISO-001', 'SP-01', '', '2 joints'],
                [2, 'IR-ISO-001', 'SP-01', 'J-01', 'Pipe - Elbow'],
                [2, 'IR-ISO-001', 'SP-01', 'J-02', 'Pipe - Elbow'],
                [0, 'IR-ISO-002', '', '', '1 joint · 0 welded'],
                [1, 'IR-ISO-002', 'SP-01', '', '1 joint'],
                [2, 'IR-ISO-002', 'SP-01', 'J-01', 'Pipe - Flange'],
            ], $levels);
            $this->assertFalse($sheet->getShowSummaryBelow());
            $this->assertSame('1 of 2', $sheet->getCell('D'.($header + 1))->getValue(), 'Sheet ditulis angka saja.');

            // Nilai berbahasa Inggris.
            $row = $header + 3;
            $columns = array_flip($allHeaders);
            $value = fn (string $label, int $nth = 0) => $sheet->getCell([array_keys($allHeaders, $label)[$nth] + 1, $row])->getValue();
            $this->assertSame('Welded', $value('Joint Status'));
            $this->assertSame('Approved', $value('QC Fit-up'));
            $this->assertArrayHasKey('Report No', $columns);

            // PDF: link bertanda tangan di baris ISO yang punya berkas, "-" jika tidak.
            $link = $sheet->getCell('B'.($header + 1));
            $this->assertSame('PDF', $link->getValue());
            $this->assertStringContainsString("/api/drawings/{$first->id}/file/signed?expires=", $link->getHyperlink()->getUrl());
            $this->assertStringContainsString('signature=', $link->getHyperlink()->getUrl());
            $this->assertSame('-', $sheet->getCell('B'.($header + 5))->getValue());

            $this->assertSame('A'.$header, explode(':', $sheet->getAutoFilter()->getRange())[0]);
        });
    }

    public function test_signed_pdf_link_opens_without_login_and_rejects_tampering(): void
    {
        $this->rolledBack(function () {
            [, $first] = $this->makeProject();
            Storage::fake('public');
            Storage::disk('public')->put('drawings/ir-iso-001.pdf', '%PDF-1.4 test');
            $first->update(['scan_path' => '/storage/drawings/ir-iso-001.pdf']);
            $url = ProjectIsoReport::fileLink('http://localhost', $first->id);

            $this->app['auth']->forgetGuards();
            $path = substr($url, strlen('http://localhost'));
            $response = $this->get($path)->assertOk();
            $this->assertStringStartsWith('inline', (string) $response->headers->get('Content-Disposition'));

            $this->get(str_replace("/drawings/{$first->id}/", '/drawings/'.($first->id + 1).'/', $path))->assertForbidden();
            $this->get("/api/drawings/{$first->id}/file/signed")->assertForbidden();

            // Berkas selain PDF/gambar (mis. HTML) tidak pernah dibuka di browser.
            Storage::disk('public')->put('drawings/ir-iso-001.html', '<script>alert(1)</script>');
            $first->update(['scan_path' => '/storage/drawings/ir-iso-001.html']);
            $html = $this->get(substr(ProjectIsoReport::fileLink('http://localhost', $first->id), strlen('http://localhost')))->assertOk();
            $this->assertStringStartsWith('attachment', (string) $html->headers->get('Content-Disposition'));
        });
    }

    public function test_fabrication_downloads_report_with_its_welding_data(): void
    {
        $this->rolledBack(function () {
            [$project, $first] = $this->makeProject();
            Joint::query()->where('project_id', $project->id)->where('drawing_no', $first->drawing_no)->where('seq', 1)->update([
                'shop_field' => 'Field', 'erection_type' => 'FILL_WELD', 'filler_material' => 'ER70S-IR',
                'preheat' => '100', 'interpass_temperature' => '250', 'construction_remarks' => 'Las ulang root IR',
            ]);

            $this->actAs('fabrication');
            $row = collect(collect($this->getJson("/api/projects/{$project->id}/iso-report")->assertOk()->json('drawings'))
                ->firstWhere('drawing_no', $first->drawing_no)['joints'])->firstWhere('joint_no', 'J-01');
            $this->assertSame(['Fill Weld', 'ER70S-IR', '100', '250', 'Las ulang root IR'], [
                $row['work_type'], $row['filler_material'], (string) $row['preheat'], (string) $row['interpass_temperature'], $row['construction_remarks'],
            ]);

            $response = $this->get("/api/projects/{$project->id}/iso-report/excel")->assertOk();
            $file = tempnam(sys_get_temp_dir(), 'isorep').'.xlsx';
            file_put_contents($file, $response->getContent());
            $cells = collect(IOFactory::load($file)->getSheet(0)->toArray(null, false, false))->flatten()->filter()->map(fn ($value) => (string) $value);
            unlink($file);
            foreach (['Work Type', 'Filler', 'Fabrication Remarks', 'Fill Weld', 'ER70S-IR', 'Las ulang root IR'] as $expected) {
                $this->assertContains($expected, $cells->all());
            }
        });
    }

    public function test_report_requires_drawing_read_access(): void
    {
        $this->rolledBack(function () {
            [$project] = $this->makeProject();

            $this->app['auth']->forgetGuards();
            $this->getJson("/api/projects/{$project->id}/iso-report")->assertUnauthorized();
            $this->actAs('hse');
            $this->getJson("/api/projects/{$project->id}/iso-report")->assertForbidden();

            // QA/QC membaca drawing lintas departemen; laporan ikut terbuka.
            $this->actAs('qaqc');
            $this->getJson("/api/projects/{$project->id}/iso-report")->assertOk()->assertJsonPath('totals.drawings', 2);
        });
    }

    /**
     * @return array{0: Project, 1: Drawing, 2: Drawing}
     */
    private function makeProject(): array
    {
        $this->actAs('engineer');
        $project = Project::create(['name' => 'ISO Report Project', 'job_no' => 'IR'.random_int(1000, 9999)]);
        $eng = Department::query()->where('code', 'ENG')->value('id');
        $cons = Department::query()->where('code', 'CONS')->value('id');
        $first = Drawing::create(['project_id' => $project->id, 'drawing_no' => 'IR-ISO-001', 'sheet' => 'Sheet 1 of 2', 'line_no' => 'L-1', 'department_id' => $eng]);
        $second = Drawing::create(['project_id' => $project->id, 'drawing_no' => 'IR-ISO-002', 'line_no' => 'L-2', 'department_id' => $eng]);

        $joint = fn (Drawing $drawing, int $seq, array $extra) => Joint::create($extra + [
            'project_id' => $project->id, 'drawing_no' => $drawing->drawing_no, 'spool_no' => 'SP-01', 'seq' => $seq,
            'joint_type' => 'BW', 'shop_field' => 'Shop', 'item_a' => 'Pipe', 'item_b' => 'Elbow', 'department_id' => $cons,
        ]);
        $welded = $joint($first, 1, ['status' => 'WELDED', 'welder' => 'W-REP', 'fit_date' => '2026-11-20', 'weld_date' => '2026-12-05']);
        Inspection::create(['joint_id' => $welded->id, 'kind' => 'VISUAL', 'result' => 'ACC', 'report_no' => 'VT-IR-01', 'insp_date' => '2026-12-06', 'department_id' => $cons]);
        TestPackage::create(['project_id' => $project->id, 'pkg_no' => 'TP-IR-01', 'test_kind' => 'HYDRO', 'status' => 'PLANNED'])->joints()->attach($welded->id);
        $joint($first, 2, ['status' => 'ISSUED', 'fit_date' => '2026-12-06']);
        $joint($second, 1, ['status' => 'PLANNED', 'item_b' => 'Flange']);

        return [$project, $first, $second];
    }

    private function actAs(string $role): User
    {
        $user = User::query()->where('email', "{$role}@pcm.local")->firstOrFail();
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
