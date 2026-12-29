<?php

namespace App\Support\Api;

use Closure;

final class Cidr
{
    public static function valid(string $value): bool
    {
        $parts = explode('/', trim($value), 2);
        $ip = $parts[0];
        $isV4 = filter_var($ip, FILTER_VALIDATE_IP, FILTER_FLAG_IPV4) !== false;
        $isV6 = filter_var($ip, FILTER_VALIDATE_IP, FILTER_FLAG_IPV6) !== false;
        if (! $isV4 && ! $isV6) {
            return false;
        }
        if (! isset($parts[1])) {
            return true;
        }

        return ctype_digit($parts[1]) && (int) $parts[1] <= ($isV4 ? 32 : 128);
    }

    public static function normalize(string $value): string
    {
        $parts = explode('/', trim($value), 2);
        $packed = inet_pton($parts[0]);
        $ip = $packed === false ? $parts[0] : (string) inet_ntop($packed);
        $prefix = $parts[1] ?? (str_contains($ip, ':') ? '128' : '32');

        return $ip.'/'.(int) $prefix;
    }

    public static function rule(): Closure
    {
        return static function (string $attribute, mixed $value, Closure $fail): void {
            if (! is_string($value) || ! self::valid($value)) {
                $fail(__('netkeep.api_tokens.invalid_cidr'));
            }
        };
    }
}
