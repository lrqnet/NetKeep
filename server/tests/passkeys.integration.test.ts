import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createApplication } from '../application.js';
import { Migrator } from '../database/migrator.js';
import { hashPassword } from '../auth/passwords.js';
import { isolatedDatabase } from './helpers/database.js';
import { HttpClient } from './helpers/http-client.js';
import { passkeyFixture } from './helpers/passkey-fixture.js';

const enabled = Boolean(process.env.NETKEEP_TEST_DATABASE_URL);

test(
    'deletes only owned passkeys after confirmation on the canonical HTTPS origin',
    { skip: !enabled },
    async () => {
        await isolatedDatabase(async (database) => {
            await new Migrator(database).run();
            const password = 'Fictional-Passkey-Test-Password-42!';
            const encoded = await hashPassword(password);
            const users = await database.query<{ id: string }>(
                "INSERT INTO users (name, email, password, role) VALUES ('Example Owner', 'owner@example.test', $1, 'owner'), ('Example Viewer', 'viewer@example.test', $1, 'viewer') RETURNING id",
                [encoded],
            );
            await database.query(
                "INSERT INTO organizations (name, slug, domain, setup_completed_at) VALUES ('Example Organization', 'example', 'localhost', CURRENT_TIMESTAMP)",
            );
            const keys = await database.query<{ id: string }>(
                "INSERT INTO passkeys (user_id, name, credential_id, credential, created_at) VALUES ($1, 'Example Owner Key', 'fictional-owner-id', '{}', CURRENT_TIMESTAMP), ($2, 'Example Viewer Key', 'fictional-viewer-id', '{}', CURRENT_TIMESTAMP) RETURNING id",
                [users.rows[0]!.id, users.rows[1]!.id],
            );
            const app = await createApplication(database, {
                appKey: 'f'.repeat(32),
                sessionLifetime: 7200000,
                secureCookies: 'auto',
                trustedProxies: ['loopback'],
            });
            await app.listen(0, '127.0.0.1');

            try {
                const client = new HttpClient(await app.getUrl());
                const headers = {
                    Accept: 'application/json',
                    'X-Inertia': '',
                    'X-Forwarded-Proto': 'https',
                    'X-Forwarded-Host': 'localhost',
                };
                const request = (
                    path: string,
                    options: Parameters<HttpClient['request']>[1] = {},
                ) =>
                    client.request(path, {
                        ...options,
                        headers: { ...headers, ...options.headers },
                    });
                await request('/login');
                const own = `/user/passkeys/${keys.rows[0]!.id}`;
                const other = `/user/passkeys/${keys.rows[1]!.id}`;
                assert.equal(
                    (await request(own, { method: 'DELETE' })).status,
                    401,
                );
                await request('/login', {
                    method: 'POST',
                    body: { email: 'owner@example.test', password },
                });
                assert.equal(
                    (await request(own, { method: 'DELETE' })).status,
                    423,
                );
                await request('/user/confirm-password', {
                    method: 'POST',
                    body: { password },
                });
                assert.equal(
                    (
                        await request(own, {
                            method: 'DELETE',
                            headers: { 'X-Forwarded-Proto': 'http' },
                        })
                    ).status,
                    403,
                );
                assert.equal(
                    (
                        await request(own, {
                            method: 'DELETE',
                            headers: { 'X-Forwarded-Host': '127.0.0.1' },
                        })
                    ).status,
                    403,
                );
                assert.equal(
                    (await request(own, { method: 'DELETE', csrf: false }))
                        .status,
                    419,
                );
                assert.equal(
                    (await request(other, { method: 'DELETE' })).status,
                    403,
                );
                assert.equal(
                    (
                        await request('/user/passkeys/not-an-id', {
                            method: 'DELETE',
                        })
                    ).status,
                    404,
                );
                assert.equal(
                    (
                        await request('/user/passkeys/999999999999999999999', {
                            method: 'DELETE',
                        })
                    ).status,
                    404,
                );
                const deleted = await request(own, { method: 'DELETE' });
                assert.equal(deleted.status, 200);
                assert.deepEqual(await deleted.json(), {
                    status: 'passkey-deleted',
                });
                assert.equal(
                    deleted.headers.get('cache-control'),
                    'no-store, private',
                );
                assert.equal(
                    (await request(own, { method: 'DELETE' })).status,
                    404,
                );
                const remaining = (
                    await database.query('SELECT id FROM passkeys')
                ).rows;
                assert.deepEqual(
                    remaining.map((row) => row.id),
                    [keys.rows[1]!.id],
                );
                const audit = (
                    await database.query(
                        "SELECT subject_id, metadata FROM audit_events WHERE action = 'auth.passkey_deleted'",
                    )
                ).rows;
                assert.equal(audit.length, 1);
                assert.equal(String(audit[0]!.subject_id), keys.rows[0]!.id);
                assert.deepEqual(audit[0]!.metadata, {});
            } finally {
                await app.close();
            }
        });
    },
);

test(
    'logs in with an existing passkey and confirms access using the frontend JSON contract',
    { skip: !enabled },
    async () => {
        await isolatedDatabase(async (database) => {
            await new Migrator(database).run();
            const fixture = passkeyFixture('ES256');
            const inserted = await database.query<{ id: string }>(
                "INSERT INTO users (name, email, password, role) VALUES ('Example Owner', 'owner@example.test', 'fictional-unused-password-hash', 'owner') RETURNING id",
            );
            await database.query(
                "INSERT INTO organizations (name, slug, canonical_url, setup_completed_at) VALUES ('Example Organization', 'example', 'https://example.test', CURRENT_TIMESTAMP)",
            );
            await database.query(
                "INSERT INTO passkeys (user_id, name, credential_id, credential, created_at) VALUES ($1, 'Example Existing Key', $2, $3, CURRENT_TIMESTAMP)",
                [
                    inserted.rows[0]!.id,
                    fixture.credentialId,
                    JSON.stringify(fixture.stored),
                ],
            );
            const app = await createApplication(database, {
                appKey: 'f'.repeat(32),
                sessionLifetime: 7200000,
                secureCookies: 'auto',
                trustedProxies: ['loopback'],
            });
            await app.listen(0, '127.0.0.1');

            try {
                const client = new HttpClient(await app.getUrl());
                const headers = {
                    Accept: 'application/json',
                    'X-Inertia': '',
                    'X-Forwarded-Proto': 'https',
                    'X-Forwarded-Host': 'example.test',
                };
                const request = (
                    path: string,
                    options: Parameters<HttpClient['request']>[1] = {},
                ) =>
                    client.request(path, {
                        ...options,
                        headers: { ...headers, ...options.headers },
                    });
                const optionsResponse = await request(
                    '/passkeys/login/options',
                );
                assert.equal(optionsResponse.status, 200);
                assert.equal(
                    optionsResponse.headers.get('cache-control'),
                    'no-store, private',
                );
                const options = (await optionsResponse.json()).options;
                assert.equal(options.rpId, 'example.test');
                assert.equal(options.userVerification, 'required');
                assert.deepEqual(options.allowCredentials, []);
                fixture.expected.challenge = options.challenge;
                const before = client.cookies.get('netkeep_session');
                assert.equal(
                    (
                        await request('/passkeys/login', {
                            method: 'POST',
                            body: { credential: fixture.response(1) },
                        })
                    ).status,
                    422,
                );
                assert.equal(
                    (
                        await request('/passkeys/login', {
                            method: 'POST',
                            body: { credential: fixture.response() },
                        })
                    ).status,
                    422,
                );
                fixture.expected.challenge = (
                    await (await request('/passkeys/login/options')).json()
                ).options.challenge;
                const login = await request('/passkeys/login', {
                    method: 'POST',
                    body: { credential: fixture.response(), remember: true },
                });
                assert.equal(login.status, 200);
                assert.deepEqual(await login.json(), {
                    redirect: '/dashboard',
                });
                assert.notEqual(client.cookies.get('netkeep_session'), before);
                const home = await (
                    await request('/', { headers: { 'X-Inertia': 'true' } })
                ).json();
                assert.equal(home.props.auth.user.email, 'owner@example.test');
                const confirmation = (
                    await (await request('/passkeys/confirm/options')).json()
                ).options;
                assert.deepEqual(confirmation.allowCredentials, [
                    { type: 'public-key', id: fixture.credentialId },
                ]);
                fixture.expected.challenge = confirmation.challenge;
                const credential = fixture.response(5, 2);
                const confirmed = await request('/passkeys/confirm', {
                    method: 'POST',
                    body: { credential },
                });
                assert.equal(confirmed.status, 200);
                assert.deepEqual(await confirmed.json(), { redirect: '/' });
                assert.equal(
                    (
                        await (
                            await request('/user/confirmed-password-status')
                        ).json()
                    ).confirmed,
                    true,
                );
                assert.equal(
                    (
                        await request('/passkeys/confirm', {
                            method: 'POST',
                            body: { credential },
                        })
                    ).status,
                    422,
                );
                assert.equal(
                    (await database.query('SELECT credential FROM passkeys'))
                        .rows[0]!.credential.counter,
                    2,
                );
                const registrationResponse = await request(
                    '/user/passkeys/options',
                );
                assert.equal(registrationResponse.status, 200);
                const registration = (await registrationResponse.json())
                    .options;
                assert.equal(registration.rp.id, 'example.test');
                assert.equal(
                    registration.authenticatorSelection.residentKey,
                    'required',
                );
                assert.equal(
                    registration.authenticatorSelection.userVerification,
                    'required',
                );
                assert.equal(
                    registration.excludeCredentials[0].id,
                    fixture.credentialId,
                );
                const newKey = passkeyFixture('ES256');
                newKey.expected.challenge = registration.challenge;
                const created = await request('/user/passkeys', {
                    method: 'POST',
                    body: {
                        name: 'Example New Key',
                        credential: newKey.registration(),
                    },
                });
                assert.equal(created.status, 200);
                const result = await created.json();
                assert.equal(result.status, 'passkey-registered');
                assert.equal(result.name, 'Example New Key');
                const record = (
                    await database.query(
                        'SELECT credential FROM passkeys WHERE id = $1',
                        [result.id],
                    )
                ).rows[0]!.credential;
                assert.equal(record.userHandle, registration.user.id);
                assert.equal(
                    record.credentialPublicKey,
                    newKey.stored.credentialPublicKey,
                );
                assert.equal(
                    (
                        await database.query(
                            "SELECT id FROM audit_events WHERE action = 'auth.passkey_registered'",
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
