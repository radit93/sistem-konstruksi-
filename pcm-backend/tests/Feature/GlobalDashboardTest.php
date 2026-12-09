<?php

namespace Tests\Feature;

use App\Models\Joint;
use App\Models\TestPackage;
use App\Models\User;
use Tests\TestCase;

/**
 * Global Dashboard menampilkan ringkasan yang sama untuk semua role.
 */
class GlobalDashboardTest extends TestCase
{
    public function test_every_role_receives_the_same_overview_summary(): void
    {
        $this->actAs('project_manager');
        $reference = $this->getJson('/api/overview')->assertOk()->json();

        $this->assertSame(Joint::query()->count(), $reference['joints_total']);
        $this->assertSame(TestPackage::query()->count(), $reference['test_packages_total']);
        $this->assertArrayHasKey('joint_groups', $reference);
        $this->assertArrayHasKey('drawings', $reference);
        $this->assertArrayHasKey('stock_moves_recent', $reference);

        foreach (['engineer', 'material', 'fabrication', 'qaqc', 'testpackage', 'hse'] as $role) {
            $this->actAs($role);

            $this->assertEquals(
                $reference,
                $this->getJson('/api/overview')->assertOk()->json(),
                "Ringkasan Global Dashboard untuk role {$role} berbeda dari project manager."
            );
        }
    }

    private function actAs(string $role): User
    {
        $user = User::query()->where('role', $role)->where('email', 'like', '%@pcm.local')->firstOrFail();
        $this->app['auth']->forgetGuards();
        $this->actingAs($user, 'sanctum');

        return $user;
    }
}
