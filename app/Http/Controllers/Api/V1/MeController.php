<?php

namespace App\Http\Controllers\Api\V1;

use App\Http\Controllers\Controller;
use App\Models\ApiToken;
use App\Models\User;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;

class MeController extends Controller
{
    public function __invoke(Request $request): JsonResponse
    {
        /** @var User $user */
        $user = $request->user();
        $token = $user->currentAccessToken();

        return response()->json(['data' => [
            'user' => [
                'id' => $user->id,
                'name' => $user->name,
                'email' => $user->email,
                'role' => $user->role->value,
                'locale' => $user->locale,
            ],
            'token' => $token instanceof ApiToken ? [
                'id' => $token->id,
                'name' => $token->name,
                'scopes' => $token->abilities ?? [],
                'expires_at' => $token->expires_at->toIso8601String(),
                'allowed_cidrs' => $token->allowed_cidrs ?? [],
            ] : null,
            'version' => (string) config('netkeep.version'),
        ]]);
    }
}
