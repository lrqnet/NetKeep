<?php

namespace Tests\Feature\Api;

use App\Enums\ApprovalAction;
use App\Enums\ApprovalStatus;
use App\Enums\UserRole;
use App\Http\Controllers\Settings\ApiTokenController;
use App\Models\ApiApprovalRequest;
use App\Models\ApiToken;
use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Str;
use Inertia\Testing\AssertableInertia as Assert;
use Tests\TestCase;

class ApiPanelTest extends TestCase
{
    use RefreshDatabase;

    private const INPUT = [
        'name' => 'Inventory',
        'scopes' => ['devices:read'],
        'expires_in_days' => 30,
        'allowed_cidrs' => ['192.0.2.0/24'],
    ];

    protected function setUp(): void
    {
        parent::setUp();
        $this->withoutVite();
    }

    private function login(UserRole $role): User
    {
        $user = User::factory()->create(['role' => $role]);
        $this->actingAs($user)->withSession(['auth.password_confirmed_at' => time()]);

        return $user;
    }

    public function test_token_is_hashed_audited_and_displayed_once(): void
    {
        $user = $this->login(UserRole::Viewer);
        $url = route('api-tokens.index');
        $this->from($url)->post(route('api-tokens.store'), self::INPUT)
            ->assertRedirect($url)->assertSessionHas('api_token_plaintext');
        $plain = session('api_token_plaintext');
        $token = ApiToken::query()->sole();
        $this->assertSame(hash('sha256', Str::after($plain, '|')), $token->token);
        $this->assertSame(self::INPUT['allowed_cidrs'], $token->allowed_cidrs);
        $this->assertDatabaseHas('audit_events', ['user_id' => $user->id, 'action' => 'api_token.created', 'subject_id' => $token->id]);
        $this->get($url)->assertInertia(fn (Assert $page) => $page->component('settings/api-tokens')
            ->where('createdToken', $plain)->missing('tokens.0.token')->has('tokens', 1));
        $this->get($url)->assertInertia(fn (Assert $page) => $page->where('createdToken', null));
    }

    public function test_creation_requires_password_confirmation(): void
    {
        $this->actingAs(User::factory()->create())->post(route('api-tokens.store'), self::INPUT)
            ->assertRedirect(route('password.confirm'));
        $this->assertDatabaseCount('personal_access_tokens', 0);
    }

    public function test_viewer_scope_network_and_token_limits(): void
    {
        $user = $this->login(UserRole::Viewer);
        foreach ([
            'scopes.0' => ['scopes' => ['devices:write']],
            'allowed_cidrs.0' => ['allowed_cidrs' => ['192.0.2.0/33']],
            'allowed_cidrs' => ['allowed_cidrs' => array_map(fn ($i) => "192.0.2.$i/32", range(1, 17))],
            'expires_in_days' => ['expires_in_days' => 366],
        ] as $error => $invalid) {
            $this->post(route('api-tokens.store'), $invalid + self::INPUT)->assertSessionHasErrors($error);
        }
        $this->assertDatabaseCount('personal_access_tokens', 0);
        for ($i = 0; $i < ApiTokenController::MAX_TOKENS_PER_USER; $i++) {
            $user->createToken("test-$i", ['devices:read'], now()->addDay());
        }
        $this->post(route('api-tokens.store'), self::INPUT)->assertSessionHas('error');
        $this->assertDatabaseCount('personal_access_tokens', ApiTokenController::MAX_TOKENS_PER_USER);
    }

    public function test_only_the_user_and_owner_may_revoke_tokens(): void
    {
        $user = $this->login(UserRole::Viewer);
        $own = $user->createToken('own', ['devices:read'], now()->addDay())->accessToken;
        $other = $user->createToken('other', ['devices:read'], now()->addDay())->accessToken;
        $this->delete(route('api-tokens.destroy', $own))->assertRedirect();
        $this->assertModelMissing($own);
        $this->login(UserRole::Administrator);
        $this->get(route('api-tokens.index'))->assertInertia(fn (Assert $page) => $page->has('allTokens', 0));
        $this->delete(route('api-tokens.destroy', $other))->assertNotFound();
        $this->assertModelExists($other);
        $this->login(UserRole::Owner);
        $this->get(route('api-tokens.index'))->assertInertia(fn (Assert $page) => $page->where('allTokens.0.owner.email', $user->email));
        $this->delete(route('api-tokens.destroy', $other))->assertRedirect();
        $this->assertModelMissing($other);
    }

    public function test_approval_access_and_badge_exclude_expired_and_decided_requests(): void
    {
        $admin = $this->login(UserRole::Administrator);
        foreach ([[ApprovalStatus::Pending, 10], [ApprovalStatus::Pending, -1], [ApprovalStatus::Rejected, 10]] as [$status, $minutes]) {
            ApiApprovalRequest::query()->create([
                'uuid' => Str::uuid(), 'action' => ApprovalAction::DeviceApprove, 'origin' => 'api',
                'requested_by_id' => $admin->id, 'payload' => [], 'status' => $status,
                'expires_at' => now()->addMinutes($minutes),
            ]);
        }
        $this->get(route('approvals.index'))->assertInertia(fn (Assert $page) => $page->component('approvals/index')
            ->has('pending', 1)->where('pending.0.requester.email', $admin->email)
            ->where('netkeep.pendingApprovals', 1)->has('recent', 2)->where('recent.1.status', 'expired'));
        $this->login(UserRole::Owner);
        $this->get(route('api-tokens.index'))->assertInertia(fn (Assert $page) => $page->where('netkeep.pendingApprovals', 1));
        foreach ([UserRole::Operator, UserRole::Viewer] as $role) {
            $this->login($role);
            $this->get(route('approvals.index'))->assertForbidden();
            $this->get(route('api-tokens.index'))->assertInertia(fn (Assert $page) => $page->missing('netkeep.pendingApprovals'));
        }
    }
}
