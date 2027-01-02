import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createApplication } from '../application.js';
import { hashPassword } from '../auth/passwords.js';
import { Migrator } from '../database/migrator.js';
import { DevicesService } from '../devices/devices.service.js';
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
    'device creation is encrypted, disabled and atomic with tags and audit',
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
            assert.deepEqual(
                await service.create(
                    actor,
                    { ...input, site_id: '999' },
                    context,
                ),
                { field: 'site_id', rule: 'exists' },
            );
            const results = await Promise.all([
                service.create(actor, input, context),
                service.create(actor, input, context),
            ]);
            assert.equal(results.filter((result) => 'id' in result).length, 1);
            assert.equal(
                results.filter(
                    (result) => 'field' in result && result.rule === 'unique',
                ).length,
                1,
            );
            const row = (await database.query('SELECT * FROM devices'))
                .rows[0]!;
            assert.equal(row.enabled, false);
            assert.equal(row.status, 'pending');
            assert.equal(row.approval_status, 'pending');
            assert.notEqual(row.password_override, input.password_override);
            assert.equal(
                cipher.decrypt(row.password_override),
                input.password_override,
            );
            assert.equal(
                (await database.query('SELECT * FROM device_tag')).rowCount,
                1,
            );
            const audit = (
                await database.query(
                    "SELECT metadata,subject_type FROM audit_events WHERE action='device.created'",
                )
            ).rows[0]!;
            assert.deepEqual(audit.metadata, {
                name: input.name,
                ip_address: input.ip_address,
            });
            assert.equal(audit.subject_type, 'App\\Models\\Device');
            await database.query(
                "ALTER TABLE audit_events ADD CONSTRAINT fictional_device_audit_failure CHECK (action <> 'device.created') NOT VALID",
            );
            await assert.rejects(
                service.create(
                    actor,
                    {
                        ...input,
                        name: 'Example Failed',
                        tags: ['Example Rollback'],
                    },
                    context,
                ),
                { message: 'database_operation_failed' },
            );
            assert.equal(
                (
                    await database.query(
                        "SELECT id FROM devices WHERE name='Example Failed'",
                    )
                ).rowCount,
                0,
            );
            assert.equal(
                (
                    await database.query(
                        "SELECT id FROM tags WHERE name='Example Rollback'",
                    )
                ).rowCount,
                0,
            );
            await database.query("UPDATE users SET role='viewer'");
            assert.deepEqual(
                await service.create(
                    actor,
                    { ...input, name: 'Example Forbidden' },
                    context,
                ),
                { forbidden: true },
            );
        });
    },
);

test(
    'device creation route validates forms, CSRF and inventory permissions',
    { skip: !process.env.NETKEEP_TEST_DATABASE_URL },
    async () => {
        await isolatedDatabase(async (database) => {
            await new Migrator(database).run();
            const password = 'Fictional-Create-Password-42!';
            await database.query(
                "INSERT INTO users (name,email,password,role) VALUES ('Example Operator','operator@example.test',$1,'operator'),('Example Viewer','viewer@example.test',$1,'viewer')",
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
            await app.listen(0, '127.0.0.1');

            try {
                const client = new HttpClient(await app.getUrl());
                await client.request('/login');
                await client.request('/login', {
                    method: 'POST',
                    body: { email: 'operator@example.test', password },
                });
                assert.equal(
                    (
                        await client.request('/devices', {
                            method: 'POST',
                            csrf: false,
                            body: input,
                        })
                    ).status,
                    419,
                );
                await client.request('/devices', {
                    method: 'POST',
                    body: { ...input, port: 0 },
                });
                assert.ok(
                    (await (await client.request('/devices')).json()).props
                        .errors.port,
                );
                assert.equal(
                    (
                        await client.request('/devices', {
                            method: 'POST',
                            body: {
                                ...input,
                                enabled: true,
                                approval_status: 'approved',
                            },
                        })
                    ).status,
                    303,
                );
                const page = await (await client.request('/devices')).json();
                assert.equal(page.flash.toast.type, 'success');
                assert.equal(page.props.devices.data[0].enabled, false);
                assert.equal(
                    page.props.devices.data[0].approval_status,
                    'pending',
                );
                assert.equal(
                    JSON.stringify(page).includes('fictional-secret'),
                    false,
                );
                await client.request('/devices', {
                    method: 'POST',
                    body: input,
                });
                assert.ok(
                    (await (await client.request('/devices')).json()).props
                        .errors.name,
                );
                const viewer = new HttpClient(await app.getUrl());
                await viewer.request('/login');
                await viewer.request('/login', {
                    method: 'POST',
                    body: { email: 'viewer@example.test', password },
                });
                assert.equal(
                    (
                        await viewer.request('/devices', {
                            method: 'POST',
                            body: { ...input, name: 'Example Denied' },
                        })
                    ).status,
                    403,
                );
            } finally {
                await app.close();
            }
        });
    },
);
