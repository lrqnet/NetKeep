<?php

namespace Tests\Feature\Mcp;

use App\Enums\ApiScope;
use App\Enums\UserRole;
use App\Mcp\Resources\Me;
use App\Mcp\Resources\OpenApi;
use App\Mcp\Servers\NetKeepServer;
use App\Models\Device;
use Illuminate\Support\Str;
use Laravel\Mcp\Server\Transport\FakeTransporter;
use Laravel\Mcp\Server\Transport\StdioTransport;
use RuntimeException;
use Tests\Feature\Api\ApiTestCase;

class NetKeepServerTest extends ApiTestCase
{
    private function server(UserRole $role, array $scopes): NetKeepServer
    {
        [$user] = $this->tokenFor($role, $scopes);
        $this->actingAs($user->withAccessToken($user->tokens()->firstOrFail()));
        $server = new NetKeepServer(new FakeTransporter);
        $server->start();

        return $server;
    }

    public function test_every_operation_has_a_tool_and_resolved_schema(): void
    {
        $tools = $this->server(UserRole::Owner, ApiScope::values())->createContext()->tools()->keyBy(fn ($tool) => $tool->name());
        $names = [];
        foreach (OpenApi::document()['paths'] as $operations) {
            foreach ($operations as $operation) {
                $names[] = Str::snake($operation['operationId']);
            }
        }
        $this->assertEqualsCanonicalizing($names, $tools->keys()->all());
        $this->assertStringNotContainsString('$ref', $tools->toJson());
        $this->assertSame('integer', $tools['get_device']->toArray()['inputSchema']['properties']['device']['type']);
        $this->assertTrue($tools['delete_device']->toArray()['annotations']['destructiveHint']);
        NetKeepServer::resource(Me::class)->assertSee(['owner', 'devices:read']);
        NetKeepServer::resource(OpenApi::class)->assertSee('listDevices');
    }

    public function test_http_filters_by_scope_and_role_and_denies_hidden_calls(): void
    {
        [, $token] = $this->tokenFor(UserRole::Viewer, ['devices:read', 'devices:write']);
        $url = 'https://netkeep.example.test/mcp';
        $rpc = ['jsonrpc' => '2.0', 'id' => 1];
        $list = $this->withToken($token)->postJson($url, $rpc + ['method' => 'tools/list'])->assertOk();
        $this->assertEqualsCanonicalizing(['list_devices', 'get_device', 'list_device_collections', 'show_collection_run', 'list_collection_run_events', 'get_me'], array_column($list->json('result.tools'), 'name'));
        $this->postJson($url, $rpc + ['method' => 'tools/call', 'params' => ['name' => 'get_me']])
            ->assertJsonPath('result.structuredContent.data.user.role', 'viewer');
        $this->postJson($url, $rpc + ['method' => 'tools/call', 'params' => ['name' => 'list_sites']])->assertJsonPath('error.code', -32602);
    }

    public function test_write_read_and_approval_use_the_api_and_preserve_the_token(): void
    {
        $tools = $this->server(UserRole::Administrator, ['devices:read', 'devices:write', 'devices:approve'])->createContext()->tools()->keyBy(fn ($tool) => $tool->name());
        $input = ['name' => 'core-01', 'ip_address' => '192.0.2.10', 'port' => 22, 'transport' => 'ssh', 'oxidized_model' => 'ios', 'backup_interval' => 3600, 'timeout' => 20, 'idempotency_key' => 'fictional-key'];
        NetKeepServer::tool($tools['create_device'], $input)->assertHasNoErrors()->assertStructuredContentPath('data.name', 'core-01');
        NetKeepServer::tool($tools['create_device'], $input)->assertHasNoErrors();
        $device = Device::query()->sole();
        $this->assertDatabaseHas('audit_events', ['origin' => 'mcp', 'api_token_id' => auth()->user()->currentAccessToken()->id, 'subject_id' => $device->id]);
        NetKeepServer::tool($tools['list_devices'], ['search' => 'core'])->assertStructuredContentPath('data.0.name', 'core-01');
        NetKeepServer::tool($tools['update_device'], ['device' => $device->id, 'if_match' => '"stale"'])
            ->assertHasErrors()->assertSee('precondition_failed');
        NetKeepServer::tool($tools['request_device_approval'], ['device' => $device->id])->assertSee('/approvals')->assertStructuredContentPath('data.origin', 'mcp')->assertStructuredContentPath('data.status', 'pending');
        NetKeepServer::tool($tools['create_device'], ['ip_address' => 'invalid'])->assertHasErrors()->assertSee(['validation_failed', 'ip_address']);
    }

    public function test_http_cannot_supply_internal_identity(): void
    {
        [$user] = $this->tokenFor(UserRole::Owner, ApiScope::values());
        $this->withHeader('netkeep.internal_user', (string) $user->id)->getJson(self::BASE.'/me?netkeep.internal_user='.$user->id)->assertUnauthorized();
        $this->postJson(self::BASE.'/devices', ['netkeep.internal_user' => $user->toArray()])->assertUnauthorized();
    }

    public function test_stdio_checks_tokens_and_loopback(): void
    {
        [, $expired] = $this->tokenFor(UserRole::Viewer, [], ['expires_at' => now()->subMinute()]);
        [, $blocked] = $this->tokenFor(UserRole::Viewer, [], ['allowed_cidrs' => ['192.0.2.0/24']]);
        [$user, $valid] = $this->tokenFor(UserRole::Viewer, [], ['allowed_cidrs' => ['127.0.0.1/32']]);
        $original = $_ENV['NETKEEP_MCP_TOKEN'] ?? null;
        try {
            foreach (['', $expired, $blocked] as $token) {
                $_ENV['NETKEEP_MCP_TOKEN'] = $token;
                try {
                    (new NetKeepServer(new StdioTransport))->start();
                    $this->fail('Unexpected authentication');
                } catch (RuntimeException $e) {
                    $this->assertSame(__('mcp.token'), $e->getMessage());
                }
            }
            $_ENV['NETKEEP_MCP_TOKEN'] = $valid;
            $server = new NetKeepServer(new StdioTransport);
            $server->start();
            $this->assertSame('get_me', $server->createContext()->tools()->sole()->name());
            $user->tokens()->delete();
            $this->expectException(RuntimeException::class);
            $this->expectExceptionMessage(__('mcp.token'));
            $server->handle('{}');
        } finally {
            unset($_ENV['NETKEEP_MCP_TOKEN']);
            if ($original !== null) {
                $_ENV['NETKEEP_MCP_TOKEN'] = $original;
            }
        }
    }
}
