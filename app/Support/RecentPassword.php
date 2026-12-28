<?php

namespace App\Support;

use Illuminate\Http\Exceptions\HttpResponseException;
use Illuminate\Http\Request;

/**
 * Sensitive actions require the password to have been confirmed within the last few minutes.
 */
final class RecentPassword
{
    public const MINUTES = 5;

    public static function confirmed(Request $request, int $minutes = self::MINUTES): bool
    {
        return (int) $request->session()->get('auth.password_confirmed_at', 0) >= now()->subMinutes($minutes)->timestamp;
    }

    /**
     * JSON clients receive 423. Panel requests confirm the password and return to the given page.
     */
    public static function require(Request $request, ?string $returnTo = null, int $minutes = self::MINUTES): void
    {
        if (self::confirmed($request, $minutes)) {
            return;
        }
        if ($request->expectsJson()) {
            abort(423, __('auth.password'));
        }

        // The session's previous URL is a same-origin page, unlike the Referer header.
        $request->session()->put('url.intended', $returnTo ?? $request->session()->previousUrl() ?? route('dashboard'));

        throw new HttpResponseException(redirect()->route('password.confirm'));
    }
}
