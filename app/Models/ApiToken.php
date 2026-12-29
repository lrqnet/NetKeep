<?php

namespace App\Models;

use App\Enums\ApiScope;
use Illuminate\Support\Carbon;
use Laravel\Sanctum\PersonalAccessToken;
use Symfony\Component\HttpFoundation\IpUtils;

/**
 * @property int $id
 * @property string $name
 * @property list<string>|null $abilities
 * @property list<string>|null $allowed_cidrs
 * @property Carbon|null $last_used_at
 * @property string|null $last_used_ip
 * @property Carbon $expires_at
 */
class ApiToken extends PersonalAccessToken
{
    protected $table = 'personal_access_tokens';

    protected $fillable = ['name', 'token', 'abilities', 'allowed_cidrs', 'expires_at'];

    protected $hidden = ['token'];

    protected function casts(): array
    {
        return ['allowed_cidrs' => 'array'];
    }

    public function allowsIp(?string $ip): bool
    {
        $cidrs = $this->allowed_cidrs ?? [];

        return $cidrs === [] || ($ip !== null && IpUtils::checkIp($ip, $cidrs));
    }

    public function hasScope(ApiScope $scope): bool
    {
        return in_array($scope->value, $this->abilities ?? [], true);
    }
}
