import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { createApplication } from '../application.js';
import { hashPassword } from '../auth/passwords.js';
import { Migrator } from '../database/migrator.js';
import { DevicesService } from '../devices/devices.service.js';
import { CredentialSyncService } from '../credentials/credential-sync.service.js';
import { UsersModel } from '../models/users.model.js';
import { CredentialCipher } from '../security/credential-cipher.js';
import { isolatedDatabase } from './helpers/database.js';
import { HttpClient } from './helpers/http-client.js';

const input = {
    name: 'Example Router',
    ip_address: '192.0.2.10',
    port: 22,
    transport: 'ssh',
    oxidized_model: 'ios',
    backup_interval: 3600,
    timeout: 20,
    tags: ['Example Tag'],
};

test(
    'approval revocation preserves history and rolls back when auditing fails',
    { skip: !process.env.NETKEEP_TEST_DATABASE_URL },
    async () => {
        await isolatedDatabase(async (database) => {
            await new Migrator(database).run();
            await database.query(
                "INSERT INTO users (name,email,password,role) VALUES ('Example Administrator','operator@example.test','fictional-hash','administrator')",
            );
            const actor = await new UsersModel(database).findByEmail(
                'operator@example.test',
            );
            assert.ok(actor);
            const service = new DevicesService(
                database,
                new CredentialCipher('f'.repeat(32)),
            );
            const context = { ip: '127.0.0.1', userAgent: 'Example Test' };
            const created = await service.create(actor, input, context);
            assert.ok('id' in created);
            await database.query(
                "INSERT INTO backup_runs (device_id,status,started_at) VALUES ($1,'success',CURRENT_TIMESTAMP)",
                [created.id],
            );
            await database.query(
                "INSERT INTO collection_runs (uuid,device_id,trigger,status,scheduled_for) VALUES ($1,$2,'manual','success',CURRENT_TIMESTAMP)",
                [randomUUID(), created.id],
            );
            await database.query(
                `UPDATE devices SET enabled=true,status='healthy',approval_status='approved',approval_fingerprint='example-fingerprint',approved_at=CURRENT_TIMESTAMP,approved_resolved_addresses='["192.0.2.10"]',next_collection_at=CURRENT_TIMESTAMP,ssh_host_key='example-public-key'`,
            );
            await database.query(
                "ALTER TABLE audit_events ADD CONSTRAINT fictional_revoke_failure CHECK (action <> 'device.approval_revoked') NOT VALID",
            );
            await assert.rejects(
                service.revokeApproval(actor, created.id, context),
                {
                    message: 'database_operation_failed',
                },
            );
            assert.deepEqual(
                (await database.query('SELECT enabled,deleted_at FROM devices'))
                    .rows[0],
                { enabled: true, deleted_at: null },
            );
            await database.query(
                'ALTER TABLE audit_events DROP CONSTRAINT fictional_revoke_failure',
            );
            assert.equal(
                await service.revokeApproval(actor, created.id, context),
                'revoked',
            );
            const device = (
                await database.query(
                    'SELECT enabled,status,deleted_at,approval_status,approval_fingerprint,approved_by,approved_at,approved_resolved_addresses,next_collection_at,ssh_host_key FROM devices',
                )
            ).rows[0]!;
            assert.equal(device.enabled, false);
            assert.equal(device.status, 'pending');
            assert.equal(device.approval_status, 'revoked');

            for (const field of [
                'deleted_at',
                'approval_fingerprint',
                'approved_by',
                'approved_at',
                'approved_resolved_addresses',
                'next_collection_at',
            ]) {
                assert.equal(device[field], null);
            }

            assert.equal(device.ssh_host_key, 'example-public-key');
            assert.equal(
                (
                    await database.query(
                        'SELECT id FROM backup_runs WHERE device_id=$1',
                        [created.id],
                    )
                ).rowCount,
                1,
            );
            assert.equal(
                (
                    await database.query(
                        'SELECT id FROM collection_runs WHERE device_id=$1',
                        [created.id],
                    )
                ).rowCount,
                1,
            );
            assert.equal(
                (
                    await database.query(
                        'SELECT tag_id FROM device_tag WHERE device_id=$1',
                        [created.id],
                    )
                ).rowCount,
                1,
            );
            assert.deepEqual(
                (
                    await database.query(
                        "SELECT metadata FROM audit_events WHERE action='device.approval_revoked'",
                    )
                ).rows[0]!.metadata,
                {},
            );
            assert.equal((await service.page('', 1)).devices.total, 1);
            assert.ok(await service.edit(created.id));
            await database.query(
                'UPDATE devices SET deleted_at=CURRENT_TIMESTAMP',
            );
            assert.equal(
                await service.revokeApproval(actor, created.id, context),
                'missing',
            );
            assert.ok('id' in (await service.create(actor, input, context)));
            await database.query("UPDATE users SET role='operator'");
            assert.equal(
                await service.revokeApproval(actor, created.id, context),
                'forbidden',
            );
        });
    },
);

test(
    'approval revocation route enforces CSRF and roles and reports synchronization failure',
    { skip: !process.env.NETKEEP_TEST_DATABASE_URL },
    async (t) => {
        await isolatedDatabase(async (database) => {
            await new Migrator(database).run();
            const password = 'Fictional-Revoke-Password-42!';
            await database.query(
                "INSERT INTO users (name,email,password,role) VALUES ('Example Administrator','operator@example.test',$1,'administrator'),('Example Viewer','viewer@example.test',$1,'viewer')",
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
            let synchronize = false;
            const sync = t.mock.method(
                app.get(CredentialSyncService),
                'refreshHosts',
                async () => synchronize,
            );
            await app.listen(0, '127.0.0.1');

            try {
                const client = new HttpClient(await app.getUrl());
                await client.request('/login');
                await client.request('/login', {
                    method: 'POST',
                    body: { email: 'operator@example.test', password },
                });
                await client.request('/devices', {
                    method: 'POST',
                    body: input,
                });
                const id = (await database.query('SELECT id FROM devices'))
                    .rows[0]!.id;
                assert.equal(
                    (
                        await client.request(`/devices/${id}/revoke-approval`, {
                            method: 'POST',
                            csrf: false,
                        })
                    ).status,
                    419,
                );
                const viewer = new HttpClient(await app.getUrl());
                await viewer.request('/login');
                await viewer.request('/login', {
                    method: 'POST',
                    body: { email: 'viewer@example.test', password },
                });
                assert.equal(
                    (
                        await viewer.request(`/devices/${id}/revoke-approval`, {
                            method: 'POST',
                        })
                    ).status,
                    403,
                );
                assert.equal(
                    (
                        await client.request(
                            '/devices/9223372036854775808/revoke-approval',
                            {
                                method: 'POST',
                            },
                        )
                    ).status,
                    404,
                );
                assert.equal(sync.mock.callCount(), 0);
                const unconfirmed = await client.request(
                    `/devices/${id}/revoke-approval`,
                    { method: 'POST' },
                );
                assert.equal(
                    unconfirmed.headers.get('location'),
                    '/user/confirm-password',
                );
                assert.equal(sync.mock.callCount(), 0);
                await client.request('/user/confirm-password', {
                    method: 'POST',
                    body: { password },
                });
                const response = await client.request(
                    `/devices/${id}/revoke-approval`,
                    {
                        method: 'POST',
                    },
                );
                assert.equal(response.status, 303);
                assert.equal(response.headers.get('location'), '/devices');
                assert.equal(sync.mock.callCount(), 1);
                const page = await (await client.request('/devices')).json();
                assert.equal(page.flash.toast.type, 'warning');
                assert.equal(page.props.devices.total, 1);
                synchronize = true;
                const successful = await client.request(
                    `/devices/${id}/revoke-approval`,
                    {
                        method: 'POST',
                        headers: {
                            Referer: `${await app.getUrl()}/devices/${id}/edit?tab=configuration`,
                        },
                    },
                );
                assert.equal(
                    successful.headers.get('location'),
                    `/devices/${id}/edit`,
                );
                const edit = await (
                    await client.request(`/devices/${id}/edit`)
                ).json();
                assert.equal(edit.flash.toast.type, 'success');
                assert.equal(edit.props.device.approval_status, 'revoked');
                assert.equal(edit.props.device.enabled, false);
                await database.query(
                    'UPDATE devices SET deleted_at=CURRENT_TIMESTAMP',
                );
                assert.equal(
                    (
                        await client.request(`/devices/${id}/revoke-approval`, {
                            method: 'POST',
                        })
                    ).status,
                    404,
                );
                assert.equal(sync.mock.callCount(), 2);
            } finally {
                await app.close();
            }
        });
    },
);
