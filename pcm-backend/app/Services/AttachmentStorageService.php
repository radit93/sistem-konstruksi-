<?php

namespace App\Services;

use Illuminate\Http\UploadedFile;
use Illuminate\Support\Facades\Storage;
use Illuminate\Support\Str;
use Symfony\Component\Process\Process;

/**
 * Menyimpan berkas lampiran dengan kompresi otomatis (gambar via GD, PDF via
 * Ghostscript) agar hemat ruang penyimpanan tanpa merusak pratinjau/unduhan.
 */
class AttachmentStorageService
{
    private const MAX_IMAGE_DIMENSION = 1920;

    private const JPEG_QUALITY = 78;

    private const WEBP_QUALITY = 78;

    private const PNG_COMPRESSION = 9;

    /**
     * Simpan berkas terkompresi ke disk Laravel.
     *
     * @return array{path: string, mime_type: string, size: int, compressed: bool}
     */
    public function storeCompressed(
        UploadedFile $file,
        string $directory,
        string $disk = 'local',
        ?string $filename = null,
        ?string $forcedExtension = null,
    ): array {
        $ext = strtolower((string) ($forcedExtension ?: $file->getClientOriginalExtension()));
        $safeDir = trim($directory, '/');
        $safeName = $filename ?: (Str::uuid()->toString().($ext !== '' ? '.'.$ext : ''));
        $targetPath = $safeDir !== '' ? $safeDir.'/'.$safeName : $safeName;

        $sourcePath = $file->getRealPath();
        $originalMime = (string) ($file->getMimeType() ?: 'application/octet-stream');
        $originalSize = (int) ($file->getSize() ?: ($sourcePath && is_file($sourcePath) ? filesize($sourcePath) : 0));

        if (! $sourcePath || ! is_file($sourcePath)) {
            $storedPath = $file->storeAs($safeDir, $safeName, $disk);

            return [
                'path' => $storedPath,
                'mime_type' => $originalMime,
                'size' => $originalSize,
                'compressed' => false,
            ];
        }

        $compressedTemp = null;
        if (in_array($ext, ['jpg', 'jpeg', 'png', 'webp'], true)) {
            $compressedTemp = $this->compressImage($sourcePath, $ext, $originalSize);
        } elseif ($ext === 'pdf') {
            $compressedTemp = $this->compressPdf($sourcePath, $originalSize);
        }

        try {
            $finalSource = $compressedTemp ?: $sourcePath;
            $finalSize = (int) (filesize($finalSource) ?: $originalSize);
            $stream = fopen($finalSource, 'rb');
            if ($stream !== false) {
                try {
                    Storage::disk($disk)->put($targetPath, $stream);
                } finally {
                    fclose($stream);
                }
            } else {
                Storage::disk($disk)->put($targetPath, (string) file_get_contents($finalSource));
            }

            return [
                'path' => $targetPath,
                'mime_type' => $originalMime,
                'size' => $finalSize,
                'compressed' => $compressedTemp !== null,
            ];
        } finally {
            if ($compressedTemp && is_file($compressedTemp)) {
                @unlink($compressedTemp);
            }
        }
    }

    private function compressImage(string $sourcePath, string $ext, int $originalSize): ?string
    {
        if (! extension_loaded('gd') || $originalSize <= 0) {
            return null;
        }

        $raw = @file_get_contents($sourcePath);
        if ($raw === false || $raw === '') {
            return null;
        }

        $image = @imagecreatefromstring($raw);
        if (! $image instanceof \GdImage) {
            return null;
        }

        $tmpOut = null;
        try {
            if (in_array($ext, ['jpg', 'jpeg'], true)) {
                $image = $this->applyExifOrientation($image, $sourcePath);
            }

            $image = $this->resizeIfNeeded($image, in_array($ext, ['png', 'webp'], true));

            if (in_array($ext, ['jpg', 'jpeg'], true)) {
                imageinterlace($image, true);
            } elseif (in_array($ext, ['png', 'webp'], true)) {
                imagealphablending($image, false);
                imagesavealpha($image, true);
            }

            $tmpBase = tempnam(sys_get_temp_dir(), 'pcm_img_');
            if ($tmpBase === false) {
                return null;
            }
            $tmpOut = $tmpBase;

            $ok = match ($ext) {
                'jpg', 'jpeg' => @imagejpeg($image, $tmpOut, self::JPEG_QUALITY),
                'png' => @imagepng($image, $tmpOut, self::PNG_COMPRESSION),
                'webp' => function_exists('imagewebp') ? @imagewebp($image, $tmpOut, self::WEBP_QUALITY) : false,
                default => false,
            };

            if (! $ok || ! is_file($tmpOut)) {
                if (is_file($tmpOut)) {
                    @unlink($tmpOut);
                }

                return null;
            }

            clearstatcache(true, $tmpOut);
            $newSize = filesize($tmpOut);
            if ($newSize === false || $newSize <= 0 || $newSize >= $originalSize) {
                @unlink($tmpOut);

                return null;
            }

            return $tmpOut;
        } finally {
            imagedestroy($image);
        }
    }

    private function applyExifOrientation(\GdImage $image, string $sourcePath): \GdImage
    {
        if (! function_exists('exif_read_data')) {
            return $image;
        }

        $exif = @exif_read_data($sourcePath);
        $orientation = (int) ($exif['Orientation'] ?? 1);
        $angle = match ($orientation) {
            3 => 180,
            6 => -90,
            8 => 90,
            default => 0,
        };

        if ($angle === 0) {
            return $image;
        }

        $rotated = @imagerotate($image, $angle, 0);
        if ($rotated instanceof \GdImage) {
            imagedestroy($image);

            return $rotated;
        }

        return $image;
    }

    private function resizeIfNeeded(\GdImage $image, bool $preserveAlpha): \GdImage
    {
        $width = imagesx($image);
        $height = imagesy($image);
        $longest = max($width, $height);

        if ($longest <= self::MAX_IMAGE_DIMENSION || $width <= 0 || $height <= 0) {
            return $image;
        }

        $scale = self::MAX_IMAGE_DIMENSION / $longest;
        $newWidth = max(1, (int) round($width * $scale));
        $newHeight = max(1, (int) round($height * $scale));

        $canvas = imagecreatetruecolor($newWidth, $newHeight);
        if (! $canvas instanceof \GdImage) {
            return $image;
        }

        if ($preserveAlpha) {
            imagealphablending($canvas, false);
            imagesavealpha($canvas, true);
            $transparent = imagecolorallocatealpha($canvas, 0, 0, 0, 127);
            imagefilledrectangle($canvas, 0, 0, $newWidth, $newHeight, $transparent);
        }

        imagecopyresampled($canvas, $image, 0, 0, 0, 0, $newWidth, $newHeight, $width, $height);
        imagedestroy($image);

        return $canvas;
    }

    private function compressPdf(string $sourcePath, int $originalSize): ?string
    {
        $gs = $this->resolveGhostscriptBinary();
        if (! $gs || $originalSize <= 0) {
            return null;
        }

        $tmpOut = tempnam(sys_get_temp_dir(), 'pcm_pdf_');
        if ($tmpOut === false) {
            return null;
        }

        try {
            $process = new Process([
                $gs,
                '-sDEVICE=pdfwrite',
                '-dCompatibilityLevel=1.4',
                '-dPDFSETTINGS=/ebook',
                '-dNOPAUSE',
                '-dQUIET',
                '-dBATCH',
                '-dSAFER',
                '-sOutputFile='.$tmpOut,
                $sourcePath,
            ]);
            $process->setTimeout(25);
            $process->run();

            if (! $process->isSuccessful() || ! is_file($tmpOut)) {
                @unlink($tmpOut);

                return null;
            }

            clearstatcache(true, $tmpOut);
            $newSize = filesize($tmpOut);
            if ($newSize === false || $newSize <= 0 || $newSize >= $originalSize) {
                @unlink($tmpOut);

                return null;
            }

            $head = @file_get_contents($tmpOut, false, null, 0, 5);
            if ($head !== '%PDF-') {
                @unlink($tmpOut);

                return null;
            }

            return $tmpOut;
        } catch (\Throwable) {
            if (is_file($tmpOut)) {
                @unlink($tmpOut);
            }

            return null;
        }
    }

    private function resolveGhostscriptBinary(): ?string
    {
        foreach (['/usr/bin/gs', '/usr/local/bin/gs'] as $candidate) {
            if (is_executable($candidate)) {
                return $candidate;
            }
        }

        return null;
    }
}
