import assert from 'node:assert/strict';
import { test } from 'node:test';
import { hashPassword } from '../auth/passwords.js';
import { createApplication } from '../application.js';
import { Migrator } from '../database/migrator.js';
import { UsersModel } from '../models/users.model.js';
import { UsersService } from '../users/users.service.js';
import { HttpClient } from './helpers/http-client.js';
import { isolatedDatabase } from './helpers/database.js';

test(
    'administrative updates preserve ownership and revoke disabled accounts transactionally',
    { skip: !process.env.NETKEEP_TEST_DATABASE_URL },
    async () => {
        await isolatedDatabase(async (database) => {
            await new Migrator(database).run();
            await database.query(
                "INSERT INTO users (name,email,password,role) VALUES ('Example Owner','owner@example.test','fictional-hash','owner'),('Example Admin','admin@example.test','fictional-hash','administrator'),('Example Viewer','viewer@example.test','fictional-hash','viewer')",
            );
            const users = new UsersModel(database);
            const owner = await users.findByEmail('owner@example.test');
            const admin = await users.findByEmail('admin@example.test');
            const viewer = await users.findByEmail('viewer@example.test');
            assert.ok(owner && admin && viewer);
            const service = new UsersService(database);
            const context = { ip: '127.0.0.1', userAgent: 'Example Test' };
            const input = {
                name: 'Example Updated',
                email: 'updated@example.test',
                role: 'operator' as const,
                locale: 'es',
                is_active: false,
            };
            assert.deepEqual(
                await service.update(admin, owner.id, input, context),
                { error: 'forbidden' },
            );
            assert.deepEqual(
                await service.update(owner, owner.id, input, context),
                { error: 'transfer_separately' },
            );
            assert.deepEqual(
                await service.update(admin, admin.id, input, context),
                { error: 'cannot_disable_self' },
            );
            assert.deepEqual(
                await service.update(
                    owner,
                    viewer.id,
                    { ...input, role: 'owner' },
                    context,
                ),
                { error: 'use_transfer' },
            );
            await database.query(
                "INSERT INTO web_sessions (id,payload,expires_at) VALUES ($1,$2,CURRENT_TIMESTAMP + INTERVAL '1 hour')",
                ['a'.repeat(64), JSON.stringify({ userId: viewer.id })],
            );
            await database.query(
                "ALTER TABLE audit_events ADD CONSTRAINT fictional_failure CHECK (action <> 'user.updated')",
            );
            await assert.rejects(
                service.update(owner, viewer.id, input, context),
                { message: 'database_operation_failed' },
            );
            assert.equal((await users.findById(viewer.id))?.is_active, true);
            assert.equal(
                (await database.query('SELECT id FROM web_sessions')).rowCount,
                1,
            );
            await database.query(
                'ALTER TABLE audit_events DROP CONSTRAINT fictional_failure',
            );
            assert.deepEqual(
                await service.update(
                    owner,
                    viewer.id,
                    { ...input, email: admin.email },
                    context,
                ),
                { error: 'duplicate' },
            );
            const result = await service.update(
                owner,
                viewer.id,
                input,
                context,
            );
            assert.deepEqual(result, {
                updated: true,
                oldEmail: viewer.email,
                newEmail: input.email,
                locale: 'es',
            });
            assert.equal((await users.findById(viewer.id))?.is_active, false);
            assert.equal(
                (await database.query('SELECT id FROM web_sessions')).rowCount,
                0,
            );
            assert.deepEqual(
                (
                    await database.query(
                        "SELECT metadata FROM audit_events WHERE action='user.updated'",
                    )
                ).rows[0]!.metadata,
                { role: 'operator', is_active: false, email_changed: true },
            );
            await database.query("UPDATE users SET role='viewer' WHERE id=$1", [
                admin.id,
            ]);
            assert.deepEqual(
                await service.update(admin, viewer.id, input, context),
                { error: 'forbidden' },
            );
        });
    },
);

test(
    'user editing requires confirmation, validates the form and supports PUT and PATCH',
    { skip: !process.env.NETKEEP_TEST_DATABASE_URL },
    async () => {
        await isolatedDatabase(async (database) => {
            await new Migrator(database).run();
            const password = 'Fictional-Edit-Password-42!';
            await database.query(
                "INSERT INTO users (name,email,password,role) VALUES ('Example Owner','owner@example.test',$1,'owner'),('Example Target','target@example.test',$1,'viewer')",
                [await hashPassword(password)],
            );
            await database.query(
                "INSERT INTO organizations (name,slug,setup_completed_at) VALUES ('Example Organization','example',CURRENT_TIMESTAMP)",
            );
            const target = await new UsersModel(database).findByEmail(
                'target@example.test',
            );
            assert.ok(target);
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
                const path = '/users/' + target.id;
                const body = {
                    name: 'Example Edited',
                    email: target.email,
                    role: 'operator',
                    locale: 'es',
                    is_active: true,
                };
                assert.equal(
                    (
                        await client.request(path, { method: 'PUT', body })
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
                            method: 'PUT',
                            body,
                            csrf: false,
                        })
                    ).status,
                    419,
                );
                const invalid = await client.request(path, {
                    method: 'PUT',
                    body: { ...body, is_active: 'invalid' },
                    headers: { Accept: 'application/json', 'X-Inertia': '' },
                });
                assert.equal(invalid.status, 422);

                for (const method of ['PUT', 'PATCH']) {
                    assert.equal(
                        (await client.request(path, { method, body })).status,
                        303,
                    );
                }

                assert.equal(
                    (await new UsersModel(database).findById(target.id))?.name,
                    'Example Edited',
                );
            } finally {
                await app.close();
            }
        });
    },
);
