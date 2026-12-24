<?php

use App\Http\Middleware\CompressResponseMiddleware;
use App\Http\Middleware\PermissionMiddleware;
use App\Http\Middleware\RoleMiddleware;
use App\Http\Middleware\SecurityHeadersMiddleware;
use App\Support\AccessDeniedMessage;
use Illuminate\Database\QueryException;
use Illuminate\Foundation\Application;
use Illuminate\Foundation\Configuration\Exceptions;
use Illuminate\Foundation\Configuration\Middleware;
use Illuminate\Http\Request;
use Symfony\Component\HttpKernel\Exception\HttpExceptionInterface;
use Symfony\Component\HttpKernel\Exception\NotFoundHttpException;

return Application::configure(basePath: dirname(__DIR__))
    ->withRouting(
        web: __DIR__.'/../routes/web.php',
        api: __DIR__.'/../routes/api.php',
        commands: __DIR__.'/../routes/console.php',
        health: '/up',
    )
    ->withMiddleware(function (Middleware $middleware): void {
        $middleware->append(SecurityHeadersMiddleware::class);
        $middleware->append(CompressResponseMiddleware::class);
        $middleware->alias([
            'role' => RoleMiddleware::class,
            'permission' => PermissionMiddleware::class,
        ]);
    })
    ->withExceptions(function (Exceptions $exceptions): void {
        $exceptions->shouldRenderJsonWhen(
            fn (Request $request) => $request->is('api/*') || $request->expectsJson(),
        );

        // 404 (termasuk ModelNotFoundException): jangan bocorkan nama class model PHP (P-12).
        $exceptions->render(function (NotFoundHttpException $e, Request $request) {
            if (! $request->is('api/*') && ! $request->expectsJson()) {
                return null;
            }

            return response()->json([
                'message' => 'Data yang diminta tidak ditemukan.',
            ], 404);
        });

        // 403 dari abort(): sembunyikan kode izin dan detail exception (E-05, P-12).
        $exceptions->render(function (HttpExceptionInterface $e, Request $request) {
            if ($e->getStatusCode() !== 403 || (! $request->is('api/*') && ! $request->expectsJson())) {
                return null;
            }

            return response()->json([
                'message' => AccessDeniedMessage::friendly($e->getMessage() ?: 'Akses ditolak.'),
            ], 403, $e->getHeaders());
        });

        $exceptions->render(function (QueryException $e, Request $request) {
            if (! $request->is('api/*') && ! $request->expectsJson()) {
                return null;
            }

            $sqlState = (string) ($e->errorInfo[0] ?? $e->getCode());
            $driverCode = (int) ($e->errorInfo[1] ?? 0);
            $rawMsg = (string) $e->getMessage();

            if ($driverCode === 1062 || str_contains($rawMsg, 'UNIQUE constraint failed') || str_contains($rawMsg, 'Duplicate entry')) {
                return response()->json([
                    'message' => 'Data duplikat: nilai yang dimasukkan sudah terdaftar.',
                ], 422);
            }

            if (
                $driverCode === 1451
                || $driverCode === 1452
                || $sqlState === '23000'
                || str_contains($rawMsg, 'FOREIGN KEY constraint failed')
                || str_contains($rawMsg, 'integrity constraint')
            ) {
                return response()->json([
                    'message' => 'Referensi data tidak valid atau masih digunakan oleh data lain.',
                ], 422);
            }

            report($e);

            return response()->json([
                'message' => 'Terjadi kesalahan pada database. Silakan hubungi administrator.',
            ], 500);
        });
    })->create();
