import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Migrator } from '../database/migrator.js';
import { UsersModel } from '../models/users.model.js';
import { UsersService } from '../users/users.service.js';
import { createApplication } from '../application.js';
import { hashPassword } from '../auth/passwords.js';
import { isolatedDatabase } from './helpers/database.js';
import { HttpClient } from './helpers/http-client.js';

test(
    'ownership transfer serializes competing requests and atomically disables dangerous settings',
    { skip: !process.env.NETKEEP_TEST_DATABASE_URL },
    async () => {
        await isolatedDatabase(async (database) => {
            await new Migrator(database).run();
            await database.query(
                "INSERT INTO users (name,email,password,role) VALUES ('Example Owner','owner@example.test','fictional-hash','owner'),('Example Next','next@example.test','fictional-hash','viewer'),('Example Other','other@example.test','fictional-hash','viewer')",
            );
            await database.query(
                "INSERT INTO organizations (name,slug,settings) VALUES ('Example Organization','example',$1)",
                [
                    JSON.stringify({
                        example: 'preserved',
                        dangerous_features: {
                            http_ip_login: { enabled: true },
                        },
                    }),
                ],
            );
            const users = new UsersModel(database);
            const actor = await users.findByEmail('owner@example.test');
            const target = await users.findByEmail('next@example.test');
            const other = await users.findByEmail('other@example.test');
            assert.ok(actor && target && other);
            const service = new UsersService(database);
            const context = { ip: '127.0.0.1', userAgent: 'Example Test' };
            assert.equal(
                await service.transferOwnership(actor, actor.id, context),
                'already_owner',
            );
            await database.query(
                'UPDATE users SET is_active=false WHERE id=$1',
                [target.id],
            );
            assert.equal(
                await service.transferOwnership(actor, target.id, context),
                'owner_must_be_active',
            );
            await database.query(
                'UPDATE users SET is_active=true WHERE id=$1',
                [target.id],
            );
            await database.query(
                "ALTER TABLE audit_events ADD CONSTRAINT fictional_failure CHECK (action <> 'ownership.transferred')",
            );
            await assert.rejects(
                service.transferOwnership(actor, target.id, context),
                { message: 'database_operation_failed' },
            );
            assert.equal((await users.findById(actor.id))?.role, 'owner');
            assert.equal(
                (await database.query('SELECT settings FROM organizations'))
                    .rows[0]!.settings.dangerous_features.http_ip_login.enabled,
                true,
            );
            await database.query(
                'ALTER TABLE audit_events DROP CONSTRAINT fictional_failure',
            );
            const results = await Promise.all(
                [target.id, other.id].map((id) =>
                    service.transferOwnership(actor, id, context),
                ),
            );
            assert.deepEqual(results.sort(), ['forbidden', 'transferred']);
            assert.equal(
                (
                    await database.query(
                        "SELECT id FROM users WHERE role='owner'",
                    )
                ).rowCount,
                1,
            );
            assert.equal(
                (await users.findById(actor.id))?.role,
                'administrator',
            );
            assert.deepEqual(
                (await database.query('SELECT settings FROM organizations'))
                    .rows[0]!.settings,
                { example: 'preserved', dangerous_features: [] },
            );
            assert.equal(
                (
                    await database.query(
                        "SELECT id FROM audit_events WHERE action='ownership.transferred'",
                    )
                ).rowCount,
                1,
            );
        });
    },
);

test(
    'ownership HTTP route requires password confirmation and CSRF',
    { skip: !process.env.NETKEEP_TEST_DATABASE_URL },
    async () => {
        await isolatedDatabase(async (database) => {
            await new Migrator(database).run();
            const password = 'Fictional-Owner-Password-42!';
            await database.query(
                "INSERT INTO users (name,email,password,role) VALUES ('Example Owner','owner@example.test',$1,'owner'), ('Example Next','next@example.test',$1,'viewer')",
                [await hashPassword(password)],
            );
            const target = await new UsersModel(database).findByEmail(
                'next@example.test',
            );
            assert.ok(target);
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
                    body: { email: 'owner@example.test', password },
                });
                const path = '/users/' + target.id + '/transfer-ownership';
                assert.equal(
                    (
                        await client.request(path, { method: 'POST' })
                    ).headers.get('location'),
                    '/user/confirm-password',
                );
                await client.request('/user/confirm-password', {
                    method: 'POST',
                    body: { password },
                });
                assert.equal(
                    (
                        await client.request(path, {
                            method: 'POST',
                            csrf: false,
                        })
                    ).status,
                    419,
                );
                assert.equal(
                    (await client.request(path, { method: 'POST' })).status,
                    303,
                );
                assert.equal(
                    (await client.request(path, { method: 'POST' })).status,
                    403,
                );
                assert.equal(
                    (await (await client.request('/users')).json()).props.auth
                        .user.role,
                    'administrator',
                );
            } finally {
                await app.close();
            }
        });
    },
);
