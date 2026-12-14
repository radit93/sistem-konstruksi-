<?php

namespace App\Services;

use Illuminate\Support\Facades\Process;
use Illuminate\Support\Facades\Storage;

/**
 * Mengubah berkas isometrik (PDF halaman 1, JPG, PNG, WEBP, GIF) menjadi JPEG kecil
 * untuk ditempel di Excel. Berkas CAD atau jenis lain mengembalikan null.
 * Pemanggil wajib menghapus berkas sementara lewat cleanup().
 */
class DrawingImageRenderer
{
    private const MAX_WIDTH = 1400;

    private const IMAGE_EXTENSIONS = ['jpg', 'jpeg', 'png', 'webp', 'gif'];

    /** @var list<string> */
    private array $temporary = [];

    /**
     * @return array{path: string, width: int, height: int}|null
     */
    public function render(?string $scanPath): ?array
    {
        $source = $this->resolve((string) $scanPath);
        if ($source === null) {
            return null;
        }

        $extension = strtolower(pathinfo($source, PATHINFO_EXTENSION));
        if ($extension === 'pdf') {
            $source = $this->firstPdfPage($source);
            if ($source === null) {
                return null;
            }
        } elseif (! in_array($extension, self::IMAGE_EXTENSIONS, true)) {
            return null;
        }

        return $this->toJpeg($source);
    }

    /** Hapus semua berkas sementara yang dibuat render(). */
    public function cleanup(): void
    {
        foreach ($this->temporary as $path) {
            @unlink($path);
        }
        $this->temporary = [];
    }

    /** Path berkas di disk; hanya folder drawings milik aplikasi yang diterima. */
    private function resolve(string $scanPath): ?string
    {
        if ($scanPath === '' || str_contains($scanPath, '..')) {
            return null;
        }
        if (str_starts_with($scanPath, 'drawings/') && Storage::disk('local')->exists($scanPath)) {
            return Storage::disk('local')->path($scanPath);
        }
        if (str_starts_with($scanPath, '/storage/drawings/')) {
            $relative = ltrim(substr($scanPath, strlen('/storage/')), '/');
            if (Storage::disk('public')->exists($relative)) {
                return Storage::disk('public')->path($relative);
            }
        }

        return null;
    }

    private function firstPdfPage(string $pdf): ?string
    {
        $prefix = $this->temporaryPath('iso-pdf');
        $result = Process::timeout(30)->run(['pdftoppm', '-f', '1', '-l', '1', '-singlefile', '-png', '-scale-to', (string) self::MAX_WIDTH, $pdf, $prefix]);
        $png = $prefix.'.png';
        if (! $result->successful() || ! is_file($png)) {
            return null;
        }
        $this->temporary[] = $png;

        return $png;
    }

    /**
     * @return array{path: string, width: int, height: int}|null
     */
    private function toJpeg(string $source): ?array
    {
        $info = @getimagesize($source);
        if ($info === false) {
            return null;
        }
        $image = match ($info[2]) {
            IMAGETYPE_JPEG => @imagecreatefromjpeg($source),
            IMAGETYPE_PNG => @imagecreatefrompng($source),
            IMAGETYPE_WEBP => @imagecreatefromwebp($source),
            IMAGETYPE_GIF => @imagecreatefromgif($source),
            default => false,
        };
        if ($image === false) {
            return null;
        }

        $width = imagesx($image);
        $height = imagesy($image);
        $scale = min(1, self::MAX_WIDTH / max(1, $width));
        $targetWidth = max(1, (int) round($width * $scale));
        $targetHeight = max(1, (int) round($height * $scale));

        // Latar putih supaya PNG transparan tidak menjadi hitam di JPEG.
        $canvas = imagecreatetruecolor($targetWidth, $targetHeight);
        imagefill($canvas, 0, 0, imagecolorallocate($canvas, 255, 255, 255));
        imagecopyresampled($canvas, $image, 0, 0, 0, 0, $targetWidth, $targetHeight, $width, $height);

        $path = $this->temporaryPath('iso-img').'.jpg';
        imagejpeg($canvas, $path, 80);
        $this->temporary[] = $path;

        return ['path' => $path, 'width' => $targetWidth, 'height' => $targetHeight];
    }

    private function temporaryPath(string $prefix): string
    {
        $path = tempnam(sys_get_temp_dir(), $prefix);
        @unlink($path);

        return $path;
    }
}
