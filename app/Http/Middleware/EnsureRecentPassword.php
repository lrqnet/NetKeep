<?php

namespace App\Http\Middleware;

use App\Support\RecentPassword;
use Closure;
use Illuminate\Http\Request;
use Symfony\Component\HttpFoundation\Response;

class EnsureRecentPassword
{
    public function handle(Request $request, Closure $next, int $minutes = 5): Response
    {
        if (RecentPassword::confirmed($request, $minutes)) {
            return $next($request);
        }

        if ($request->expectsJson()) {
            abort(423, __('auth.password'));
        }

        $request->session()->put('url.intended', $request->fullUrl());

        return redirect()->route('password.confirm');
    }
}
