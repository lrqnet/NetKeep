import assert from 'node:assert/strict';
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
    password_override: 'fictional-secret',
};

test(
    'device edits preserve unchanged secrets and invalidate sensitive changes atomically',
    { skip: !process.env.NETKEEP_TEST_DATABASE_URL },
    async () => {
        await isolatedDatabase(async (database) => {
            await new Migrator(database).run();
            await database.query(
                "INSERT INTO users (name,email,password,role) VALUES ('Example Operator','operator@example.test','fictional-hash','operator')",
            );
            const actor = await new UsersModel(database).findByEmail(
                'operator@example.test',
            );
            assert.ok(actor);
            const cipher = new CredentialCipher('f'.repeat(32));
            const service = new DevicesService(database, cipher);
            const context = { ip: '127.0.0.1', userAgent: 'Example Test' };
            const created = await service.create(actor, input, context);
            assert.ok('id' in created);
            await database.query(
                "UPDATE devices SET enabled=true,approval_status='approved',approval_fingerprint='fictional-fingerprint',approved_by=$1,approved_at=CURRENT_TIMESTAMP,approved_resolved_addresses=$2,next_collection_at=CURRENT_TIMESTAMP",
                [actor.id, JSON.stringify(['192.0.2.10'])],
            );
            assert.deepEqual(
                await service.update(
                    actor,
                    created.id,
                    {
                        ...input,
                        name: 'Example Renamed',
                        password_override: '',
                    },
                    context,
                ),
                { invalidated: false },
            );
            assert.deepEqual(
                await service.update(
                    actor,
                    created.id,
                    { ...input, password_override: 'fictional-secret' },
                    context,
                ),
                { invalidated: false },
            );
            assert.equal(
                (await database.query('SELECT enabled FROM devices')).rows[0]!
                    .enabled,
                true,
            );
            await database.query(
                "ALTER TABLE audit_events ADD CONSTRAINT fictional_update_failure CHECK (action <> 'device.updated') NOT VALID",
            );
            await assert.rejects(
                service.update(
                    actor,
                    created.id,
                    {
                        ...input,
                        password_override: 'fictional-changed',
                        tags: ['Example Rollback'],
                    },
                    context,
                ),
                { message: 'database_operation_failed' },
            );
            const rollback = (
                await database.query(
                    'SELECT enabled,password_override FROM devices',
                )
            ).rows[0]!;
            assert.equal(rollback.enabled, true);
            assert.equal(
                cipher.decrypt(rollback.password_override),
                'fictional-secret',
            );
            assert.equal(
                (
                    await database.query(
                        "SELECT id FROM tags WHERE name='Example Rollback'",
                    )
                ).rowCount,
                0,
            );
            await database.query(
                'ALTER TABLE audit_events DROP CONSTRAINT fictional_update_failure',
            );
            assert.deepEqual(
                await service.update(
                    actor,
                    created.id,
                    { ...input, password_override: 'fictional-changed' },
                    context,
                ),
                { invalidated: true },
            );
            const changed = (
                await database.query(
                    'SELECT enabled,approval_status,approval_fingerprint,approved_by,approved_at,approved_resolved_addresses,next_collection_at FROM devices',
                )
            ).rows[0]!;
            assert.deepEqual(changed, {
                enabled: false,
                approval_status: 'pending',
                approval_fingerprint: null,
                approved_by: null,
                approved_at: null,
                approved_resolved_addresses: null,
                next_collection_at: null,
            });
            const audit = (
                await database.query(
                    "SELECT metadata FROM audit_events WHERE action='device.updated' ORDER BY id DESC LIMIT 1",
                )
            ).rows[0]!.metadata;
            assert.equal(
                JSON.stringify(audit).includes('fictional-changed'),
                false,
            );
            assert.equal(audit.fields.includes('password_override'), false);
            assert.equal(
                (
                    await database.query(
                        "SELECT id FROM audit_events WHERE action='device.approval_invalidated'",
                    )
                ).rowCount,
                1,
            );
            assert.deepEqual(
                await service.update(actor, '999999', input, context),
                { missing: true },
            );
            await database.query("UPDATE users SET role='viewer'");
            assert.deepEqual(
                await service.update(actor, created.id, input, context),
                { forbidden: true },
            );
        });
    },
);

test(
    'device update routes preserve validation and warn when collector synchronization fails',
    { skip: !process.env.NETKEEP_TEST_DATABASE_URL },
    async (t) => {
        await isolatedDatabase(async (database) => {
            await new Migrator(database).run();
            const password = 'Fictional-Update-Password-42!';
            await database.query(
                "INSERT INTO users (name,email,password,role) VALUES ('Example Operator','operator@example.test',$1,'operator')",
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
            const sync = t.mock.method(
                app.get(CredentialSyncService),
                'refreshHosts',
                async () => false,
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
                        await client.request(`/devices/${id}`, {
                            method: 'PUT',
                            csrf: false,
                            body: input,
                        })
                    ).status,
                    419,
                );
                assert.equal(
                    (
                        await client.request(`/devices/${id}`, {
                            method: 'PUT',
                            body: {
                                ...input,
                                name: 'Example Renamed',
                                password_override: '',
                            },
                        })
                    ).headers.get('location'),
                    `/devices/${id}/edit`,
                );
                assert.equal(sync.mock.callCount(), 0);
                assert.equal(
                    (
                        await client.request(`/devices/${id}`, {
                            method: 'PATCH',
                            body: {
                                ...input,
                                ip_address: '192.0.2.11',
                                password_override: '',
                            },
                        })
                    ).status,
                    303,
                );
                assert.equal(sync.mock.callCount(), 1);
                assert.equal(
                    (await (await client.request(`/devices/${id}/edit`)).json())
                        .flash.toast.type,
                    'warning',
                );
                await client.request(`/devices/${id}`, {
                    method: 'PUT',
                    body: { ...input, port: 0 },
                });
                assert.ok(
                    (await (await client.request(`/devices/${id}/edit`)).json())
                        .props.errors.port,
                );
                assert.equal(
                    (
                        await client.request('/devices/9223372036854775808', {
                            method: 'PUT',
                            body: input,
                        })
                    ).status,
                    404,
                );
            } finally {
                await app.close();
            }
        });
    },
);
