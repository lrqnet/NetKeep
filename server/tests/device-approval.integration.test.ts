import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createApplication } from '../application.js';
import { hashPassword } from '../auth/passwords.js';
import { Migrator } from '../database/migrator.js';
import { DeviceApprovalService } from '../devices/device-approval.service.js';
import { DevicesService } from '../devices/devices.service.js';
import { ApprovalFingerprint } from '../devices/approval-fingerprint.js';
import type { ApprovalIdentity } from '../devices/approval-fingerprint.js';
import { UsersModel } from '../models/users.model.js';
import { CredentialCipher } from '../security/credential-cipher.js';
import { HttpClient } from './helpers/http-client.js';
import { isolatedDatabase } from './helpers/database.js';

const context = { ip: '127.0.0.1', userAgent: 'Example Test' };
const cipher = new CredentialCipher('f'.repeat(32));
const input = {
    tags: [],
    name: 'Example Router',
    ip_address: '192.0.2.10',
    port: 22,
    transport: 'ssh',
    oxidized_model: 'ios',
    backup_interval: 3600,
    timeout: 20,
};
const options = { skip: !process.env.NETKEEP_TEST_DATABASE_URL };
const targets = {
    resolve: async () => ['192.0.2.10'],
    assertApprovedResolution: async () => ['192.0.2.10'],
};
const scanner = {
    scan: async () => ({
        keys: '192.0.2.10 ssh-ed25519 example-public-key',
        fingerprint: 'SHA256:example-public-fingerprint',
    }),
};

test(
    'approval persists identity, pinned addresses and audit before collector synchronization',
    options,
    async () => {
        await isolatedDatabase(async (database) => {
            await new Migrator(database).run();
            await database.query(
                "INSERT INTO users (name,email,password,role) VALUES ('Example Admin','admin@example.test','fictional-hash','administrator')",
            );
            const actor = (await new UsersModel(database).findByEmail(
                'admin@example.test',
            ))!;
            const created = await new DevicesService(database, cipher).create(
                actor,
                input,
                context,
            );
            assert.ok('id' in created);
            const scanned: string[] = [];
            let synchronized = 0;
            const service = new DeviceApprovalService(
                database,
                cipher,
                {
                    refreshHosts: async () => {
                        synchronized++;
                        assert.equal(
                            (
                                await database.query(
                                    'SELECT approval_status FROM devices',
                                )
                            ).rows[0]!.approval_status,
                            'approved',
                        );
                        assert.equal(
                            (
                                await database.query(
                                    "SELECT id FROM audit_events WHERE action='device.approved'",
                                )
                            ).rowCount,
                            1,
                        );

                        return true;
                    },
                },
                {
                    resolve: async () => ['192.0.2.10', '2001:db8::10'],
                    assertApprovedResolution: async (target, addresses) => {
                        assert.equal(target, input.ip_address);
                        assert.deepEqual(addresses, [
                            '192.0.2.10',
                            '2001:db8::10',
                        ]);

                        return addresses;
                    },
                },
                {
                    scan: async (address, port) => {
                        scanned.push(address);
                        assert.equal(port, 22);

                        return scanner.scan();
                    },
                },
            );
            assert.deepEqual(
                await service.approve(actor, created.id, context),
                { approved: true },
            );
            assert.deepEqual(scanned, ['192.0.2.10', '2001:db8::10']);
            assert.equal(synchronized, 1);
            const row = (
                await database.query<
                    ApprovalIdentity & {
                        enabled: boolean;
                        approval_fingerprint: string;
                        approved_resolved_addresses: string[];
                        approved_by: string;
                        delay: number;
                    }
                >(
                    'SELECT *, extract(epoch from (next_collection_at-approved_at))::integer AS delay FROM devices',
                )
            ).rows[0]!;
            assert.equal(row.enabled, true);
            assert.equal(row.approved_by, actor.id);
            assert.deepEqual(row.approved_resolved_addresses, [
                '192.0.2.10',
                '2001:db8::10',
            ]);
            assert.ok(row.delay >= 0 && row.delay <= 360);
            assert.equal(
                new ApprovalFingerprint(cipher).isCurrent(
                    row,
                    row.approval_fingerprint,
                ),
                true,
            );
        });
    },
);

test(
    'approval rejects unsafe policy, stale actors and unavailable targets without collector side effects',
    options,
    async () => {
        await isolatedDatabase(async (database) => {
            await new Migrator(database).run();
            await database.query(
                "INSERT INTO users (name,email,password,role) VALUES ('Example Admin','admin@example.test','fictional-hash','administrator')",
            );
            const actor = (await new UsersModel(database).findByEmail(
                'admin@example.test',
            ))!;
            const created = await new DevicesService(database, cipher).create(
                actor,
                input,
                context,
            );
            assert.ok('id' in created);
            let scans = 0;
            let syncs = 0;
            let mode = 'blocked';
            const service = new DeviceApprovalService(
                database,
                cipher,
                {
                    refreshHosts: async () => {
                        syncs++;

                        return true;
                    },
                },
                {
                    resolve: async () => {
                        if (mode === 'blocked') {
                            throw new Error('fictional-sensitive-dns');
                        }

                        return ['192.0.2.10'];
                    },
                    assertApprovedResolution: async () => {
                        throw new Error('fictional-changed-dns');
                    },
                },
                {
                    scan: async () => {
                        scans++;

                        if (mode === 'scanner') {
                            throw new Error('fictional-sensitive-ssh');
                        }

                        return scanner.scan();
                    },
                },
            );
            assert.deepEqual(
                await service.approve(actor, created.id, context),
                { error: 'target_blocked' },
            );
            mode = 'scanner';
            assert.deepEqual(
                await service.approve(actor, created.id, context),
                { error: 'ssh_host_key_unavailable' },
            );
            mode = 'changed';
            assert.deepEqual(
                await service.approve(actor, created.id, context),
                { error: 'target_blocked' },
            );
            assert.equal(scans, 2);
            assert.equal(syncs, 0);
            assert.equal(
                (await database.query('SELECT enabled FROM devices')).rows[0]!
                    .enabled,
                false,
            );
            assert.ok(
                !JSON.stringify(
                    (await database.query('SELECT metadata FROM audit_events'))
                        .rows,
                ).includes('fictional-sensitive'),
            );
            await database.query("UPDATE devices SET transport='telnet'");
            assert.deepEqual(
                await service.approve(actor, created.id, context),
                { error: 'telnet_disabled' },
            );
            await database.query(
                "UPDATE devices SET transport='ssh',oxidized_model='example_unreviewed'",
            );
            assert.deepEqual(
                await service.approve(actor, created.id, context),
                { error: 'forbidden' },
            );
            assert.deepEqual(await service.approve(actor, '999999', context), {
                error: 'missing',
            });
            await database.query("UPDATE users SET role='operator'");
            assert.deepEqual(
                await service.approve(actor, created.id, context),
                { error: 'forbidden' },
            );
            assert.equal(scans, 2);
        });
    },
);

test('approval rolls back if audit persistence fails', options, async () => {
    await isolatedDatabase(async (database) => {
        await new Migrator(database).run();
        await database.query(
            "INSERT INTO users (name,email,password,role) VALUES ('Example Admin','admin@example.test','fictional-hash','administrator')",
        );
        const actor = (await new UsersModel(database).findByEmail(
            'admin@example.test',
        ))!;
        const created = await new DevicesService(database, cipher).create(
            actor,
            input,
            context,
        );
        assert.ok('id' in created);
        await database.query(
            "ALTER TABLE audit_events ADD CONSTRAINT example_approval_failure CHECK (action <> 'device.approved') NOT VALID",
        );
        let syncs = 0;
        const service = new DeviceApprovalService(
            database,
            cipher,
            {
                refreshHosts: async () => {
                    syncs++;

                    return true;
                },
            },
            targets,
            scanner,
        );
        await assert.rejects(service.approve(actor, created.id, context), {
            message: 'database_operation_failed',
        });
        assert.deepEqual(
            (
                await database.query(
                    'SELECT enabled,approval_status,approval_fingerprint FROM devices',
                )
            ).rows[0],
            {
                enabled: false,
                approval_status: 'pending',
                approval_fingerprint: null,
            },
        );
        assert.equal(syncs, 0);
    });
});

test(
    'failed collector synchronization revokes only the approval version created by this request',
    options,
    async () => {
        await isolatedDatabase(async (database) => {
            await new Migrator(database).run();
            await database.query(
                "INSERT INTO users (name,email,password,role) VALUES ('Example Admin','admin@example.test','fictional-hash','administrator')",
            );
            const actor = (await new UsersModel(database).findByEmail(
                'admin@example.test',
            ))!;
            const created = await new DevicesService(database, cipher).create(
                actor,
                input,
                context,
            );
            assert.ok('id' in created);
            let syncs = 0;
            let newer = false;
            const service = new DeviceApprovalService(
                database,
                cipher,
                {
                    refreshHosts: async () => {
                        syncs++;

                        if (newer && syncs === 1) {
                            await database.query(
                                "UPDATE devices SET approval_fingerprint='example-newer-approval',approval_attempt='00000000-0000-4000-8000-000000000001'",
                            );
                        }

                        return false;
                    },
                },
                targets,
                scanner,
            );
            assert.deepEqual(
                await service.approve(actor, created.id, context),
                { error: 'approval_engine_failed' },
            );
            assert.equal(syncs, 2);
            assert.deepEqual(
                (
                    await database.query(
                        'SELECT enabled,approval_status,approval_fingerprint FROM devices',
                    )
                ).rows[0],
                {
                    enabled: false,
                    approval_status: 'revoked',
                    approval_fingerprint: null,
                },
            );
            assert.equal(
                (
                    await database.query(
                        "SELECT id FROM audit_events WHERE metadata->>'reason'='approval_engine_failed'",
                    )
                ).rowCount,
                1,
            );
            newer = true;
            syncs = 0;
            assert.deepEqual(
                await service.approve(actor, created.id, context),
                { error: 'approval_engine_failed' },
            );
            assert.deepEqual(
                (
                    await database.query(
                        'SELECT enabled,approval_status,approval_fingerprint FROM devices',
                    )
                ).rows[0],
                {
                    enabled: true,
                    approval_status: 'approved',
                    approval_fingerprint: 'example-newer-approval',
                },
            );
        });
    },
);

test(
    'approval route requires CSRF, system role and password confirmation and limits attempts',
    options,
    async (t) => {
        await isolatedDatabase(async (database) => {
            await new Migrator(database).run();
            const password = 'Fictional-Approval-Password-42!';
            await database.query(
                "INSERT INTO users (name,email,password,role) VALUES ('Example Admin','admin@example.test',$1,'administrator'),('Example Operator','operator@example.test',$1,'operator')",
                [await hashPassword(password)],
            );
            await database.query(
                "INSERT INTO organizations (name,slug,setup_completed_at) VALUES ('Example Organization','example',CURRENT_TIMESTAMP)",
            );
            const app = await createApplication(database, {
                appKey: 'f'.repeat(32),
                sessionLifetime: 7200000,
                secureCookies: false,
                trustedProxies: ['loopback'],
            });
            let outcome: Awaited<ReturnType<DeviceApprovalService['approve']>> =
                { approved: true };
            const approve = t.mock.method(
                app.get(DeviceApprovalService),
                'approve',
                async () => outcome,
            );
            await app.listen(0, '127.0.0.1');

            try {
                const client = new HttpClient(await app.getUrl());
                await client.request('/login');
                await client.request('/login', {
                    method: 'POST',
                    body: { email: 'admin@example.test', password },
                });
                assert.equal(
                    (
                        await client.request('/devices/1/approve', {
                            method: 'POST',
                            csrf: false,
                        })
                    ).status,
                    419,
                );
                assert.equal(
                    (
                        await client.request('/devices/1/approve', {
                            method: 'POST',
                        })
                    ).headers.get('location'),
                    '/user/confirm-password',
                );
                assert.equal(approve.mock.callCount(), 0);
                const operator = new HttpClient(await app.getUrl());
                await operator.request('/login');
                await operator.request('/login', {
                    method: 'POST',
                    body: { email: 'operator@example.test', password },
                });
                assert.equal(
                    (
                        await operator.request('/devices/1/approve', {
                            method: 'POST',
                        })
                    ).status,
                    403,
                );
                await client.request('/user/confirm-password', {
                    method: 'POST',
                    body: { password },
                });
                assert.equal(
                    (
                        await client.request(
                            '/devices/9223372036854775808/approve',
                            { method: 'POST' },
                        )
                    ).status,
                    404,
                );
                const success = await client.request('/devices/1/approve', {
                    method: 'POST',
                    headers: {
                        Referer: `${await app.getUrl()}/devices/1/edit`,
                    },
                });
                assert.equal(
                    success.headers.get('location'),
                    '/devices/1/edit',
                );
                outcome = { error: 'ssh_host_key_unavailable' };
                assert.equal(
                    (
                        await client.request('/devices/1/approve', {
                            method: 'POST',
                        })
                    ).headers.get('location'),
                    '/devices',
                );
                const page = await (await client.request('/devices')).json();
                assert.equal(page.flash.toast.type, 'error');
                outcome = { error: 'approval_engine_failed' };
                assert.equal(
                    (
                        await client.request('/devices/1/approve', {
                            method: 'POST',
                        })
                    ).status,
                    503,
                );
                outcome = { error: 'telnet_disabled' };
                assert.equal(
                    (
                        await client.request('/devices/1/approve', {
                            method: 'POST',
                        })
                    ).status,
                    422,
                );
                outcome = { error: 'missing' };
                assert.equal(
                    (
                        await client.request('/devices/1/approve', {
                            method: 'POST',
                        })
                    ).status,
                    404,
                );
                outcome = { approved: true };

                for (let attempt = 5; attempt < 10; attempt++) {
                    assert.equal(
                        (
                            await client.request('/devices/1/approve', {
                                method: 'POST',
                            })
                        ).status,
                        303,
                    );
                }

                assert.equal(
                    (
                        await client.request('/devices/1/approve', {
                            method: 'POST',
                        })
                    ).status,
                    429,
                );
                assert.equal(approve.mock.callCount(), 10);
            } finally {
                await app.close();
            }
        });
    },
);

test(
    'collector failure still disables approval if failure audit cannot be persisted',
    options,
    async () => {
        await isolatedDatabase(async (database) => {
            await new Migrator(database).run();
            await database.query(
                "INSERT INTO users (name,email,password,role) VALUES ('Example Admin','admin@example.test','fictional-hash','administrator')",
            );
            const actor = (await new UsersModel(database).findByEmail(
                'admin@example.test',
            ))!;
            const created = await new DevicesService(database, cipher).create(
                actor,
                input,
                context,
            );
            assert.ok('id' in created);
            await database.query(
                "ALTER TABLE audit_events ADD CONSTRAINT example_failure_audit CHECK (action <> 'device.approval_failed') NOT VALID",
            );
            let syncs = 0;
            const service = new DeviceApprovalService(
                database,
                cipher,
                {
                    refreshHosts: async () => {
                        syncs++;

                        return false;
                    },
                },
                targets,
                scanner,
            );
            await assert.rejects(service.approve(actor, created.id, context), {
                message: 'database_operation_failed',
            });
            assert.equal(syncs, 2);
            assert.deepEqual(
                (
                    await database.query(
                        'SELECT enabled,approval_status FROM devices',
                    )
                ).rows[0],
                { enabled: false, approval_status: 'revoked' },
            );
        });
    },
);
