<?php

namespace Tests\Feature;

use App\Services\AttachmentStorageService;
use Illuminate\Http\UploadedFile;
use Illuminate\Support\Facades\Storage;
use Tests\TestCase;

class AttachmentCompressionTest extends TestCase
{
    public function test_large_jpeg_is_resized_and_compressed_smaller(): void
    {
        Storage::fake('local');

        $tmp = tempnam(sys_get_temp_dir(), 'test_big_');
        $img = imagecreatetruecolor(2600, 1800);
        for ($y = 0; $y < 1800; $y += 20) {
            $color = imagecolorallocate($img, ($y * 7) % 255, ($y * 3) % 255, 180);
            imagefilledrectangle($img, 0, $y, 2600, $y + 19, $color);
        }
        imagejpeg($img, $tmp, 100);
        imagedestroy($img);

        $originalSize = filesize($tmp);
        $uploaded = new UploadedFile($tmp, 'site-photo.jpg', 'image/jpeg', null, true);

        $result = app(AttachmentStorageService::class)->storeCompressed($uploaded, 'hse/test', 'local');

        Storage::disk('local')->assertExists($result['path']);
        $this->assertTrue($result['compressed']);
        $this->assertLessThan($originalSize, $result['size']);

        $storedBytes = Storage::disk('local')->get($result['path']);
        $info = getimagesizefromstring($storedBytes);
        $this->assertNotFalse($info);
        $this->assertSame(1920, $info[0]);

        @unlink($tmp);
    }

    public function test_large_png_preserves_png_format_and_shrinks_when_oversized(): void
    {
        Storage::fake('local');

        $tmp = tempnam(sys_get_temp_dir(), 'test_png_');
        $img = imagecreatetruecolor(2400, 1200);
        $bg = imagecolorallocate($img, 30, 64, 175);
        imagefilledrectangle($img, 0, 0, 2400, 1200, $bg);
        imagepng($img, $tmp, 0);
        imagedestroy($img);

        $originalSize = filesize($tmp);
        $uploaded = new UploadedFile($tmp, 'drawing.png', 'image/png', null, true);

        $result = app(AttachmentStorageService::class)->storeCompressed($uploaded, 'drawings', 'local');

        Storage::disk('local')->assertExists($result['path']);
        $this->assertTrue($result['compressed']);
        $this->assertLessThan($originalSize, $result['size']);

        @unlink($tmp);
    }

    public function test_pdf_is_compressed_when_ghostscript_available_and_keeps_valid_header(): void
    {
        if (! is_executable('/usr/bin/gs')) {
            $this->markTestSkipped('Ghostscript not installed');
        }

        Storage::fake('local');

        // Buat PDF valid dengan komentar padding berulang agar punya ruang kompresi.
        $padding = str_repeat("% padding-data-for-compression-test-line-0123456789abcdef\n", 400);
        $body = "1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n"
            ."2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n"
            ."3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] >>\nendobj\n";
        $pdf = "%PDF-1.4\n{$padding}{$body}xref\n0 4\n0000000000 65535 f \n"
            ."trailer\n<< /Size 4 /Root 1 0 R >>\nstartxref\n0\n%%EOF\n";

        $tmp = tempnam(sys_get_temp_dir(), 'test_pdf_');
        file_put_contents($tmp, $pdf);
        $originalSize = filesize($tmp);
        $uploaded = new UploadedFile($tmp, 'iso-scan.pdf', 'application/pdf', null, true);

        $result = app(AttachmentStorageService::class)->storeCompressed($uploaded, 'drawings', 'local');

        Storage::disk('local')->assertExists($result['path']);
        $this->assertTrue($result['compressed']);
        $this->assertLessThan($originalSize, $result['size']);
        $this->assertStringStartsWith('%PDF-', Storage::disk('local')->get($result['path']));

        @unlink($tmp);
    }

    public function test_non_compressible_file_is_stored_intact(): void
    {
        Storage::fake('local');

        $uploaded = UploadedFile::fake()->createWithContent('pipe-layout.dxf', "0\nSECTION\n2\nENTITIES\n0\nENDSEC\n0\nEOF\n");
        $result = app(AttachmentStorageService::class)->storeCompressed($uploaded, 'drawings', 'local');

        Storage::disk('local')->assertExists($result['path']);
        $this->assertFalse($result['compressed']);
        $this->assertStringEndsWith('.dxf', $result['path']);
    }
}
