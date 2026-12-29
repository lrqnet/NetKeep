<?php

namespace App\Models;

use Illuminate\Contracts\Auth\Authenticatable;
use Illuminate\Support\Carbon;
use Laravel\Passport\Client;

/**
 * An OAuth client that may connect to the MCP server once a person has approved it.
 *
 * @property string $id
 * @property string $name
 * @property bool $revoked
 * @property string $registration
 * @property int|null $approved_by_id
 * @property Carbon|null $approved_at
 * @property Carbon|null $created_at
 */
class OAuthClient extends Client
{
    public const REGISTRATION_PANEL = 'panel';

    public const REGISTRATION_DYNAMIC = 'dynamic';

    /** @return array<string, string> */
    protected function casts(): array
    {
        return ['approved_at' => 'datetime'];
    }

    public function skipsAuthorization(Authenticatable $user, array $scopes): bool
    {
        return false;
    }
}
