<?php

namespace Tests\Feature\Api;

use App\Enums\UserRole;
use App\Models\InventorySource;
use App\Models\User;
use App\Services\OutboundUrlGuard;
use Illuminate\Support\Facades\Route;
use Laravel\Passport\AccessToken;
use Laravel\Passport\Passport;

class HardeningTest extends ApiTestCase
{
    private const SOURCE = ['type' => 'netbox', 'name' => 'Demo', 'base_url' => 'https://inventory.example.test', 'sync_interval' => 3600, 'token' => 'original', 'enabled' => true];

    public function test_inventory_origin_requires_a_replacement_token(): void
    {
        [, $token] = $this->tokenFor(UserRole::Administrator, ['integrations:write']);
        $this->mock(OutboundUrlGuard::class, fn ($mock) => $mock->shouldReceive('assertAllowed'));
        $path = '/integrations/inventory';
        $url = $path.'/'.$this->api('POST', $path, $token, self::SOURCE)->assertCreated()->json('data.id');
        foreach (['https://other.example.test', 'http://inventory.example.test', 'https://inventory.example.test:8443'] as $target) {
            $this->api('PATCH', $url, $token, ['base_url' => $target])->assertUnprocessable()->assertJsonValidationErrors('token');
        }
        $this->api('PATCH', $url, $token, ['base_url' => 'https://INVENTORY.example.test:443/path', 'token' => ''])->assertOk();
        $this->assertSame('original', InventorySource::sole()->token);
        $this->api('PATCH', $url, $token, ['base_url' => 'https://other.example.test', 'token' => 'replacement'])->assertOk();
        $this->assertSame('replacement', InventorySource::sole()->token);
    }

    public function test_panel_rejects_a_blank_token_on_origin_change(): void
    {
        $this->mock(OutboundUrlGuard::class, fn ($mock) => $mock->shouldReceive('assertAllowed'));
        $source = InventorySource::create(self::SOURCE);
        $this->actingAs(User::factory()->create(['role' => UserRole::Administrator]))
            ->putJson('https://netkeep.example.test/integrations/inventory/'.$source->id, ['base_url' => 'https://other.example.test', 'token' => ' '] + self::SOURCE)
            ->assertUnprocessable()->assertJsonValidationErrors('token');
    }

    public function test_replay_checks_current_scope(): void
    {
        [$user, $token] = $this->tokenFor(UserRole::Administrator, ['integrations:write']);
        $this->mock(OutboundUrlGuard::class, fn ($mock) => $mock->shouldReceive('assertAllowed'));
        $send = fn () => $this->api('POST', '/integrations/inventory', $token, self::SOURCE, ['Idempotency-Key' => 'create']);
        $send()->assertCreated();
        $send()->assertHeader('Idempotent-Replayed', 'true');
        $user->tokens()->update(['abilities' => json_encode(['integrations:read'])]);
        $send()->assertForbidden()->assertHeaderMissing('Idempotent-Replayed');
    }

    public function test_query_is_part_of_the_request_hash(): void
    {
        [, $token] = $this->tokenFor(UserRole::Administrator, ['integrations:write']);
        $this->mock(OutboundUrlGuard::class, fn ($mock) => $mock->shouldReceive('assertAllowed'));
        $send = fn (int $page) => $this->api('POST', '/integrations/inventory?page='.$page, $token, self::SOURCE, ['Idempotency-Key' => 'create']);
        $send(1)->assertCreated();
        $send(2)->assertUnprocessable();
    }

    public function test_oauth_replays_are_bound_to_client_and_access_token(): void
    {
        Route::post('/probe', fn () => response()->json(['ok' => true]))->middleware('api.idempotent');
        $user = User::factory()->create();
        Route::matched(fn ($event) => $event->request->attributes->set('netkeep.oauth_client_id', $event->request->header('X-Test-Client')));
        $send = function (string $client, string $id) use ($user) {
            $user->withAccessToken(new AccessToken(['oauth_access_token_id' => $id]));

            return $this->actingAs($user)->postJson('/probe', [], ['Idempotency-Key' => 'same', 'X-Test-Client' => $client])->assertOk();
        };
        $send('a', '1')->assertHeaderMissing('Idempotent-Replayed');
        $send('a', '1')->assertHeader('Idempotent-Replayed', 'true');
        $send('a', '2')->assertHeaderMissing('Idempotent-Replayed');
        $send('b', '2')->assertHeaderMissing('Idempotent-Replayed');
    }

    public function test_mcp_discards_the_passport_cookie_before_authentication(): void
    {
        $original = Passport::cookie();
        $this->beforeApplicationDestroyed(fn () => Passport::cookie($original));
        Passport::cookie('custom_passport');
        Route::get('/mcp/probe', fn () => response()->json(['cookie' => request()->cookie(Passport::cookie())]))->middleware('api.prepare:mcp');
        $this->withUnencryptedCookie(Passport::cookie(), 'value')->get('https://netkeep.example.test/mcp/probe')->assertJsonPath('cookie', null);
    }
}
