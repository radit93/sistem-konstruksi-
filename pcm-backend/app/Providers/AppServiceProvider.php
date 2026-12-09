<?php

namespace App\Providers;

use App\Models\User;
use Illuminate\Cache\RateLimiting\Limit;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Gate;
use Illuminate\Support\Facades\RateLimiter;
use Illuminate\Support\ServiceProvider;
use Laravel\Sanctum\Sanctum;

class AppServiceProvider extends ServiceProvider
{
    /**
     * Register any application services.
     */
    public function register(): void
    {
        //
    }

    /**
     * Bootstrap any application services.
     */
    public function boot(): void
    {
        // The one explicit bypass in the access model. Every other grant comes
        // from the permission_role table. Returning null (not false) lets the
        // normal checks run for everyone else.
        Gate::before(function (User $user) {
            return $user->isSuperAdmin() ? true : null;
        });

        // Akun yang dinonaktifkan kehilangan akses saat itu juga, bukan baru
        // pada login berikutnya.
        Sanctum::authenticateAccessTokensUsing(
            fn ($token, bool $isValid): bool => $isValid && (bool) $token->tokenable?->is_active
        );

        RateLimiter::for('login', function (Request $request) {
            $email = strtolower(trim((string) $request->input('email', '')));
            $key = ($email !== '' ? $email : 'no-email').'|'.$request->ip();
            $reply = fn (Request $req, array $headers) => response()->json([
                'message' => 'Terlalu banyak percobaan login. Silakan tunggu 1 menit sebelum mencoba lagi.',
            ], 429, $headers);

            return [
                Limit::perMinute(5)->by($key)->response($reply),
                Limit::perMinute(20)->by('login-ip|'.$request->ip())->response($reply),
            ];
        });

        RateLimiter::for('api', function (Request $request) {
            $key = $request->user()?->id ? 'api-user|'.$request->user()->id : 'api-ip|'.$request->ip();

            return Limit::perMinute(120)->by($key)->response(function (Request $req, array $headers) {
                return response()->json([
                    'message' => 'Terlalu banyak permintaan ke server. Silakan coba lagi sebentar.',
                ], 429, $headers);
            });
        });
    }
}
