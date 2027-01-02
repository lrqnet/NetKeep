import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DeviceSafetyPolicy } from '../security/device-safety-policy.js';
import type { UserRole } from '../security/authorization.js';

const device = { transport: 'ssh', oxidized_model: 'ios' };
const owner = { role: 'owner' as const, is_active: true };
const administrator = { role: 'administrator' as const, is_active: true };
const enabled = {
    dangerous_features: {
        telnet: { enabled: true },
        raw_ruby: { enabled: true },
        unreviewed_drivers: { enabled: true },
    },
};

test('approval requires active system roles even when all dangerous features are enabled', () => {
    const policy = new DeviceSafetyPolicy(enabled);

    for (const role of [
        'owner',
        'administrator',
        'operator',
        'viewer',
    ] as UserRole[]) {
        assert.equal(
            policy.approvalFailure({ role, is_active: true }, device, null),
            ['owner', 'administrator'].includes(role) ? null : 'forbidden',
        );
        assert.equal(
            policy.approvalFailure({ role, is_active: false }, device, null),
            'forbidden',
        );
    }
});

test('native drivers require reviewed policy or explicit owner opt-in', () => {
    const defaults = new DeviceSafetyPolicy(null);
    const permissive = new DeviceSafetyPolicy(enabled);
    const unreviewed = { ...device, oxidized_model: 'example_unreviewed' };
    assert.equal(defaults.approvalFailure(administrator, device, null), null);
    assert.equal(
        defaults.approvalFailure(owner, unreviewed, null),
        'driver_not_reviewed',
    );
    assert.equal(
        permissive.approvalFailure(administrator, unreviewed, null),
        'forbidden',
    );
    assert.equal(permissive.approvalFailure(owner, unreviewed, null), null);
    assert.equal(defaults.allowsCollection(unreviewed, null), false);
    assert.equal(permissive.allowsCollection(unreviewed, null), true);
    assert.equal(
        defaults.approvalFailure(
            owner,
            { ...device, oxidized_model: 'IOS' },
            null,
        ),
        'driver_not_reviewed',
    );
});

test('custom drivers must be published with a recognized source and raw requires owner opt-in', () => {
    const defaults = new DeviceSafetyPolicy({});
    const permissive = new DeviceSafetyPolicy(enabled);
    const raw = { source: 'raw', status: 'published' };
    const guided = { source: 'guided', status: 'published' };
    assert.equal(defaults.approvalFailure(administrator, device, guided), null);
    assert.equal(defaults.approvalFailure(owner, device, raw), 'raw_disabled');
    assert.equal(
        permissive.approvalFailure(administrator, device, raw),
        'forbidden',
    );
    assert.equal(permissive.approvalFailure(owner, device, raw), null);
    assert.equal(defaults.allowsCollection(device, raw), false);
    assert.equal(permissive.allowsCollection(device, raw), true);

    for (const source of ['guided', 'raw']) {
        for (const status of ['draft', 'archived', 'invalid']) {
            const custom = { source, status };
            assert.equal(
                permissive.approvalFailure(owner, device, custom),
                'publish_before_assignment',
            );
            assert.equal(permissive.allowsCollection(device, custom), false);
        }
    }

    assert.equal(
        permissive.approvalFailure(owner, device, {
            source: 'unknown',
            status: 'published',
        }),
        'model_source_invalid',
    );
    assert.equal(
        permissive.allowsCollection(device, {
            source: 'unknown',
            status: 'published',
        }),
        false,
    );
});

test('transport and malformed feature settings fail closed', () => {
    const telnet = { ...device, transport: 'telnet' };

    for (const settings of [
        null,
        [],
        'invalid',
        {},
        { dangerous_features: [] },
        ...[false, 'true', 'false', 1, {}, null].map((value) => ({
            dangerous_features: { telnet: { enabled: value } },
        })),
    ]) {
        const policy = new DeviceSafetyPolicy(settings);
        assert.equal(
            policy.approvalFailure(owner, telnet, null),
            'telnet_disabled',
        );
        assert.equal(policy.allowsCollection(telnet, null), false);
    }

    const policy = new DeviceSafetyPolicy(enabled);
    assert.equal(policy.approvalFailure(administrator, telnet, null), null);
    assert.equal(policy.allowsCollection(telnet, null), true);

    for (const transport of ['http', '', 'SSH']) {
        assert.equal(
            policy.approvalFailure(owner, { ...device, transport }, null),
            'transport_invalid',
        );
        assert.equal(
            policy.allowsCollection({ ...device, transport }, null),
            false,
        );
    }
});
