<?php

namespace App\Support\Api;

use Illuminate\Http\JsonResponse;

final class Problem
{
    public const TYPE_BASE = 'https://netkeep.dev/docs/api/errors/#';

    /**
     * Builds an RFC 9457 problem details response.
     *
     * @param  array<string, mixed>  $extensions
     */
    public static function response(int $status, string $code, string $detail, array $extensions = []): JsonResponse
    {
        return new JsonResponse([
            'type' => self::TYPE_BASE.$code,
            'title' => self::title($status),
            'status' => $status,
            'code' => $code,
            'detail' => $detail,
            ...$extensions,
        ], $status, ['Content-Type' => 'application/problem+json']);
    }

    private static function title(int $status): string
    {
        return match ($status) {
            400 => 'Bad Request',
            401 => 'Unauthorized',
            403 => 'Forbidden',
            404 => 'Not Found',
            405 => 'Method Not Allowed',
            409 => 'Conflict',
            412 => 'Precondition Failed',
            413 => 'Content Too Large',
            415 => 'Unsupported Media Type',
            422 => 'Unprocessable Content',
            428 => 'Precondition Required',
            429 => 'Too Many Requests',
            503 => 'Service Unavailable',
            default => $status >= 500 ? 'Internal Server Error' : 'Error',
        };
    }
}
