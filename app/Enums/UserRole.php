<?php

namespace App\Enums;

enum UserRole: string
{
    case Owner = 'owner';
    case Administrator = 'administrator';
    case Operator = 'operator';
    case Viewer = 'viewer';

    public function canManageSystem(): bool
    {
        return in_array($this, [self::Owner, self::Administrator], true);
    }

    public function canManageInventory(): bool
    {
        return $this !== self::Viewer;
    }

    public function canManageOwnership(): bool
    {
        return $this === self::Owner;
    }

    public function rank(): int
    {
        return match ($this) {
            self::Viewer => 0,
            self::Operator => 1,
            self::Administrator => 2,
            self::Owner => 3,
        };
    }

    public function atLeast(self $role): bool
    {
        return $this->rank() >= $role->rank();
    }
}
