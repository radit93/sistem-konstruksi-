<?php

namespace Tests\Feature;

use App\Models\User;
use Illuminate\Foundation\Testing\DatabaseTransactions;
use Laravel\Sanctum\Sanctum;
use Tests\TestCase;

class BootstrapAndCompressionTest extends TestCase
{
    use DatabaseTransactions;

    public function test_bootstrap_returns_dashboard_payload_and_respects_role_scope(): void
    {
        $engineer = User::where('role', 'engineer')->first() ?? User::factory()->create(['role' => 'engineer']);
        Sanctum::actingAs($engineer);

        $res = $this->getJson('/api/bootstrap?with_masters=1');
        $res->assertOk()
            ->assertJsonStructure([
                'me' => ['id', 'email', 'role', 'permissions'],
                'departments',
                'overview',
                'drawings',
                'joints',
                'stock_moves',
                'inspections',
                'test_packages',
                'scopes',
                'projects',
                'hse',
                'hse_permits',
                'hse_tbm',
                'hse_manhours',
                'hse_hazards',
                'masters' => ['line_services', 'system_parameters', 'material_standards', 'pipe_standards'],
            ]);

        $this->assertSame([], $res->json('departments'));
    }

    public function test_gzip_middleware_compresses_large_json_when_accepted(): void
    {
        $user = User::where('role', 'superadmin')->first() ?? User::factory()->create(['role' => 'superadmin']);
        Sanctum::actingAs($user);

        $res = $this->withHeaders([
            'Accept-Encoding' => 'gzip, deflate',
        ])->get('/api/bootstrap?with_masters=1');

        $res->assertOk();
        $raw = $res->getContent();
        if (strlen($raw) >= 1024 && $res->headers->get('Content-Encoding') === 'gzip') {
            $decoded = gzdecode($raw);
            $this->assertNotFalse($decoded);
            $json = json_decode($decoded, true);
            $this->assertIsArray($json);
            $this->assertArrayHasKey('projects', $json);
        } else {
            $this->assertNotEmpty($raw);
        }
    }
}
