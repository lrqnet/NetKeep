<?php

namespace App\Http\Middleware\Api;

use App\Enums\ApiScope;
use App\Models\User;
use App\Support\Api\Problem;
use Closure;
use Illuminate\Http\Request;
use Symfony\Component\HttpFoundation\Response;

class EnsureApiScope
{
    public function handle(Request $request, Closure $next, string $scope): Response
    {
        $required = ApiScope::from($scope);
        $user = $request->user();

        if (! $user instanceof User || ! $user->tokenCan($required->value)) {
            return Problem::response(403, 'insufficient_scope', __('netkeep.api.insufficient_scope', ['scope' => $required->value]), [
                'required_scope' => $required->value,
            ]);
        }

        if (! $user->role->atLeast($required->minimumRole())) {
            return Problem::response(403, 'insufficient_role', __('netkeep.api.insufficient_role'));
        }

        return $next($request);
    }
}
