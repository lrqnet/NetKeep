<?php

namespace App\Support\Api;

use App\Models\ApiApprovalRequest;
use Illuminate\Support\Arr;

/**
 * Lists the values a pending request will apply, next to the current ones, with secrets reduced to "set".
 */
final class ApprovalChanges
{
    private const SECRET = '/password|secret|token|private|passphrase|credential|api_key|access_key|service_account|_key$/i';

    /** @return list<array{field: string, requested: string|null, current: string|null, secret: bool}> */
    public static function for(ApiApprovalRequest $approval): array
    {
        $input = $approval->payload['input'] ?? [];
        if (! is_array($input)) {
            return [];
        }
        $subject = $approval->subject;
        $changes = [];
        foreach (Arr::dot($input) as $field => $requested) {
            $field = (string) $field;
            $secret = preg_match(self::SECRET, $field) === 1;
            $current = $subject !== null ? data_get($subject, $field) : null;
            $changes[] = [
                'field' => $field,
                'requested' => self::display($requested, $secret),
                'current' => self::display($current, $secret),
                'secret' => $secret,
            ];
        }

        return $changes;
    }

    private static function display(mixed $value, bool $secret): ?string
    {
        if ($value === null || $value === '' || $value === []) {
            return null;
        }
        if ($secret) {
            return '••••';
        }

        return match (true) {
            is_bool($value) => $value ? 'true' : 'false',
            is_scalar($value) => (string) $value,
            $value instanceof \BackedEnum => (string) $value->value,
            $value instanceof \Stringable => (string) $value,
            default => json_encode($value, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE) ?: null,
        };
    }
}
