import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { createApplication } from '../application.js';
import { Migrator } from '../database/migrator.js';
import { RegistrationService } from '../auth/registration.service.js';
import { verifyPassword } from '../auth/passwords.js';
import { isolatedDatabase } from './helpers/database.js';
import { HttpClient } from './helpers/http-client.js';

const enabled = Boolean(process.env.NETKEEP_TEST_DATABASE_URL);
const token = 'fictional-registration-test-token';
const password = 'Fictional-Registration-Password-42!';

async function withClaim(
    operation: (path: string) => Promise<void>,
): Promise<void> {
    const directory = await mkdtemp(join(tmpdir(), 'netkeep-registration-'));
    const path = join(directory, 'claim');

    try {
        await writeFile(path, `initial:${token}\n`);
        await operation(path);
    } finally {
        await rm(directory, { recursive: true, force: true });
    }
}

test(
    'registers the initial owner through the existing page and closes setup',
    { skip: !enabled },
    async () => {
        await withClaim(async (path) =>
            isolatedDatabase(async (database) => {
                await new Migrator(database).run();
                const app = await createApplication(database, {
                    appKey: 'f'.repeat(32),
                    sessionLifetime: 7200000,
                    secureCookies: false,
                    trustedProxies: [],
                    installationClaimPath: path,
                });
                await app.listen(0, '127.0.0.1');

                try {
                    const client = new HttpClient(await app.getUrl());
                    const page = await client.request('/register');
                    assert.equal(page.status, 200);
                    const payload = await page.json();
                    assert.equal(payload.component, 'auth/register');
                    assert.equal(payload.props.installationTokenRequired, true);
                    assert.deepEqual(payload.props.inputLimits, {
                        name: 255,
                        email: 255,
                        password: 128,
                    });
                    const before = client.cookies.get('netkeep_session');
                    const body = {
                        name: 'Example Owner',
                        email: 'OWNER@EXAMPLE.TEST',
                        password,
                        password_confirmation: password,
                        installation_token: token,
                    };
                    assert.equal(
                        (
                            await client.request('/register', {
                                method: 'POST',
                                body,
                                csrf: false,
                            })
                        ).status,
                        419,
                    );
                    const headers = {
                        Accept: 'application/json',
                        'X-Inertia': '',
                    };
                    const invalid = await client.request('/register', {
                        method: 'POST',
                        body: { ...body, installation_token: 'incorrect' },
                        headers,
                    });
                    assert.equal(invalid.status, 422);
                    assert.ok((await invalid.json()).errors.installation_token);
                    assert.equal(
                        (await database.query('SELECT * FROM users')).rowCount,
                        0,
                    );
                    const weak = await client.request('/register', {
                        method: 'POST',
                        body: {
                            ...body,
                            password: 'weak',
                            password_confirmation: 'weak',
                        },
                        headers,
                    });
                    assert.equal(weak.status, 422);
                    const registered = await client.request('/register', {
                        method: 'POST',
                        body,
                    });
                    assert.equal(registered.status, 303);
                    assert.equal(
                        registered.headers.get('location'),
                        '/dashboard',
                    );
                    assert.notEqual(
                        client.cookies.get('netkeep_session'),
                        before,
                    );
                    const user = (await database.query('SELECT * FROM users'))
                        .rows[0]!;
                    assert.equal(user.email, 'owner@example.test');
                    assert.equal(user.role, 'owner');
                    assert.equal(user.is_active, true);
                    assert.ok(user.email_verified_at);
                    assert.equal(
                        await verifyPassword(password, user.password),
                        true,
                    );
                    assert.equal(await readFile(path, 'utf8'), 'invalidated\n');
                    assert.equal(
                        (await client.request('/register')).status,
                        404,
                    );
                    assert.equal(
                        (
                            await database.query(
                                "SELECT * FROM audit_events WHERE action = 'auth.login'",
                            )
                        ).rowCount,
                        1,
                    );
                } finally {
                    await app.close();
                }
            }),
        );
    },
);

test(
    'concurrent claims create exactly one owner',
    { skip: !enabled },
    async () => {
        await withClaim(async (path) =>
            isolatedDatabase(async (database) => {
                await new Migrator(database).run();
                const service = new RegistrationService(database, path);
                const results = await Promise.all(
                    [0, 1].map((index) =>
                        service.register({
                            name: 'Example Owner',
                            email: `owner${index}@example.test`,
                            password,
                            token,
                            locale: 'pt_BR',
                        }),
                    ),
                );
                assert.equal(
                    results.filter((result) => 'user' in result).length,
                    1,
                );
                assert.equal(
                    results.filter((result) => 'error' in result).length,
                    1,
                );
                assert.equal(
                    (await database.query('SELECT * FROM users')).rowCount,
                    1,
                );
                assert.equal(await readFile(path, 'utf8'), 'invalidated\n');
            }),
        );
    },
);
