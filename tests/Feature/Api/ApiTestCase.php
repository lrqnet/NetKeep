<?php

namespace Tests\Feature\Api;

use App\Enums\UserRole;
use App\Models\Organization;
use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Testing\TestResponse;
use Tests\TestCase;

abstract class ApiTestCase extends TestCase
{
    use RefreshDatabase;

    protected const BASE = 'https://netkeep.example.test/api/v1';

    protected function setUp(): void
    {
        parent::setUp();
        Organization::query()->firstOrFail()->update(['canonical_url' => 'https://netkeep.example.test']);
    }

    /**
     * @param  list<string>  $scopes
     * @param  array<string, mixed>  $attributes
     * @return array{User, string}
     */
    protected function tokenFor(UserRole $role, array $scopes, array $attributes = []): array
    {
        $user = User::factory()->create(['role' => $role]);
        $token = $user->createToken('test', $scopes, now()->addDays(30));
        if ($attributes !== []) {
            $token->accessToken->forceFill($attributes)->save();
        }

        return [$user, $token->plainTextToken];
    }

    /**
     * @param  array<string, mixed>  $data
     * @param  array<string, string>  $headers
     */
    protected function api(string $method, string $path, string $token, array $data = [], array $headers = []): TestResponse
    {
        $this->app['auth']->forgetGuards();

        return $this->withHeaders(['Authorization' => 'Bearer '.$token, ...$headers])
            ->json($method, self::BASE.$path, $data);
    }
}
