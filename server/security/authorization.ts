export type UserRole = 'owner' | 'administrator' | 'operator' | 'viewer';

export type Permission = 'system' | 'inventory' | 'ownership';

export type Principal = {
    role: UserRole;
    is_active: boolean;
};

const permissions: Record<Permission, readonly UserRole[]> = {
    system: ['owner', 'administrator'],
    inventory: ['owner', 'administrator', 'operator'],
    ownership: ['owner'],
};

export function isAuthorized(
    principal: Principal | null | undefined,
    permission: Permission,
): boolean {
    return (
        principal?.is_active === true &&
        permissions[permission].includes(principal.role)
    );
}
