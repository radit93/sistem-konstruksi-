<?php

namespace App\Http\Middleware;

use Closure;
use Illuminate\Http\Request;
use Symfony\Component\HttpFoundation\BinaryFileResponse;
use Symfony\Component\HttpFoundation\Response;
use Symfony\Component\HttpFoundation\StreamedResponse;

/**
 * Kompresi gzip otomatis untuk respon teks/JSON >= 1 KB agar transfer jaringan
 * ringan dan target latensi rendah tetap terjaga di balik reverse proxy maupun PHP dev server.
 */
class CompressResponseMiddleware
{
    private const MIN_BYTES = 1024;

    public function handle(Request $request, Closure $next): Response
    {
        $response = $next($request);

        if (
            $response instanceof BinaryFileResponse
            || $response instanceof StreamedResponse
            || ! function_exists('gzencode')
            || ini_get('zlib.output_compression')
        ) {
            return $response;
        }

        if ($response->getStatusCode() < 200 || $response->getStatusCode() >= 300) {
            return $response;
        }

        if ($response->headers->has('Content-Encoding')) {
            return $response;
        }

        $accept = strtolower((string) $request->headers->get('Accept-Encoding', ''));
        if (! str_contains($accept, 'gzip')) {
            return $response;
        }

        $contentType = strtolower((string) $response->headers->get('Content-Type', ''));
        $compressible = str_contains($contentType, 'application/json')
            || str_contains($contentType, 'text/')
            || str_contains($contentType, 'javascript')
            || str_contains($contentType, 'svg+xml');

        if (! $compressible) {
            return $response;
        }

        $raw = $response->getContent();
        if (! is_string($raw) || strlen($raw) < self::MIN_BYTES) {
            return $response;
        }

        $compressed = gzencode($raw, 6);
        if ($compressed === false || strlen($compressed) >= strlen($raw)) {
            return $response;
        }

        $response->setContent($compressed);
        $response->headers->set('Content-Encoding', 'gzip');
        $response->headers->set('Vary', 'Accept-Encoding');
        $response->headers->set('Content-Length', (string) strlen($compressed));

        return $response;
    }
}
