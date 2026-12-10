<?php

namespace Tests\Feature;

use Tests\TestCase;

class DemoLoginButtonsTest extends TestCase
{
    public function test_demo_accounts_are_hidden_in_local_without_explicit_flag(): void
    {
        $this->app['env'] = 'local';
        config(['app.demo_login' => false]);

        $this->get('/')
            ->assertOk()
            ->assertDontSee('PCM_DEMO_ACCOUNTS', false)
            ->assertDontSee('pcm123', false);
    }

    public function test_demo_accounts_are_exposed_in_local_only_with_explicit_flag(): void
    {
        $this->app['env'] = 'local';
        config(['app.demo_login' => true]);

        $this->get('/')
            ->assertOk()
            ->assertSee('window.PCM_DEMO_ACCOUNTS', false)
            ->assertSee('hse@pcm.local', false);
    }

    public function test_demo_accounts_are_hidden_outside_local_environment(): void
    {
        $this->app['env'] = 'production';
        config(['app.demo_login' => true]);

        $this->get('/')
            ->assertOk()
            ->assertDontSee('PCM_DEMO_ACCOUNTS', false)
            ->assertDontSee('pcm123', false);
    }
}
