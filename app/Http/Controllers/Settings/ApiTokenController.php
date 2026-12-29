<?php

namespace App\Http\Controllers\Settings;

use App\Enums\ApiScope;
use App\Enums\UserRole;
use App\Http\Controllers\Controller;
use App\Models\ApiToken;
use App\Models\User;
use App\Services\AuditLogger;
use App\Support\Api\Cidr;
use Illuminate\Http\RedirectResponse;
use Illuminate\Http\Request;
use Illuminate\Validation\Rule;
use Inertia\Inertia;
use Inertia\Response;

class ApiTokenController extends Controller
{
    public const DEFAULT_DAYS = 90;

    public const MAX_DAYS = 365;

    public const MAX_TOKENS_PER_USER = 25;

    public function index(Request $request): Response
    {
        /** @var User $user */
        $user = $request->user();

        return Inertia::render('settings/api-tokens', [
            'tokens' => ApiToken::query()
                ->where('tokenable_type', $user->getMorphClass())
                ->where('tokenable_id', $user->id)
                ->latest('id')
                ->get()
                ->map(fn (ApiToken $token): array => $this->present($token)),
            'allTokens' => $user->role === UserRole::Owner
                ? ApiToken::query()
                    ->where('tokenable_type', $user->getMorphClass())
                    ->where('tokenable_id', '!=', $user->id)
                    ->with('tokenable')
                    ->latest('id')
                    ->get()
                    ->map(fn (ApiToken $token): array => [
                        ...$this->present($token),
                        'owner' => $token->tokenable instanceof User
                            ? ['name' => $token->tokenable->name, 'email' => $token->tokenable->email]
                            : null,
                    ])
                : [],
            'scopes' => collect(ApiScope::grantableTo($user->role))
                ->map(fn (ApiScope $scope): array => ['value' => $scope->value, 'readOnly' => $scope->readOnly()])
                ->values(),
            'defaults' => ['expiresInDays' => self::DEFAULT_DAYS, 'maxDays' => self::MAX_DAYS],
            'createdToken' => $request->session()->get('api_token_plaintext'),
        ]);
    }

    public function store(Request $request, AuditLogger $audit): RedirectResponse
    {
        /** @var User $user */
        $user = $request->user();
        $grantable = array_map(fn (ApiScope $scope): string => $scope->value, ApiScope::grantableTo($user->role));
        $data = $request->validate([
            'name' => ['required', 'string', 'max:100'],
            'scopes' => ['required', 'array', 'min:1'],
            'scopes.*' => ['string', 'distinct', Rule::in($grantable)],
            'expires_in_days' => ['required', 'integer', 'between:1,'.self::MAX_DAYS],
            'allowed_cidrs' => ['nullable', 'array', 'max:16'],
            'allowed_cidrs.*' => ['string', 'distinct', Cidr::rule()],
        ]);
        if ($user->tokens()->count() >= self::MAX_TOKENS_PER_USER) {
            return back()->with('error', __('netkeep.api_tokens.limit_reached', ['count' => self::MAX_TOKENS_PER_USER]));
        }

        $expiresAt = now()->addDays((int) $data['expires_in_days']);
        $scopes = array_values($data['scopes']);
        $cidrs = array_values(array_map(Cidr::normalize(...), $data['allowed_cidrs'] ?? []));
        $created = $user->createToken($data['name'], $scopes, $expiresAt);
        $created->accessToken->forceFill(['allowed_cidrs' => $cidrs === [] ? null : $cidrs])->save();
        $audit->record('api_token.created', $created->accessToken, [
            'name' => $data['name'],
            'scopes' => $scopes,
            'expires_at' => $expiresAt->toIso8601String(),
            'allowed_cidrs' => $cidrs,
        ]);

        return back()
            ->with('success', __('netkeep.api_tokens.created'))
            ->with('api_token_plaintext', $created->plainTextToken);
    }

    public function destroy(Request $request, ApiToken $token, AuditLogger $audit): RedirectResponse
    {
        /** @var User $user */
        $user = $request->user();
        $ownsToken = $token->tokenable_type === $user->getMorphClass() && (int) $token->tokenable_id === $user->id;
        abort_unless($ownsToken || $user->role === UserRole::Owner, 404);

        $token->delete();
        $audit->record('api_token.revoked', $token, ['name' => $token->name, 'own' => $ownsToken]);

        return back()->with('success', __('netkeep.api_tokens.revoked'));
    }

    /** @return array<string, mixed> */
    private function present(ApiToken $token): array
    {
        return [
            'id' => $token->id,
            'name' => $token->name,
            'scopes' => $token->abilities ?? [],
            'allowedCidrs' => $token->allowed_cidrs ?? [],
            'expiresAt' => $token->expires_at->toIso8601String(),
            'expired' => $token->expires_at->isPast(),
            'lastUsedAt' => $token->last_used_at?->toIso8601String(),
            'lastUsedIp' => $token->last_used_ip,
            'createdAt' => $token->created_at?->toIso8601String(),
        ];
    }
}
