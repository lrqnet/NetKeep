<?php

namespace App\Http\Middleware\Api;

use App\Models\User;
use Closure;
use Illuminate\Auth\Middleware\Authenticate;
use Symfony\Component\HttpFoundation\Response;

final class AuthenticateApi extends Authenticate
{
    public function handle($request, Closure $next, ...$guards): Response
    {
        $user = $request->attributes->get('netkeep.internal_user');
        if ($user instanceof User && $user === auth()->user()) {
            $request->setUserResolver(static fn () => $user);

            return $next($request);
        }

        return parent::handle($request, $next, 'sanctum');
    }
}
