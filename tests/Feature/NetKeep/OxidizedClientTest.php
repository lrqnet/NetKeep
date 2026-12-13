<?php

namespace Tests\Feature\NetKeep;

use App\Enums\UserRole;
use App\Models\User;
use App\Services\OxidizedClient;
use App\Services\SandboxOxidizedClient;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Http\Client\ConnectionException;
use Illuminate\Http\Client\Factory;
use Illuminate\Http\Client\Request;
use Illuminate\Support\Facades\Http;
use Tests\TestCase;

class OxidizedClientTest extends TestCase
{
    use RefreshDatabase;

    public function test_dashboard_defers_engine_health_and_does_not_expose_transport_errors(): void
    {
        $user = User::factory()->create(['role' => UserRole::Viewer]);
        Http::swap(new Factory);
        Http::fake(fn () => throw new ConnectionException('private transport details'));
        $response = $this->actingAs($user)->get('/dashboard');
        $response->assertInertia(fn ($page) => $page->component('dashboard')->missing('engine')
            ->loadDeferredProps('engine', fn ($deferred) => $deferred->where('engine.ok', false)->missing('engine.error')));
        $this->assertStringNotContainsString('private transport details', $response->getContent());
    }

    public function test_clients_read_the_json_nodes_endpoint(): void
    {
        config([
            'netkeep.oxidized.url' => 'http://oxidized:8888',
            'netkeep.sandbox.url' => 'http://sandbox:8888',
        ]);
        Http::swap(new Factory);
        Http::fake(function (Request $request) {
            $body = str_contains($request->url(), 'sandbox')
                ? [['name' => 'sandbox-device-uuid']]
                : [
                    ['name' => '__netkeep_bootstrap__'],
                    ['name' => 'device-uuid'],
                ];

            return Http::response($body, 200, ['Content-Type' => 'application/json']);
        });

        $this->assertSame(
            [['name' => 'device-uuid']],
            app(OxidizedClient::class)->nodes(),
        );
        $this->assertSame(
            [['name' => 'sandbox-device-uuid']],
            app(SandboxOxidizedClient::class)->nodes(),
        );
        Http::assertSentCount(2);
        Http::assertSent(
            fn (Request $request): bool => $request->url() === 'http://oxidized:8888/nodes.json',
        );
        Http::assertSent(
            fn (Request $request): bool => $request->url() === 'http://sandbox:8888/nodes.json',
        );
    }

    public function test_invalid_responses_never_report_healthy_or_confirm_collection(): void
    {
        Http::swap(new Factory);
        $sequence = Http::fakeSequence();
        $payloads = ['<html>ok</html>', '{}', '{"0":"ok"}', '["error"]', '[false]', '[{}]', '[{"name":""}]',
            '[{"name":"router"},{"name":"router"}]'];
        foreach ($payloads as $body) {
            for ($request = 0; $request < 5; $request++) {
                $sequence->push($body);
            }
        }

        $primary = app(OxidizedClient::class);
        $sandbox = app(SandboxOxidizedClient::class);
        foreach ($payloads as $body) {
            $this->assertSame(['ok' => false, 'status' => 200, 'nodes' => 0], $primary->health(), $body);
            $this->assertSame([], $primary->nodes());
            $this->assertSame([], $sandbox->nodes());
            $this->assertFalse($primary->collect('router', 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee'));
            $this->assertFalse($sandbox->collect('router'));
        }
        Http::assertSentCount(count($payloads) * 5);
    }

    public function test_only_the_web_api_reload_acknowledgement_is_accepted(): void
    {
        Http::swap(new Factory);
        Http::fakeSequence()->push('reloaded list of nodes')->push('<html>OK</html>')
            ->push('reloaded list of nodes')->push(['ok']);
        foreach ([app(OxidizedClient::class), app(SandboxOxidizedClient::class)] as $client) {
            $this->assertTrue($client->reload());
            $this->assertFalse($client->reload());
        }
        Http::assertSentCount(4);
    }

    public function test_health_excludes_the_bootstrap_node_and_counts_exact_names(): void
    {
        Http::swap(new Factory);
        Http::fakeSequence()
            ->push([['name' => '__netkeep_bootstrap__'], ['name' => 'router'], ['name' => 'router-10']])
            ->push(['ok']);
        $primary = app(OxidizedClient::class);
        $this->assertSame(['ok' => true, 'status' => 200, 'nodes' => 2], $primary->health());
        $this->assertTrue($primary->collect('router', 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee'));
    }

    public function test_collection_identifies_each_attempt_and_does_not_retry_a_missing_node(): void
    {
        config([
            'netkeep.oxidized.url' => 'http://oxidized:8888',
            'netkeep.sandbox.url' => 'http://sandbox:8888',
        ]);
        Http::swap(new Factory);
        Http::fakeSequence()->pushStatus(404)->pushStatus(400)->push(['ok'])->push(['ok']);
        $uuid = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee';
        $this->assertFalse(app(OxidizedClient::class)->collect('missing', $uuid));
        $this->assertFalse(app(OxidizedClient::class)->collect('invalid', $uuid));
        $this->assertTrue(app(SandboxOxidizedClient::class)->collect('diagnostic', $uuid));
        $this->assertTrue(app(SandboxOxidizedClient::class)->collect('model'));
        Http::assertSentCount(4);
        foreach (['oxidized' => 'missing', 'sandbox' => 'diagnostic'] as $host => $node) {
            Http::assertSent(fn (Request $request): bool => $request->method() === 'PUT'
                && $request->url() === "http://{$host}:8888/node/next/{$node}.json"
                && $request->hasHeader('Content-Type', 'application/json')
                && $request->data() === ['from' => 'netkeep:'.$uuid]);
        }
        Http::assertSent(fn (Request $request): bool => $request->url() === 'http://sandbox:8888/node/next/model.json'
            && $request->data() === ['from' => 'netkeep:model-test']);
    }

    public function test_sandbox_client_restarts_the_engine_through_authenticated_controller(): void
    {
        config([
            'netkeep.oxidized.token' => 'internal-test-token',
            'netkeep.sandbox.url' => 'http://sandbox:8888',
            'netkeep.sandbox.control_url' => 'http://sandbox:8890',
        ]);
        Http::swap(new Factory);
        Http::fake(fn (Request $request) => str_ends_with($request->url(), '/restart')
            ? Http::response(status: 204)
            : Http::response([['name' => 'sandbox-device-uuid']], 200));

        $this->assertTrue(app(SandboxOxidizedClient::class)->restart());
        Http::assertSentCount(2);
        Http::assertSent(fn (Request $request): bool => $request->url() === 'http://sandbox:8890/restart'
            && $request->method() === 'POST'
            && $request->body() === ''
            && $request->header('Host') === ['sandbox']
            && $request->header('X-NetKeep-Token') === ['internal-test-token']);
        Http::assertSent(fn (Request $request): bool => $request->url() === 'http://sandbox:8888/nodes.json');
    }
}
