<?php

namespace App\Http\Middleware;

use App\Support\AccessDeniedMessage;
use Closure;
use Illuminate\Http\Request;
use Symfony\Component\HttpFoundation\Response;

class PermissionMiddleware
{
    public function handle(Request $request, Closure $next, string $permission): Response
    {
        $user = $request->user();

        if (! $user || ! $user->hasPermission($permission)) {
            return response()->json([
                'message' => AccessDeniedMessage::friendly('Akses ditolak: butuh izin '.$permission),
            ], 403);
        }

        return $next($request);
    }
}
