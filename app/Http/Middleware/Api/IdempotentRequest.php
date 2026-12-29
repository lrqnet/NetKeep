<?php

namespace App\Http\Middleware\Api;

use App\Models\ApiIdempotencyKey;
use App\Support\Api\Problem;
use Closure;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Cache;
use Laravel\Passport\AccessToken;
use Symfony\Component\HttpFoundation\Response;

class IdempotentRequest
{
    private const TTL_HOURS = 24;

    public function handle(Request $request, Closure $next): Response
    {
        $key = $request->header('Idempotency-Key');
        if (! $request->isMethod('POST') || $key === null) {
            return $next($request);
        }
        if ($key === '' || strlen($key) > 255) {
            return Problem::response(400, 'invalid_idempotency_key', __('netkeep.api.invalid_idempotency_key'));
        }

        $scope = $this->scope($request);
        $keyHash = hash('sha256', $key);
        $requestHash = hash('sha256', $request->method().'|'.$request->getRequestUri().'|'.$request->getContent());
        $lock = Cache::lock('api-idempotency|'.$scope.'|'.$keyHash, 120);
        if (! $lock->get()) {
            return Problem::response(409, 'idempotency_in_progress', __('netkeep.api.idempotency_in_progress'));
        }

        try {
            $stored = ApiIdempotencyKey::query()
                ->where('scope', $scope)
                ->where('key_hash', $keyHash)
                ->where('expires_at', '>', now())
                ->first();
            if ($stored) {
                if (! hash_equals($stored->request_hash, $requestHash)) {
                    return Problem::response(422, 'idempotency_key_reused', __('netkeep.api.idempotency_key_reused'));
                }

                return new JsonResponse(json_decode($stored->body, true), $stored->status, ['Idempotent-Replayed' => 'true']);
            }

            $response = $next($request);
            if ($response instanceof JsonResponse && $response->getStatusCode() < 500) {
                ApiIdempotencyKey::query()->where('scope', $scope)->where('key_hash', $keyHash)->delete();
                ApiIdempotencyKey::query()->create([
                    'scope' => $scope,
                    'key_hash' => $keyHash,
                    'request_hash' => $requestHash,
                    'status' => $response->getStatusCode(),
                    'body' => (string) $response->getContent(),
                    'expires_at' => now()->addHours(self::TTL_HOURS),
                ]);
            }

            return $response;
        } finally {
            $lock->release();
        }
    }

    private function scope(Request $request): string
    {
        /** @var object|null $token */
        $token = $request->user()?->currentAccessToken();

        if ($token instanceof AccessToken) {
            return hash('sha256', 'oauth:'.$request->attributes->get('netkeep.oauth_client_id').':'.$token->oauth_access_token_id);
        }

        return $token instanceof Model
            ? 'token:'.$token->getMorphClass().':'.$token->getKey()
            : 'user:'.(string) $request->user()?->getAuthIdentifier();
    }
}
