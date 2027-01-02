import assert from 'node:assert/strict';
import { test } from 'node:test';
import { randomUUID } from 'node:crypto';
import { UsersModel } from '../models/users.model.js';
import { Migrator } from '../database/migrator.js';
import { CredentialCipher } from '../security/credential-cipher.js';
import { CredentialSyncService } from '../credentials/credential-sync.service.js';
import { CredentialsService } from '../credentials/credentials.service.js';
import { createApplication } from '../application.js';
import { hashPassword } from '../auth/passwords.js';
import { isolatedDatabase } from './helpers/database.js';
import { HttpClient } from './helpers/http-client.js';

test(
    'credential listing exposes flags instead of secrets and counts nondeleted devices',
    { skip: !process.env.NETKEEP_TEST_DATABASE_URL },
    async () => {
        await isolatedDatabase(async (database) => {
            await new Migrator(database).run();
            const cipher = new CredentialCipher('f'.repeat(32));
            const encrypted = cipher.encrypt('fictional-private-secret');
            const profile = (
                await database.query<{ id: string }>(
                    "INSERT INTO credential_profiles (name,username,password,enable_secret,private_key,private_key_passphrase) VALUES ('Example Profile','example-user',$1,$2,$1,$1) RETURNING id",
                    [encrypted, cipher.encrypt('  ')],
                )
            ).rows[0]!;

            for (const deleted of [false, true]) {
                await database.query(
                    "INSERT INTO devices (uuid,name,ip_address,oxidized_model,credential_profile_id,deleted_at) VALUES ($1,'Example Device','192.0.2.10','example',$2,CASE WHEN $3 THEN CURRENT_TIMESTAMP ELSE NULL END)",
                    [randomUUID(), profile.id, deleted],
                );
            }

            const profiles = await new CredentialsService(
                database,
                cipher,
            ).list();
            assert.equal(profiles[0]!.devices_count, 1);
            assert.equal(profiles[0]!.has_password, true);
            assert.equal(profiles[0]!.has_enable, false);
            assert.equal(profiles[0]!.has_private_key, true);
            assert.equal(JSON.stringify(profiles).includes(encrypted), false);
            assert.equal(
                JSON.stringify(profiles).includes('fictional-private'),
                false,
            );
            assert.equal('private_key_passphrase' in profiles[0]!, false);
            assert.equal('password' in profiles[0]!, false);
        });
    },
);

test(
    'credentials page requires administrator permissions and returns the existing contract',
    { skip: !process.env.NETKEEP_TEST_DATABASE_URL },
    async () => {
        await isolatedDatabase(async (database) => {
            await new Migrator(database).run();
            const password = 'Fictional-Credentials-Password-42!';
            await database.query(
                "INSERT INTO users (name,email,password,role) VALUES ('Example Owner','owner@example.test',$1,'owner'),('Example Viewer','viewer@example.test',$1,'viewer')",
                [await hashPassword(password)],
            );
            await database.query(
                "INSERT INTO credential_profiles (name) VALUES ('Example Empty')",
            );
            const app = await createApplication(database, {
                appKey: 'f'.repeat(32),
                sessionLifetime: 7200000,
                secureCookies: false,
                trustedProxies: ['loopback'],
            });
            await app.listen(0, '127.0.0.1');

            try {
                const client = new HttpClient(await app.getUrl());
                assert.equal(
                    (await client.request('/credentials')).headers.get(
                        'location',
                    ),
                    '/login',
                );
                await client.request('/login', {
                    method: 'POST',
                    body: { email: 'owner@example.test', password },
                });
                assert.equal(
                    (await client.request('/credentials')).headers.get(
                        'location',
                    ),
                    '/setup',
                );
                await database.query(
                    "INSERT INTO organizations (name,slug,setup_completed_at) VALUES ('Example Organization','example',CURRENT_TIMESTAMP)",
                );
                const response = await client.request('/credentials');
                assert.equal(response.status, 200);
                assert.equal(
                    response.headers.get('cache-control'),
                    'no-store, private',
                );
                const page = await response.json();
                assert.equal(page.component, 'credentials/index');
                assert.equal(page.props.profiles[0].has_password, false);
                const viewer = new HttpClient(await app.getUrl());
                await viewer.request('/login');
                await viewer.request('/login', {
                    method: 'POST',
                    body: { email: 'viewer@example.test', password },
                });
                assert.equal(
                    (await viewer.request('/credentials')).status,
                    403,
                );
            } finally {
                await app.close();
            }
        });
    },
);

test(
    'credential creation encrypts all secrets and audits only field names atomically',
    { skip: !process.env.NETKEEP_TEST_DATABASE_URL },
    async () => {
        await isolatedDatabase(async (database) => {
            await new Migrator(database).run();
            await database.query(
                "INSERT INTO users (name,email,password,role) VALUES ('Example Owner','owner@example.test','fictional-hash','owner')",
            );
            const actor = await new UsersModel(database).findByEmail(
                'owner@example.test',
            );
            assert.ok(actor);
            const cipher = new CredentialCipher('f'.repeat(32));
            const service = new CredentialsService(database, cipher);
            const input = {
                name: 'Example Created',
                username: 'example',
                password: 'fictional-password',
                enable_secret: 'fictional-enable',
                private_key: 'fictional-key',
                private_key_passphrase: 'fictional-passphrase',
            };
            const context = { ip: '127.0.0.1', userAgent: 'Example Test' };
            const created = await service.create(actor, input, context);
            assert.ok('id' in created);
            const row = (
                await database.query(
                    'SELECT * FROM credential_profiles WHERE id=$1',
                    [created.id],
                )
            ).rows[0]!;

            for (const field of [
                'password',
                'enable_secret',
                'private_key',
                'private_key_passphrase',
            ] as const) {
                assert.notEqual(row[field], input[field]);
                assert.equal(cipher.decrypt(row[field]), input[field]);
            }

            assert.equal(row.created_by, actor.id);
            const audit = (
                await database.query(
                    "SELECT metadata FROM audit_events WHERE action='credential.created'",
                )
            ).rows[0]!.metadata;
            assert.deepEqual(audit.fields, Object.keys(input));
            assert.equal(JSON.stringify(audit).includes('fictional-'), false);
            assert.deepEqual(await service.create(actor, input, context), {
                error: 'duplicate',
            });
            await database.query(
                "ALTER TABLE audit_events ADD CONSTRAINT fictional_failure CHECK (action <> 'credential.created') NOT VALID",
            );
            await assert.rejects(
                service.create(
                    actor,
                    { ...input, name: 'Example Rollback' },
                    context,
                ),
                { message: 'database_operation_failed' },
            );
            assert.equal(
                (await database.query('SELECT id FROM credential_profiles'))
                    .rowCount,
                1,
            );
            await database.query("UPDATE users SET role='viewer'");
            assert.deepEqual(
                await service.create(
                    actor,
                    { ...input, name: 'Example Forbidden' },
                    context,
                ),
                { error: 'forbidden' },
            );
        });
    },
);

test(
    'credential edits invalidate approvals only for changed secrets and roll back as a unit',
    { skip: !process.env.NETKEEP_TEST_DATABASE_URL },
    async () => {
        await isolatedDatabase(async (database) => {
            await new Migrator(database).run();
            await database.query(
                "INSERT INTO users (name,email,password,role) VALUES ('Example Owner','owner@example.test','fictional-hash','owner')",
            );
            const actor = await new UsersModel(database).findByEmail(
                'owner@example.test',
            );
            assert.ok(actor);
            const cipher = new CredentialCipher('f'.repeat(32));
            const service = new CredentialsService(database, cipher);
            const context = { ip: '127.0.0.1', userAgent: 'Example Test' };
            const created = await service.create(
                actor,
                {
                    name: 'Example Profile',
                    username: 'example',
                    password: 'fictional-original',
                },
                context,
            );
            assert.ok('id' in created);
            await database.query(
                "INSERT INTO devices (uuid,name,ip_address,oxidized_model,credential_profile_id,enabled,approval_status,approval_fingerprint,next_collection_at) VALUES ($1,'Example Device','192.0.2.10','example',$2,true,'approved','fictional-fingerprint',CURRENT_TIMESTAMP)",
                [randomUUID(), created.id],
            );
            assert.deepEqual(
                await service.update(
                    actor,
                    created.id,
                    { name: 'Example Renamed', password: 'fictional-original' },
                    context,
                ),
                { invalidated: 0 },
            );
            assert.deepEqual(
                await service.update(
                    actor,
                    created.id,
                    { name: 'Example Renamed', password: '' },
                    context,
                ),
                { invalidated: 0 },
            );
            await database.query(
                "ALTER TABLE audit_events ADD CONSTRAINT fictional_update_failure CHECK (action <> 'credential.updated') NOT VALID",
            );
            await assert.rejects(
                service.update(
                    actor,
                    created.id,
                    { name: 'Example Renamed', password: 'fictional-changed' },
                    context,
                ),
                { message: 'database_operation_failed' },
            );
            assert.equal(
                (await database.query('SELECT enabled FROM devices')).rows[0]!
                    .enabled,
                true,
            );
            assert.equal(
                cipher.decrypt(
                    (
                        await database.query(
                            'SELECT password FROM credential_profiles',
                        )
                    ).rows[0]!.password,
                ),
                'fictional-original',
            );
            await database.query(
                'ALTER TABLE audit_events DROP CONSTRAINT fictional_update_failure',
            );
            assert.deepEqual(
                await service.update(
                    actor,
                    created.id,
                    { name: 'Example Renamed', password: 'fictional-changed' },
                    context,
                ),
                { invalidated: 1 },
            );
            const device = (
                await database.query(
                    'SELECT enabled,status,approval_status,approval_fingerprint,next_collection_at FROM devices',
                )
            ).rows[0]!;
            assert.deepEqual(device, {
                enabled: false,
                status: 'pending',
                approval_status: 'pending',
                approval_fingerprint: null,
                next_collection_at: null,
            });
            const audit = (
                await database.query(
                    "SELECT metadata FROM audit_events WHERE action='credential.updated' ORDER BY id DESC LIMIT 1",
                )
            ).rows[0]!.metadata;
            assert.equal(audit.invalidated_devices, 1);
            assert.equal(
                JSON.stringify(audit).includes('fictional-changed'),
                false,
            );
        });
    },
);

test(
    'credential deletion refuses attached devices and rolls back on audit failure',
    { skip: !process.env.NETKEEP_TEST_DATABASE_URL },
    async () => {
        await isolatedDatabase(async (database) => {
            await new Migrator(database).run();
            await database.query(
                "INSERT INTO users (name,email,password,role) VALUES ('Example Owner','owner@example.test','fictional-hash','owner')",
            );
            const actor = await new UsersModel(database).findByEmail(
                'owner@example.test',
            );
            assert.ok(actor);
            const service = new CredentialsService(
                database,
                new CredentialCipher('f'.repeat(32)),
            );
            const context = { ip: '127.0.0.1', userAgent: 'Example Test' };
            const created = await service.create(
                actor,
                { name: 'Example Profile', password: 'fictional-password' },
                context,
            );
            assert.ok('id' in created);
            await database.query(
                "INSERT INTO devices (uuid,name,ip_address,oxidized_model,credential_profile_id) VALUES ($1,'Example Device','192.0.2.10','example',$2)",
                [randomUUID(), created.id],
            );
            assert.equal(
                await service.remove(actor, created.id, context),
                'in_use',
            );
            await database.query(
                'UPDATE devices SET deleted_at=CURRENT_TIMESTAMP',
            );
            await database.query(
                "ALTER TABLE audit_events ADD CONSTRAINT fictional_delete_failure CHECK (action <> 'credential.deleted') NOT VALID",
            );
            await assert.rejects(service.remove(actor, created.id, context), {
                message: 'database_operation_failed',
            });
            assert.equal(
                (
                    await database.query(
                        'SELECT credential_profile_id FROM devices',
                    )
                ).rows[0]!.credential_profile_id,
                created.id,
            );
            await database.query(
                'ALTER TABLE audit_events DROP CONSTRAINT fictional_delete_failure',
            );
            assert.equal(
                await service.remove(actor, created.id, context),
                'deleted',
            );
            assert.equal(
                (
                    await database.query(
                        'SELECT credential_profile_id FROM devices',
                    )
                ).rows[0]!.credential_profile_id,
                null,
            );
            assert.equal(
                await service.remove(actor, created.id, context),
                'missing',
            );
            assert.deepEqual(
                (
                    await database.query(
                        "SELECT metadata FROM audit_events WHERE action='credential.deleted'",
                    )
                ).rows[0]!.metadata,
                { name: 'Example Profile' },
            );
        });
    },
);

test(
    'credential mutation routes preserve forms, authorization, CSRF and report collector failures',
    { skip: !process.env.NETKEEP_TEST_DATABASE_URL },
    async (t) => {
        await isolatedDatabase(async (database) => {
            await new Migrator(database).run();
            const password = 'Fictional-Credentials-Password-42!';
            await database.query(
                "INSERT INTO users (name,email,password,role) VALUES ('Example Owner','owner@example.test',$1,'owner'),('Example Viewer','viewer@example.test',$1,'viewer')",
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
                'synchronize',
                async () => true,
            );
            await app.listen(0, '127.0.0.1');

            try {
                const client = new HttpClient(await app.getUrl());
                await client.request('/login');
                await client.request('/login', {
                    method: 'POST',
                    body: { email: 'owner@example.test', password },
                });
                assert.equal(
                    (
                        await client.request('/credentials', {
                            method: 'POST',
                            csrf: false,
                            body: {
                                name: 'Example Profile',
                                password: 'fictional-secret',
                            },
                        })
                    ).status,
                    419,
                );
                await client.request('/credentials', {
                    method: 'POST',
                    body: { name: 'Example Profile' },
                });
                assert.ok(
                    (await (await client.request('/credentials')).json()).props
                        .errors.password,
                );
                assert.equal(
                    (
                        await client.request('/credentials', {
                            method: 'POST',
                            body: {
                                name: 'Example Profile',
                                password: 'fictional-secret',
                            },
                        })
                    ).status,
                    303,
                );
                const id = (
                    await database.query('SELECT id FROM credential_profiles')
                ).rows[0]!.id as string;
                assert.equal(sync.mock.callCount(), 1);
                const created = await (
                    await client.request('/credentials')
                ).json();
                assert.equal(created.flash.toast.type, 'success');
                assert.equal(
                    JSON.stringify(created).includes('fictional-secret'),
                    false,
                );
                await client.request('/credentials', {
                    method: 'POST',
                    body: {
                        name: 'Example Profile',
                        password: 'fictional-secret',
                    },
                });
                assert.ok(
                    (await (await client.request('/credentials')).json()).props
                        .errors.name,
                );
                assert.equal(sync.mock.callCount(), 1);

                for (const method of ['PUT', 'PATCH']) {
                    assert.equal(
                        (
                            await client.request(`/credentials/${id}`, {
                                method,
                                body: { name: 'Example Renamed', password: '' },
                            })
                        ).status,
                        303,
                    );
                }

                assert.equal(
                    (
                        await client.request(
                            '/credentials/9223372036854775808',
                            { method: 'DELETE' },
                        )
                    ).status,
                    404,
                );
                await database.query(
                    "INSERT INTO devices (uuid,name,ip_address,oxidized_model,credential_profile_id) VALUES ($1,'Example Device','192.0.2.10','example',$2)",
                    [randomUUID(), id],
                );
                assert.equal(
                    (
                        await client.request(`/credentials/${id}`, {
                            method: 'DELETE',
                        })
                    ).status,
                    422,
                );
                const viewer = new HttpClient(await app.getUrl());
                await viewer.request('/login');
                await viewer.request('/login', {
                    method: 'POST',
                    body: { email: 'viewer@example.test', password },
                });
                assert.equal(
                    (
                        await viewer.request(`/credentials/${id}`, {
                            method: 'DELETE',
                        })
                    ).status,
                    403,
                );
                await database.query(
                    'UPDATE devices SET deleted_at=CURRENT_TIMESTAMP',
                );
                sync.mock.mockImplementation(async () => false);
                assert.equal(
                    (
                        await client.request(`/credentials/${id}`, {
                            method: 'DELETE',
                        })
                    ).status,
                    303,
                );
                const deleted = await (
                    await client.request('/credentials')
                ).json();
                assert.equal(deleted.flash.toast.type, 'warning');
                assert.equal(deleted.props.profiles.length, 0);
                assert.equal(
                    (
                        await database.query(
                            "SELECT id FROM audit_events WHERE action='credential.deleted'",
                        )
                    ).rowCount,
                    1,
                );
            } finally {
                await app.close();
            }
        });
    },
);
