<?php

namespace Tests\Feature;

use Tests\TestCase;

class DemoLoginButtonsTest extends TestCase
{
    public function test_demo_accounts_are_hidden_without_explicit_flag(): void
    {
        foreach (['local', 'production'] as $environment) {
            $this->app['env'] = $environment;
            config(['app.demo_login' => false]);

            $this->get('/')
                ->assertOk()
                ->assertDontSee('PCM_DEMO_ACCOUNTS', false)
                ->assertDontSee('pcm123', false);
        }
    }

    public function test_demo_accounts_are_exposed_when_flag_is_enabled(): void
    {
        foreach (['local', 'production'] as $environment) {
            $this->app['env'] = $environment;
            config(['app.demo_login' => true]);

            $this->get('/')
                ->assertOk()
                ->assertSee('window.PCM_DEMO_ACCOUNTS', false)
                ->assertSee('superadmin@pcm.local', false)
                ->assertSee('hse@pcm.local', false);
        }
    }
}
