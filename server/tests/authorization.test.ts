import assert from 'node:assert/strict';
import { test } from 'node:test';
import { isAuthorized } from '../security/authorization.js';
import type { Permission, UserRole } from '../security/authorization.js';

test('preserves the permission matrix and rejects inactive users', () => {
    const expected: Record<UserRole, Permission[]> = {
        owner: ['system', 'inventory', 'ownership'],
        administrator: ['system', 'inventory'],
        operator: ['inventory'],
        viewer: [],
    };

    for (const role of Object.keys(expected) as UserRole[]) {
        for (const permission of [
            'system',
            'inventory',
            'ownership',
        ] as Permission[]) {
            assert.equal(
                isAuthorized({ role, is_active: true }, permission),
                expected[role].includes(permission),
            );
            assert.equal(
                isAuthorized({ role, is_active: false }, permission),
                false,
            );
        }
    }

    assert.equal(isAuthorized(null, 'system'), false);
    assert.equal(isAuthorized(undefined, 'inventory'), false);
});
