<?php

namespace App\Actions\OAuth;

use Illuminate\Database\Query\Builder;
use Illuminate\Support\Facades\DB;

class RevokeOAuthAccess
{
    public function forClient(string $clientId): void
    {
        $this->revoke(DB::table('oauth_access_tokens')->where('client_id', $clientId));
        DB::table('oauth_auth_codes')->where('client_id', $clientId)->update(['revoked' => true]);
    }

    public function forUser(int $userId): void
    {
        $this->revoke(DB::table('oauth_access_tokens')->where('user_id', $userId));
        DB::table('oauth_auth_codes')->where('user_id', $userId)->update(['revoked' => true]);
    }

    private function revoke(Builder $tokens): void
    {
        $ids = (clone $tokens)->pluck('id');
        $tokens->update(['revoked' => true]);
        foreach ($ids->chunk(500) as $chunk) {
            DB::table('oauth_refresh_tokens')->whereIn('access_token_id', $chunk->all())->update(['revoked' => true]);
        }
    }
}
