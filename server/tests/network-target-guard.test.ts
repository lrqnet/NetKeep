import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DnsResolver } from '../security/dns-resolver.js';
import { NetworkTargetGuard } from '../security/network-target-guard.js';

const emptyResolver = { resolve: async () => [] };

test('network guard blocks special ranges and malformed targets while preserving LAN access', async () => {
    const guard = new NetworkTargetGuard(emptyResolver);

    for (const target of [
        '',
        'localhost',
        'APP.',
        'metadata.google.internal',
        'router.localhost',
        'http://router.example',
        'user@router.example',
        '-option',
        'router_name.example',
        '0.1.2.3',
        '127.1.2.3',
        '169.254.169.254',
        '224.0.0.1',
        '239.255.255.255',
        '240.0.0.1',
        '255.255.255.255',
        '100.100.100.200',
        '::',
        '::1',
        'fe80::1',
        'febf::1',
        'ff02::1',
        '::ffff:192.0.2.10',
        '2001:db8::1%zone',
    ]) {
        await assert.rejects(
            guard.resolve(target),
            { message: 'target_blocked' },
            target,
        );
    }

    for (const target of [
        '10.1.2.3',
        '172.16.0.1',
        '192.168.0.1',
        '192.0.2.10',
        '100.100.100.199',
        '223.255.255.255',
        '2001:db8::1',
        'fc00::1',
    ]) {
        assert.equal((await guard.resolve(target)).length, 1);
    }
});

test('network guard rejects aliases to internal services and mixed allowed/blocked DNS answers', async () => {
    const guard = new NetworkTargetGuard({
        resolve: async (host) =>
            host === 'router.example' || host === 'app' ? ['2001:db8::1'] : [],
    });
    await assert.rejects(guard.resolve('router.example'), {
        message: 'target_blocked',
    });
    await assert.rejects(guard.assertAllowedAddress('2001:0db8:0:0:0:0:0:1'), {
        message: 'target_blocked',
    });
    const mixed = new NetworkTargetGuard({
        resolve: async (host) =>
            host === 'router.example' ? ['192.0.2.10', '127.0.0.1'] : [],
    });
    await assert.rejects(mixed.resolve('router.example'), {
        message: 'target_blocked',
    });
    await assert.rejects(
        new NetworkTargetGuard(emptyResolver).resolve('empty.example'),
        { message: 'target_blocked' },
    );
    await assert.rejects(
        new NetworkTargetGuard({
            resolve: async () => {
                throw new Error('fictional-sensitive-DNS-error');
            },
        }).resolve('router.example'),
        { message: 'target_blocked' },
    );
});

test('approved resolution compares canonical address sets and rejects rebinding', async () => {
    let addresses = ['2001:db8::1', '192.0.2.10', '192.0.2.10'];
    const guard = new NetworkTargetGuard({
        resolve: async (host) => (host === 'router.example' ? addresses : []),
    });
    assert.deepEqual(await guard.resolve(' Router.Example. '), [
        '2001:db8:0:0:0:0:0:1',
        '192.0.2.10',
    ]);
    await guard.assertApprovedResolution('router.example', [
        '192.0.2.10',
        '2001:0DB8:0:0:0:0:0:1',
    ]);
    await assert.rejects(guard.assertApprovedResolution('router.example', []), {
        message: 'target_resolution_changed',
    });
    addresses = ['192.0.2.11'];
    await assert.rejects(
        guard.assertApprovedResolution('router.example', ['192.0.2.10']),
        { message: 'target_resolution_changed' },
    );
});

test('DNS resolver combines A/AAAA, tolerates absent optional records and sanitizes failures', async () => {
    const missing = () =>
        Promise.reject(
            Object.assign(new Error('fictional-missing'), { code: 'ENODATA' }),
        );
    assert.deepEqual(
        await new DnsResolver({
            resolve4: async () => ['192.0.2.10', '192.0.2.10'],
            resolve6: missing,
        }).resolve('router.example'),
        ['192.0.2.10'],
    );
    assert.deepEqual(
        await new DnsResolver({ resolve4: missing, resolve6: missing }).resolve(
            'optional.example',
        ),
        [],
    );
    const failed = new DnsResolver({
        resolve4: async () => ['192.0.2.10'],
        resolve6: async () => {
            throw Object.assign(new Error('fictional-sensitive-resolver'), {
                code: 'ETIMEOUT',
            });
        },
    });
    await assert.rejects(failed.resolve('router.example'), {
        message: 'network_resolution_failed',
    });
});
