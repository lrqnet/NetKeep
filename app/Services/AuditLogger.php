<?php

namespace App\Services;

use App\Models\ApiToken;
use App\Models\AuditEvent;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Http\Request;

class AuditLogger
{
    /**
     * @param  array<string, mixed>  $metadata
     */
    public function record(string $action, ?Model $subject = null, array $metadata = [], ?Request $request = null): AuditEvent
    {
        $request ??= request();

        $token = $request->user()?->currentAccessToken();
        $key = $subject?->getKey();
        if ($key !== null && ! is_int($key) && ! ctype_digit((string) $key)) {
            $metadata = ['subject_key' => (string) $key, ...$metadata];
            $key = null;
        }

        return AuditEvent::query()->create([
            'user_id' => $request->user()?->getAuthIdentifier(),
            'origin' => (string) $request->attributes->get('netkeep.origin', 'web'),
            'api_token_id' => $token instanceof ApiToken ? $token->getKey() : null,
            'oauth_client_id' => $request->attributes->get('netkeep.oauth_client_id'),
            'action' => $action,
            'subject_type' => $subject?->getMorphClass(),
            'subject_id' => $key,
            'ip_address' => $request->ip(),
            'user_agent' => mb_substr((string) $request->userAgent(), 0, 1000),
            'metadata' => $this->sanitize($metadata),
        ]);
    }

    /**
     * @param  array<string, mixed>  $metadata
     * @return array<string, mixed>
     */
    private function sanitize(array $metadata): array
    {
        $secretFragments = ['password', 'secret', 'token', 'private_key', 'api_key', 'replacement', 'passphrase', 'enable'];

        foreach ($metadata as $key => $value) {
            $normalized = strtolower((string) $key);
            if (collect($secretFragments)->contains(
                fn (string $fragment): bool => str_contains($normalized, $fragment),
            )) {
                $metadata[$key] = '[REDACTED]';
            } elseif (is_array($value)) {
                $metadata[$key] = $this->sanitize($value);
            }
        }

        return $metadata;
    }
}
