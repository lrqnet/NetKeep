<?php

namespace App\Enums;

enum ApiScope: string
{
    case StatusRead = 'status:read';
    case DevicesRead = 'devices:read';
    case DevicesWrite = 'devices:write';
    case DevicesApprove = 'devices:approve';
    case CollectionsRun = 'collections:run';
    case ConfigurationsRead = 'configurations:read';
    case ConfigurationsReview = 'configurations:review';
    case CatalogRead = 'catalog:read';
    case CatalogWrite = 'catalog:write';
    case CredentialsRead = 'credentials:read';
    case CredentialsWrite = 'credentials:write';
    case ModelsRead = 'models:read';
    case ModelsWrite = 'models:write';
    case IntegrationsRead = 'integrations:read';
    case IntegrationsWrite = 'integrations:write';
    case NotificationsRead = 'notifications:read';
    case NotificationsWrite = 'notifications:write';
    case DataProtectionRead = 'data-protection:read';
    case DataProtectionWrite = 'data-protection:write';
    case UsersRead = 'users:read';
    case UsersWrite = 'users:write';
    case AuditRead = 'audit:read';
    case SystemRead = 'system:read';
    case SystemWrite = 'system:write';
    case UpdatesRead = 'updates:read';
    case ApprovalsRead = 'approvals:read';

    public function minimumRole(): UserRole
    {
        return match ($this) {
            self::StatusRead, self::DevicesRead, self::ConfigurationsRead, self::ApprovalsRead => UserRole::Viewer,
            self::DevicesWrite, self::CollectionsRun => UserRole::Operator,
            self::UpdatesRead => UserRole::Owner,
            default => UserRole::Administrator,
        };
    }

    public function readOnly(): bool
    {
        return str_ends_with($this->value, ':read');
    }

    /** @return list<self> */
    public static function grantableTo(UserRole $role): array
    {
        return array_values(array_filter(
            self::cases(),
            static fn (self $scope): bool => $role->atLeast($scope->minimumRole()),
        ));
    }

    /** @return list<string> */
    public static function values(): array
    {
        return array_column(self::cases(), 'value');
    }
}
