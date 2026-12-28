<?php

namespace Tests\Feature\NetKeep;

use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Http\Client\ConnectionException;
use Illuminate\Support\Facades\Http;
use Tests\TestCase;

class ReconcileEngineOutageTest extends TestCase
{
    use RefreshDatabase;

    public function test_reconcile_waits_for_the_next_run_while_the_engine_restarts(): void
    {
        Http::fake(fn () => throw new ConnectionException('Connection refused'));

        $this->artisan('netkeep:reconcile-backups')
            ->expectsOutputToContain('Oxidized')
            ->assertSuccessful();
    }
}
