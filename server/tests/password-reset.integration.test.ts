import assert from 'node:assert/strict';
import { test } from 'node:test';
import { PasswordResetMailer } from '../mail/password-reset-mailer.js';
import { createApplication } from '../application.js';
import { Migrator } from '../database/migrator.js';
import { PasswordResetService } from '../auth/password-reset.service.js';
import { verifyPassword } from '../auth/passwords.js';
import { HttpClient } from './helpers/http-client.js';
import { isolatedDatabase } from './helpers/database.js';

test(
    'password reset throttles issuance, consumes once, expires and revokes sessions atomically',
    { skip: !process.env.NETKEEP_TEST_DATABASE_URL },
    async () => {
        await isolatedDatabase(async (database) => {
            await new Migrator(database).run();
            const user = (
                await database.query<{ id: string }>(
                    "INSERT INTO users (name, email, password, role) VALUES ('Example Owner', 'owner@example.test', 'fictional-old-hash', 'owner') RETURNING id",
                )
            ).rows[0]!;
            const service = new PasswordResetService(database);
            const context = { ip: '127.0.0.1', userAgent: 'Example Test' };
            assert.equal(await service.issue('missing@example.test'), null);
            const issued = await service.issue('owner@example.test');
            assert.ok(issued);
            assert.equal(await service.issue('owner@example.test'), null);
            const stored = (
                await database.query('SELECT token FROM password_reset_tokens')
            ).rows[0]!.token;
            assert.notEqual(stored, issued.token);
            assert.equal(await verifyPassword(issued.token, stored), true);
            await database.query(
                "INSERT INTO web_sessions (id, payload, expires_at) VALUES ($1, $2, CURRENT_TIMESTAMP + INTERVAL '1 hour'), ($3, $4, CURRENT_TIMESTAMP + INTERVAL '1 hour')",
                [
                    'a'.repeat(64),
                    JSON.stringify({ userId: user.id }),
                    'b'.repeat(64),
                    JSON.stringify({ pendingUserId: user.id }),
                ],
            );
            assert.equal(
                await service.reset(
                    issued.email,
                    '0'.repeat(64),
                    'Fictional-New-Password-42!',
                    context,
                ),
                false,
            );
            const results = await Promise.all(
                [0, 1].map(() =>
                    service.reset(
                        issued.email,
                        issued.token,
                        'Fictional-New-Password-42!',
                        context,
                    ),
                ),
            );
            assert.equal(results.filter(Boolean).length, 1);
            assert.equal(
                (await database.query('SELECT id FROM web_sessions')).rowCount,
                0,
            );
            assert.equal(
                (
                    await database.query(
                        'SELECT email FROM password_reset_tokens',
                    )
                ).rowCount,
                0,
            );
            assert.equal(
                await verifyPassword(
                    'Fictional-New-Password-42!',
                    (await database.query('SELECT password FROM users'))
                        .rows[0]!.password,
                ),
                true,
            );
            const expired = await service.issue(issued.email);
            assert.ok(expired);
            await database.query(
                "UPDATE password_reset_tokens SET created_at = CURRENT_TIMESTAMP - INTERVAL '61 minutes'",
            );
            assert.equal(
                await service.reset(
                    expired.email,
                    expired.token,
                    'Fictional-Rejected-Password-42!',
                    context,
                ),
                false,
            );
            const rollback = await service.issue(issued.email);
            assert.ok(rollback);
            await database.query(
                "ALTER TABLE audit_events ADD CONSTRAINT fictional_failure CHECK (action <> 'auth.password_updated') NOT VALID",
            );
            await assert.rejects(
                service.reset(
                    rollback.email,
                    rollback.token,
                    'Fictional-Rejected-Password-42!',
                    context,
                ),
                { message: 'database_operation_failed' },
            );
            assert.equal(
                (
                    await database.query(
                        'SELECT email FROM password_reset_tokens',
                    )
                ).rowCount,
                1,
            );
            assert.equal(
                await verifyPassword(
                    'Fictional-New-Password-42!',
                    (await database.query('SELECT password FROM users'))
                        .rows[0]!.password,
                ),
                true,
            );
        });
    },
);

test(
    'resets through the existing Inertia form and flashes success once',
    { skip: !process.env.NETKEEP_TEST_DATABASE_URL },
    async () => {
        await isolatedDatabase(async (database) => {
            await new Migrator(database).run();
            await database.query(
                "INSERT INTO users (name, email, password, role) VALUES ('Example Owner', 'owner@example.test', 'fictional-old-hash', 'owner')",
            );
            const issued = await new PasswordResetService(database).issue(
                'owner@example.test',
            );
            assert.ok(issued);
            const app = await createApplication(database, {
                appKey: 'f'.repeat(32),
                sessionLifetime: 7200000,
                secureCookies: false,
                trustedProxies: ['loopback'],
            });
            await app.listen(0, '127.0.0.1');

            try {
                const client = new HttpClient(await app.getUrl());
                const page = await client.request(
                    `/reset-password/${issued.token}?email=owner%40example.test`,
                );
                assert.equal(page.status, 200);
                assert.equal(
                    page.headers.get('referrer-policy'),
                    'no-referrer',
                );
                const props = await page.json();
                assert.equal(props.component, 'auth/reset-password');
                assert.equal(props.props.token, issued.token);
                const body = {
                    token: issued.token,
                    email: issued.email,
                    password: 'Fictional-New-Password-42!',
                    password_confirmation: 'Fictional-New-Password-42!',
                };
                assert.equal(
                    (
                        await client.request('/reset-password', {
                            method: 'POST',
                            body,
                            csrf: false,
                        })
                    ).status,
                    419,
                );
                const invalid = await client.request('/reset-password', {
                    method: 'POST',
                    body: { ...body, password_confirmation: 'incorrect' },
                    headers: { Accept: 'application/json', 'X-Inertia': '' },
                });
                assert.equal(invalid.status, 422);
                assert.ok((await invalid.json()).errors.password);
                const reset = await client.request('/reset-password', {
                    method: 'POST',
                    body,
                });
                assert.equal(reset.status, 303);
                assert.equal(reset.headers.get('location'), '/login');
                assert.equal(
                    (await (await client.request('/login')).json()).props
                        .status,
                    'Your password has been reset.',
                );
                assert.equal(
                    (await (await client.request('/login')).json()).props
                        .status,
                    null,
                );
                const replay = await client.request('/reset-password', {
                    method: 'POST',
                    body,
                    headers: { Accept: 'application/json', 'X-Inertia': '' },
                });
                assert.equal(replay.status, 422);
            } finally {
                await app.close();
            }
        });
    },
);

test(
    'requests a reset link through the existing form without exposing tokens in HTTP',
    { skip: !process.env.NETKEEP_TEST_DATABASE_URL },
    async (t) => {
        await isolatedDatabase(async (database) => {
            await new Migrator(database).run();
            await database.query(
                "INSERT INTO users (name, email, password, role) VALUES ('Example Owner', 'owner@example.test', 'fictional-hash', 'owner')",
            );
            await database.query(
                "INSERT INTO organizations (name, slug, canonical_url) VALUES ('Example Organization', 'example', 'https://example.test')",
            );
            const app = await createApplication(database, {
                appKey: 'f'.repeat(32),
                sessionLifetime: 7200000,
                secureCookies: 'auto',
                trustedProxies: ['loopback'],
            });
            const delivered: Array<{
                email: string;
                token: string;
                locale: string;
            }> = [];
            t.mock.method(
                app.get(PasswordResetMailer),
                'send',
                async (
                    input: { email: string; token: string; locale: string },
                    origin: string,
                ) => {
                    assert.equal(origin, 'https://example.test');
                    delivered.push(input);
                },
            );
            await app.listen(0, '127.0.0.1');

            try {
                const client = new HttpClient(await app.getUrl());
                const headers = {
                    'X-Forwarded-Proto': 'https',
                    'X-Forwarded-Host': 'example.test',
                };
                assert.equal(
                    (await client.request('/forgot-password', { headers }))
                        .status,
                    200,
                );
                const send = (email: string) =>
                    client.request('/forgot-password', {
                        headers,
                        method: 'POST',
                        body: { email },
                    });
                assert.equal((await send('owner@example.test')).status, 303);
                assert.equal(delivered.length, 1);
                const page = await (
                    await client.request('/forgot-password', { headers })
                ).json();
                assert.equal(
                    page.props.status,
                    'We have emailed your password reset link.',
                );
                assert.equal(
                    JSON.stringify(page).includes(delivered[0]!.token),
                    false,
                );
                assert.equal((await send('owner@example.test')).status, 303);
                assert.equal((await send('missing@example.test')).status, 303);
                assert.equal(delivered.length, 1);
            } finally {
                await app.close();
            }
        });
    },
);
