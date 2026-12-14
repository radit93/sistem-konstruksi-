<?php

namespace Tests\Feature;

use App\Models\Department;
use App\Models\Drawing;
use App\Models\Inspection;
use App\Models\Joint;
use App\Models\Project;
use App\Models\TestPackage;
use App\Models\User;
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
            $this->assertSame('Pipe ↔ Elbow', $welded['connection']);
            $this->assertSame(['W-REP', '2026-12-05', 'ACC', 'VT-IR-01'], [$welded['welder'], $welded['weld_date'], $welded['visual_result'], $welded['visual_report']]);
            $this->assertSame('TP-IR-01', $welded['test_package']);
            $this->assertSame('Pipe ↔ Flange', $isos[$second->drawing_no]['joints'][0]['connection']);
            $this->assertArrayNotHasKey('joints', collect($report)->except('drawings')->all());
        });
    }

    public function test_excel_groups_joints_under_each_iso_with_outline(): void
    {
        $this->rolledBack(function () {
            [$project, $first, $second] = $this->makeProject();
            Storage::fake('public');
            $image = imagecreatetruecolor(40, 30);
            ob_start();
            imagepng($image);
            Storage::disk('public')->put('drawings/ir-iso-001.png', (string) ob_get_clean());
            $first->update(['scan_path' => '/storage/drawings/ir-iso-001.png']);

            $response = $this->get("/api/projects/{$project->id}/iso-report/excel")->assertOk()
                ->assertHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');

            $file = tempnam(sys_get_temp_dir(), 'isorep').'.xlsx';
            file_put_contents($file, $response->getContent());
            $book = IOFactory::load($file);
            unlink($file);

            $this->assertSame(['Laporan ISO', 'Gambar ISO'], $book->getSheetNames());
            $sheet = $book->getSheet(0);

            // Koordinat riil (getCell/getRowDimension). Temukan baris judul lewat kolom B.
            $header = null;
            for ($r = 1; $r <= $sheet->getHighestRow(); $r++) {
                if ($sheet->getCell("B{$r}")->getValue() === 'Drawing No') {
                    $header = $r;

                    break;
                }
            }
            $this->assertNotNull($header);

            // Kolom A: baris induk ISO bernomor urut (angka tanpa titik), baris anak joint "ISO.urut" (string).
            $parents = [];
            $children = [];
            for ($r = $header + 1; $r <= $sheet->getHighestRow(); $r++) {
                $no = $sheet->getCell("A{$r}")->getValue();
                if (is_numeric($no) && ! str_contains((string) $no, '.')) {
                    $parents[] = $r;
                } elseif (is_string($no) && str_contains($no, '.')) {
                    $children[] = $r;
                }
            }
            $this->assertCount(2, $parents, 'Satu baris induk per isometrik.');
            $this->assertCount(3, $children, 'Tiap joint menjadi baris anak di bawah ISO-nya.');

            // Baris anak dikelompokkan (outline level 1); induk tidak; ringkasan di atas anak.
            foreach ($children as $r) {
                $this->assertSame(1, $sheet->getRowDimension($r)->getOutlineLevel(), "Baris anak {$r} harus outline level 1 (Excel group).");
            }
            foreach ($parents as $r) {
                $this->assertSame(0, $sheet->getRowDimension($r)->getOutlineLevel(), "Baris induk {$r} tidak dikelompokkan.");
            }
            $this->assertFalse($sheet->getShowSummaryBelow(), 'Induk (ringkasan) harus di atas anak agar tombol +/- ada di kiri baris ISO.');

            // Baris anak mengulang Drawing No ISO induknya (kolom B) supaya filter per ISO tetap jalan.
            $closestParent = function (int $r) use ($parents): ?int {
                $best = null;
                foreach ($parents as $p) {
                    if ($p < $r && ($best === null || $p > $best)) {
                        $best = $p;
                    }
                }

                return $best;
            };
            foreach ($children as $r) {
                $this->assertSame($sheet->getCell("B{$closestParent($r)}")->getValue(), $sheet->getCell("B{$r}")->getValue(), "Baris anak {$r} mengulang Drawing No induknya.");
            }

            // ISO ber-berkas: gambar tertempel + "Lihat" di baris induk; tanpa berkas diberi keterangan.
            $this->assertCount(1, $book->getSheet(1)->getDrawingCollection());
            $this->assertSame('Lihat', $sheet->getCell("H{$parents[0]}")->getValue());
            $this->assertSame('Belum ada', $sheet->getCell("H{$parents[1]}")->getValue());

            // AutoFilter tetap menempel di baris judul.
            $this->assertSame('A'.$header, explode(':', $sheet->getAutoFilter()->getRange())[0]);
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
        $first = Drawing::create(['project_id' => $project->id, 'drawing_no' => 'IR-ISO-001', 'line_no' => 'L-1', 'department_id' => $eng]);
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
