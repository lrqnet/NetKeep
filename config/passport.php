<?php

$decodeKey = static function (string $name): ?string {
    $encoded = env($name);
    if (! is_string($encoded) || $encoded === '') {
        return null;
    }
    $decoded = base64_decode($encoded, true);

    return $decoded === false ? null : $decoded;
};

return [
    'guard' => 'web',
    'middleware' => [],
    'private_key' => $decodeKey('PASSPORT_PRIVATE_KEY_BASE64'),
    'public_key' => $decodeKey('PASSPORT_PUBLIC_KEY_BASE64'),
    'connection' => env('PASSPORT_CONNECTION'),
];
