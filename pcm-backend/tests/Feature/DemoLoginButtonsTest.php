<?php

namespace Tests\Feature;

use Tests\TestCase;

class DemoLoginButtonsTest extends TestCase
{
    public function test_demo_accounts_are_exposed_in_local_environment(): void
    {
        $this->app['env'] = 'local';

        $this->get('/')
            ->assertOk()
            ->assertSee('window.PCM_DEMO_ACCOUNTS', false)
            ->assertSee('hse@pcm.local', false);
    }

    public function test_demo_accounts_are_hidden_outside_local_environment(): void
    {
        $this->app['env'] = 'production';

        $this->get('/')
            ->assertOk()
            ->assertDontSee('PCM_DEMO_ACCOUNTS', false)
            ->assertDontSee('pcm123', false);
    }
}
