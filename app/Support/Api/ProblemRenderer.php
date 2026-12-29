<?php

namespace App\Support\Api;

use App\Exceptions\ActionFailed;
use Illuminate\Auth\Access\AuthorizationException;
use Illuminate\Auth\AuthenticationException;
use Illuminate\Database\Eloquent\ModelNotFoundException;
use Illuminate\Http\Exceptions\ThrottleRequestsException;
use Illuminate\Http\Request;
use Illuminate\Validation\ValidationException;
use Symfony\Component\HttpFoundation\Response;
use Symfony\Component\HttpKernel\Exception\HttpExceptionInterface;
use Throwable;

final class ProblemRenderer
{
    public static function handles(Request $request): bool
    {
        return $request->is('api', 'api/*');
    }

    public static function render(Throwable $exception, Request $request): ?Response
    {
        if (! self::handles($request)) {
            return null;
        }

        $response = match (true) {
            $exception instanceof ValidationException => Problem::response(
                422,
                'validation_failed',
                __('netkeep.api.validation_failed'),
                ['errors' => $exception->errors()],
            ),
            $exception instanceof AuthenticationException => Problem::response(401, 'unauthenticated', __('netkeep.api.unauthenticated')),
            $exception instanceof AuthorizationException => Problem::response(403, 'forbidden', __('netkeep.api.forbidden')),
            $exception instanceof ModelNotFoundException => Problem::response(404, 'not_found', __('netkeep.api.not_found')),
            $exception instanceof ActionFailed => Problem::response($exception->status, $exception->problemCode, $exception->getMessage()),
            $exception instanceof ThrottleRequestsException => Problem::response(429, 'rate_limited', __('netkeep.api.rate_limited')),
            $exception instanceof HttpExceptionInterface => Problem::response(
                $exception->getStatusCode(),
                self::httpCode($exception->getStatusCode()),
                self::httpDetail($exception),
            ),
            default => Problem::response(500, 'server_error', __('netkeep.api.server_error')),
        };

        if ($exception instanceof HttpExceptionInterface) {
            foreach ($exception->getHeaders() as $name => $value) {
                $response->headers->set($name, $value);
            }
        }
        if ($response->getStatusCode() === 401) {
            $response->headers->set('WWW-Authenticate', 'Bearer');
        }

        return $response;
    }

    private static function httpCode(int $status): string
    {
        return match ($status) {
            404 => 'not_found',
            405 => 'method_not_allowed',
            409 => 'conflict',
            413 => 'payload_too_large',
            415 => 'unsupported_media_type',
            503 => 'service_unavailable',
            default => $status >= 500 ? 'server_error' : 'request_rejected',
        };
    }

    private static function httpDetail(HttpExceptionInterface&Throwable $exception): string
    {
        $message = $exception->getMessage();
        if ($message !== '' && $exception->getStatusCode() < 500) {
            return $message;
        }

        return match ($exception->getStatusCode()) {
            404 => __('netkeep.api.not_found'),
            405 => __('netkeep.api.method_not_allowed'),
            default => __('netkeep.api.server_error'),
        };
    }
}
