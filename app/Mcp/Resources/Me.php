<?php

namespace App\Mcp\Resources;

use App\Enums\ApiScope;
use App\Models\User;
use Laravel\Mcp\Request;
use Laravel\Mcp\Response;
use Laravel\Mcp\Server\Resource;

final class Me extends Resource
{
    protected string $uri = 'netkeep://me';

    protected string $mimeType = 'application/json';

    public function handle(Request $request): Response
    {
        /** @var User $user */
        $user = $request->user();

        return Response::json([
            'id' => $user->id,
            'name' => $user->name,
            'role' => $user->role->value,
            'scopes' => array_values(array_filter(ApiScope::values(), $user->tokenCan(...))),
        ]);
    }
}
