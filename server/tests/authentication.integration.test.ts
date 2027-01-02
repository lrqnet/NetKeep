import assert from 'node:assert/strict';
import { test } from 'node:test';
import { request as httpRequest } from 'node:http';
import { TOTP, Secret } from 'otpauth';
import { createApplication } from '../application.js';
import { AccountService } from '../auth/account.service.js';
import { UsersModel } from '../models/users.model.js';
import type { Database } from '../database/database.js';
import { Migrator } from '../database/migrator.js';
import { CredentialCipher } from '../security/credential-cipher.js';
import { isolatedDatabase } from './helpers/database.js';
import { HttpClient } from './helpers/http-client.js';

const enabled = Boolean(process.env.NETKEEP_TEST_DATABASE_URL);
const password = 'Fictional-Example-Password-42!';
const passwordHash =
    '$2y$04$un2iKPIIKh65lrCihb6aCOyHgPJLMzjnB6aCxX/lMCA.R.zrdMdde';
const configuration = {
    appKey: 'f'.repeat(32),
    sessionLifetime: 7200000,
    secureCookies: false,
    trustedProxies: [],
};
const credentials = { email: 'OWNER@EXAMPLE.TEST', password };

async function withApplication(
    operation: (client: HttpClient, database: Database) => Promise<void>,
): Promise<void> {
    await isolatedDatabase(async (database) => {
        await new Migrator(database).run();
        await database.query(
            "INSERT INTO users (name, email, password, role, created_at, updated_at) VALUES ('Example Owner', 'owner@example.test', $1, 'owner', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)",
            [passwordHash],
        );
        const app = await createApplication(database, configuration);
        await app.listen(0, '127.0.0.1');

        try {
            await operation(new HttpClient(await app.getUrl()), database);
        } finally {
            await app.close();
        }
    });
}

test(
    'renders existing pages, verifies the previous password hash, rotates sessions and protects mutations',
    { skip: !enabled },
    async () => {
        await withApplication(async (client, database) => {
            const page = await client.request('/login');
            assert.equal(page.status, 200);
            const body = await page.json();
            assert.equal(body.component, 'auth/login');
            assert.equal(body.props.canRegister, false);
            assert.deepEqual(body.props.inputLimits, {
                email: 255,
                password: 128,
            });
            assert.equal(body.props.auth.user, null);
            assert.match(page.headers.getSetCookie().join(';'), /HttpOnly/);
            assert.match(page.headers.getSetCookie().join(';'), /SameSite=Lax/);
            const before = client.cookies.get('netkeep_session');
            assert.equal(
                (
                    await client.request('/login', {
                        method: 'POST',
                        body: credentials,
                        csrf: false,
                    })
                ).status,
                419,
            );
            assert.equal(
                (
                    await client.request('/login', {
                        method: 'POST',
                        body: credentials,
                        headers: { 'Sec-Fetch-Site': 'cross-site' },
                    })
                ).status,
                419,
            );
            const login = await client.request('/login', {
                method: 'POST',
                body: credentials,
            });
            assert.equal(login.status, 303);
            assert.equal(login.headers.get('location'), '/dashboard');
            assert.notEqual(client.cookies.get('netkeep_session'), before);
            const home = await (await client.request('/')).json();
            assert.equal(home.props.auth.user.email, 'owner@example.test');
            assert.equal(home.props.auth.user.password, undefined);
            assert.equal(home.props.auth.user.two_factor_secret, undefined);
            assert.equal(home.props.auth.user.remember_token, undefined);
            assert.equal(
                (
                    await database.query(
                        "SELECT count(*)::int AS count FROM audit_events WHERE action='auth.login'",
                    )
                ).rows[0]?.count,
                1,
            );
            assert.equal((await client.request('/index.php')).status, 404);
            assert.equal((await client.request('/.env')).status, 404);
            const confirmed = await client.request('/user/confirm-password', {
                method: 'POST',
                body: { password },
                headers: { Accept: 'application/json', 'X-Inertia': '' },
            });
            assert.equal(confirmed.status, 201);
            assert.deepEqual(
                await (
                    await client.request('/user/confirmed-password-status')
                ).json(),
                { confirmed: true },
            );
            await database.query(
                "UPDATE web_sessions SET payload = jsonb_set(payload, '{confirmedAt}', to_jsonb($1::bigint)) WHERE payload->>'userId' IS NOT NULL",
                [Date.now() - 600000],
            );
            assert.deepEqual(
                await (
                    await client.request('/user/confirmed-password-status')
                ).json(),
                { confirmed: true },
            );
            assert.deepEqual(
                await (
                    await client.request(
                        '/user/confirmed-password-status?seconds=300',
                    )
                ).json(),
                { confirmed: false },
            );
            const stolen = new HttpClient(client.origin);

            for (const [key, value] of client.cookies) {
                stolen.cookies.set(key, value);
            }

            assert.equal(
                (await client.request('/logout', { method: 'POST' })).status,
                303,
            );
            assert.equal(
                (await stolen.request('/user/confirmed-password-status'))
                    .status,
                401,
            );
        });
    },
);

test(
    'revokes inactive accounts and sessions after password changes',
    { skip: !enabled },
    async () => {
        await withApplication(async (client, database) => {
            await client.request('/login');
            await client.request('/login', {
                method: 'POST',
                body: credentials,
            });
            await database.query('UPDATE users SET is_active = false');
            assert.equal(
                (
                    await client.request('/user/confirmed-password-status')
                ).headers.get('location'),
                '/login',
            );
            await client.request('/login');
            await client.request('/login', {
                method: 'POST',
                body: credentials,
            });
            const failed = await (await client.request('/login')).json();
            assert.equal(
                failed.props.errors.email,
                'These credentials do not match our records.',
            );
            await database.query('UPDATE users SET is_active = true');
            await client.request('/login', {
                method: 'POST',
                body: credentials,
            });
            await database.query(
                "UPDATE users SET password = 'fictional-replaced-password-hash'",
            );
            assert.equal(
                (
                    await client.request('/user/confirmed-password-status')
                ).headers.get('location'),
                '/login',
            );
        });
    },
);

test(
    'enforces persistent rate limits and never stores supplied credentials in audit metadata',
    { skip: !enabled },
    async () => {
        await withApplication(async (client, database) => {
            await client.request('/login');

            for (let attempt = 0; attempt < 5; attempt++) {
                const response = await client.request('/login', {
                    method: 'POST',
                    body: {
                        ...credentials,
                        password: 'fictional-wrong-password',
                    },
                    headers: { Accept: 'application/json', 'X-Inertia': '' },
                });
                assert.equal(response.status, 422);
            }

            const throttled = await client.request('/login', {
                method: 'POST',
                body: credentials,
                headers: { Accept: 'application/json', 'X-Inertia': '' },
            });
            assert.equal(throttled.status, 429);
            const audit = JSON.stringify(
                (await database.query('SELECT metadata FROM audit_events'))
                    .rows,
            );
            assert.ok(!audit.includes('fictional-wrong-password'));
            assert.ok(!audit.includes('owner@example.test'));
        });
    },
);

test(
    'requires a valid second factor, prevents TOTP replay and consumes recovery codes once',
    { skip: !enabled },
    async () => {
        await withApplication(async (client, database) => {
            const cipher = new CredentialCipher(configuration.appKey);
            const secret = 'JBSWY3DPEHPK3PXP';
            const recovery = JSON.stringify(['fictional-recovery-code']);
            await database.query(
                'UPDATE users SET two_factor_secret = $1, two_factor_recovery_codes = $2, two_factor_confirmed_at = CURRENT_TIMESTAMP',
                [
                    cipher.encrypt(`s:${secret.length}:"${secret}";`),
                    cipher.encrypt(`s:${recovery.length}:"${recovery}";`),
                ],
            );
            await client.request('/login');
            const first = await client.request('/login', {
                method: 'POST',
                body: credentials,
            });
            assert.equal(
                first.headers.get('location'),
                '/two-factor-challenge',
            );
            assert.equal(
                (await client.request('/user/confirmed-password-status'))
                    .status,
                401,
            );
            const totp = new TOTP({ secret: Secret.fromBase32(secret) });
            const code = totp.generate();
            const second = await client.request('/two-factor-challenge', {
                method: 'POST',
                body: { code },
            });
            assert.equal(second.headers.get('location'), '/dashboard');
            assert.equal(
                (await client.request('/user/confirmed-password-status'))
                    .status,
                200,
            );
            await client.request('/logout', { method: 'POST' });
            await client.request('/login');
            await client.request('/login', {
                method: 'POST',
                body: credentials,
            });
            const replay = await client.request('/two-factor-challenge', {
                method: 'POST',
                body: { code },
            });
            assert.equal(
                replay.headers.get('location'),
                '/two-factor-challenge',
            );
            const recoveryLogin = await client.request(
                '/two-factor-challenge',
                {
                    method: 'POST',
                    body: { recovery_code: 'fictional-recovery-code' },
                },
            );
            assert.equal(recoveryLogin.headers.get('location'), '/dashboard');
            await client.request('/logout', { method: 'POST' });
            await client.request('/login');
            await client.request('/login', {
                method: 'POST',
                body: credentials,
            });
            const reused = await client.request('/two-factor-challenge', {
                method: 'POST',
                body: { recovery_code: 'fictional-recovery-code' },
            });
            assert.equal(
                reused.headers.get('location'),
                '/two-factor-challenge',
            );
        });
    },
);

test(
    'preserves locale changes and rejects untrusted Host headers',
    { skip: !enabled },
    async () => {
        await withApplication(async (client) => {
            await client.request('/login');
            const rejectedHost = await new Promise<number | undefined>(
                (resolve, reject) => {
                    const request = httpRequest(
                        `${client.origin}/login`,
                        { headers: { Host: 'attacker.example.test' } },
                        (response) => {
                            response.resume();
                            resolve(response.statusCode);
                        },
                    );
                    request.on('error', reject);
                    request.end();
                },
            );
            assert.equal(rejectedHost, 400);
            const changed = await client.request('/locale', {
                method: 'PUT',
                body: { locale: 'pt_BR' },
                headers: { Referer: `${client.origin}/login` },
            });
            assert.equal(changed.headers.get('location'), '/login');
            const page = await (await client.request('/login')).json();
            assert.equal(page.props.locale, 'pt_BR');
            assert.equal(page.props.availableLocales.length, 3);
        });
    },
);

test(
    'isolates opt-in HTTP recovery sessions and disables remember-me there',
    { skip: !enabled },
    async () => {
        await withApplication(async (client, database) => {
            await database.query(
                "INSERT INTO organizations (name, slug, canonical_url, settings) VALUES ('Example', 'example', 'https://netkeep.example.test', '{}')",
            );
            assert.equal(
                (await client.request('/login')).headers.get('location'),
                '/',
            );
            await database.query('UPDATE organizations SET settings = $1', [
                JSON.stringify({
                    dangerous_features: { http_ip_login: { enabled: true } },
                }),
            ]);
            const page = await client.request('/login');
            assert.equal(page.status, 200);
            assert.equal((await page.json()).props.unsafeHttpIpLogin, true);
            assert.ok(client.cookies.has('netkeep_recovery_session'));
            assert.ok(!client.cookies.has('netkeep_session'));
            const login = await client.request('/login', {
                method: 'POST',
                body: { ...credentials, remember: true },
            });
            assert.equal(login.headers.get('location'), '/dashboard');
            const cookie = login.headers
                .getSetCookie()
                .find((entry) => entry.startsWith('netkeep_recovery_session='));
            assert.ok(cookie);
            assert.ok(!cookie.includes('Expires='));
            const lifetime = await database.query<{ remaining: number }>(
                "SELECT EXTRACT(EPOCH FROM (expires_at - CURRENT_TIMESTAMP))::int AS remaining FROM web_sessions WHERE payload->>'userId' IS NOT NULL",
            );
            assert.ok(lifetime.rows[0]!.remaining <= 300);
            assert.ok(lifetime.rows[0]!.remaining > 240);
            await database.query(
                "UPDATE web_sessions SET expires_at = CURRENT_TIMESTAMP - INTERVAL '1 second'",
            );
            assert.equal(
                (await client.request('/user/confirmed-password-status'))
                    .status,
                401,
            );
        });
    },
);

test(
    'rejects a pending second factor when the password changes',
    { skip: !enabled },
    async () => {
        await withApplication(async (client, database) => {
            const cipher = new CredentialCipher(configuration.appKey);
            const secret = 'JBSWY3DPEHPK3PXP';
            await database.query(
                'UPDATE users SET two_factor_secret = $1, two_factor_confirmed_at = CURRENT_TIMESTAMP',
                [cipher.encrypt(`s:${secret.length}:"${secret}";`)],
            );
            await client.request('/login');
            await client.request('/login', {
                method: 'POST',
                body: credentials,
            });
            await database.query(
                "UPDATE users SET password = 'fictional-replaced-hash'",
            );
            const challenged = await client.request('/two-factor-challenge', {
                method: 'POST',
                body: {
                    code: new TOTP({
                        secret: Secret.fromBase32(secret),
                    }).generate(),
                },
            });
            assert.equal(
                challenged.headers.get('location'),
                '/two-factor-challenge',
            );
            assert.equal(
                (await client.request('/user/confirmed-password-status'))
                    .status,
                401,
            );
        });
    },
);

test(
    'protects account settings, updates only the name and flashes success once',
    { skip: !enabled },
    async () => {
        await withApplication(async (client, database) => {
            const guest = await client.request('/settings/profile');
            assert.equal(guest.headers.get('location'), '/login');
            await client.request('/login');
            await client.request('/login', {
                method: 'POST',
                body: credentials,
            });
            const incomplete = await client.request('/settings/profile');
            assert.equal(incomplete.headers.get('location'), '/setup');
            await database.query(
                "INSERT INTO organizations (name, slug, setup_completed_at) VALUES ('Example Organization', 'example-organization', CURRENT_TIMESTAMP)",
            );
            assert.equal(
                (await client.request('/settings')).headers.get('location'),
                '/settings/profile',
            );
            const page = await client.request('/settings/profile');
            assert.equal((await page.json()).component, 'settings/profile');
            assert.equal(
                (await (await client.request('/settings/appearance')).json())
                    .component,
                'settings/appearance',
            );
            assert.equal(
                (
                    await client.request('/settings/profile', {
                        method: 'PATCH',
                        body: { name: 'Example Renamed' },
                        csrf: false,
                    })
                ).status,
                419,
            );
            const invalid = await client.request('/settings/profile', {
                method: 'PATCH',
                body: { name: '' },
                headers: { Accept: 'application/json', 'X-Inertia': '' },
            });
            assert.equal(invalid.status, 422);
            assert.equal(
                (await invalid.json()).errors.name[0],
                'The name field is required.',
            );
            const changed = await client.request('/settings/profile', {
                method: 'PATCH',
                body: {
                    name: '  Example Renamed  ',
                    email: 'attacker@example.test',
                    role: 'viewer',
                    is_active: false,
                    password: 'ignored-fictional-password',
                },
            });
            assert.equal(changed.status, 303);
            const updated = await (
                await client.request('/settings/profile')
            ).json();
            assert.equal(updated.props.auth.user.name, 'Example Renamed');
            assert.equal(updated.props.auth.user.email, 'owner@example.test');
            assert.equal(updated.props.auth.user.role, 'owner');
            assert.equal(updated.props.auth.user.is_active, true);
            assert.deepEqual(updated.flash, {
                toast: { type: 'success', message: 'Profile updated.' },
            });
            assert.equal(
                (await (await client.request('/settings/profile')).json())
                    .flash,
                undefined,
            );
            assert.equal(
                (await database.query('SELECT password FROM users')).rows[0]
                    ?.password,
                passwordHash,
            );
        });
    },
);

test(
    'changes the password while preserving this session and revoking other sessions',
    { skip: !enabled },
    async () => {
        await withApplication(async (client, database) => {
            await database.query(
                "INSERT INTO organizations (name, slug, setup_completed_at) VALUES ('Example Organization', 'example-organization', CURRENT_TIMESTAMP)",
            );
            const other = new HttpClient(client.origin);

            for (const browser of [client, other]) {
                await browser.request('/login');
                await browser.request('/login', {
                    method: 'POST',
                    body: credentials,
                });
            }

            const newPassword = 'Fictional-New-Password-43!';
            const body = {
                current_password: password,
                password: newPassword,
                password_confirmation: newPassword,
            };
            const before = client.cookies.get('netkeep_session');
            const headers = { Accept: 'application/json', 'X-Inertia': '' };
            const wrong = await client.request('/settings/password', {
                method: 'PUT',
                body: { ...body, current_password: 'incorrect' },
                headers,
            });
            assert.equal(wrong.status, 422);
            assert.ok((await wrong.json()).errors.current_password);
            assert.equal(
                (
                    await client.request('/settings/password', {
                        method: 'PUT',
                        body,
                        csrf: false,
                    })
                ).status,
                419,
            );
            const success = await client.request('/settings/password', {
                method: 'PUT',
                body,
            });
            assert.equal(success.status, 303);
            assert.equal(success.headers.get('location'), '/settings/security');
            assert.equal(client.cookies.get('netkeep_session'), before);
            const currentPage = await client.request('/settings/profile');
            assert.equal(currentPage.status, 200);
            assert.deepEqual((await currentPage.json()).flash, {
                toast: { type: 'success', message: 'Password updated.' },
            });
            assert.equal(
                (await other.request('/settings/profile')).headers.get(
                    'location',
                ),
                '/login',
            );
            const events = (
                await database.query(
                    "SELECT metadata FROM audit_events WHERE action = 'auth.password_updated'",
                )
            ).rows;
            assert.equal(events.length, 1);
            assert.deepEqual(events[0]?.metadata, {});
            const fresh = new HttpClient(client.origin);
            await fresh.request('/login');
            assert.equal(
                (
                    await fresh.request('/login', {
                        method: 'POST',
                        body: credentials,
                        headers,
                    })
                ).status,
                422,
            );
            assert.equal(
                (
                    await fresh.request('/login', {
                        method: 'POST',
                        body: { ...credentials, password: newPassword },
                    })
                ).headers.get('location'),
                '/dashboard',
            );
        });
    },
);

test(
    'rejects stale concurrent password changes',
    { skip: !enabled },
    async () => {
        await withApplication(async (_client, database) => {
            const user = await new UsersModel(database).findByEmail(
                'owner@example.test',
            );
            assert.ok(user);
            const service = new AccountService(database);
            const results = await Promise.all(
                [1, 2].map((suffix) =>
                    service.changePassword(
                        user,
                        password,
                        `Fictional-Changed-Password-${suffix}!`,
                        'fictional-session-id',
                        { ip: '127.0.0.1', userAgent: 'Example Test' },
                    ),
                ),
            );
            assert.equal(results.filter(Boolean).length, 1);
            assert.equal(
                (
                    await database.query(
                        "SELECT * FROM audit_events WHERE action = 'auth.password_updated'",
                    )
                ).rowCount,
                1,
            );
        });
    },
);

test(
    'requires recent password confirmation for second-factor management and keeps the current session usable',
    { skip: !enabled },
    async () => {
        await withApplication(async (client, database) => {
            const headers = { Accept: 'application/json', 'X-Inertia': '' };
            assert.equal(
                (
                    await client.request('/user/two-factor-secret-key', {
                        headers,
                    })
                ).status,
                401,
            );
            await client.request('/login');
            await client.request('/login', {
                method: 'POST',
                body: credentials,
            });
            assert.equal(
                (
                    await client.request('/user/two-factor-secret-key', {
                        headers,
                    })
                ).status,
                423,
            );
            await client.request('/user/confirm-password', {
                method: 'POST',
                body: { password },
                headers,
            });
            assert.equal(
                (
                    await client.request('/user/two-factor-authentication', {
                        method: 'POST',
                        headers,
                        csrf: false,
                    })
                ).status,
                419,
            );
            assert.equal(
                (
                    await client.request('/user/two-factor-authentication', {
                        method: 'POST',
                        headers,
                    })
                ).status,
                201,
            );
            const secretResponse = await client.request(
                '/user/two-factor-secret-key',
                { headers },
            );
            assert.equal(secretResponse.status, 200);
            assert.equal(
                secretResponse.headers.get('cache-control'),
                'no-store, private',
            );
            const secret = (await secretResponse.json()).secretKey;
            const qrResponse = await client.request(
                '/user/two-factor-qr-code',
                { headers },
            );
            assert.equal(qrResponse.status, 200);
            assert.equal(
                qrResponse.headers.get('cache-control'),
                'no-store, private',
            );
            const qr = await qrResponse.json();
            assert.equal(
                qr.url,
                `otpauth://totp/NetKeep:owner%40example.test?secret=${secret}&issuer=NetKeep&algorithm=SHA1&digits=6&period=30`,
            );
            assert.match(qr.svg, /<svg/);
            assert.match(qr.svg, /width="192"/);
            assert.equal(qr.svg.includes(secret), false);

            const totp = new TOTP({
                secret: Secret.fromBase32(secret),
                algorithm: 'SHA1',
                digits: 6,
                period: 30,
            });
            assert.equal(
                (
                    await client.request(
                        '/user/confirmed-two-factor-authentication',
                        { method: 'POST', body: { code: 'bad' }, headers },
                    )
                ).status,
                422,
            );
            assert.equal(
                (
                    await client.request(
                        '/user/confirmed-two-factor-authentication',
                        {
                            method: 'POST',
                            body: { code: totp.generate() },
                            headers,
                        },
                    )
                ).status,
                200,
            );
            const codes = await (
                await client.request('/user/two-factor-recovery-codes', {
                    headers,
                })
            ).json();
            assert.equal(codes.length, 8);
            assert.equal(
                (
                    await client.request('/user/two-factor-recovery-codes', {
                        method: 'POST',
                        headers,
                    })
                ).status,
                200,
            );
            const replaced = await (
                await client.request('/user/two-factor-recovery-codes', {
                    headers,
                })
            ).json();
            assert.equal(
                replaced.some((code: string) => codes.includes(code)),
                false,
            );
            assert.equal(
                (
                    await client.request('/user/two-factor-authentication', {
                        method: 'DELETE',
                        headers,
                    })
                ).status,
                200,
            );
            assert.equal(
                (
                    await client.request('/user/two-factor-secret-key', {
                        headers,
                    })
                ).status,
                404,
            );
            await database.query(
                "UPDATE web_sessions SET payload = jsonb_set(payload, '{confirmedAt}', '0')",
            );
            assert.equal(
                (
                    await client.request('/user/two-factor-recovery-codes', {
                        headers,
                    })
                ).status,
                423,
            );
        });
    },
);

test(
    'renders security settings after confirmation and clears abandoned two-factor setup',
    { skip: !enabled },
    async () => {
        await withApplication(async (client, database) => {
            await database.query(
                "INSERT INTO organizations (name, slug, setup_completed_at) VALUES ('Example Organization', 'example-organization', CURRENT_TIMESTAMP)",
            );
            const user = await new UsersModel(database).findByEmail(
                'owner@example.test',
            );
            assert.ok(user);
            await database.query(
                "INSERT INTO passkeys (user_id, name, credential_id, credential, created_at) VALUES ($1, 'Example Key', 'fictional-credential-id', $2, $3)",
                [
                    user.id,
                    JSON.stringify({
                        aaguid: 'bada5566-a7aa-401f-bd96-45619a55120d',
                        publicKey: 'fictional-public-key-marker',
                    }),
                    new Date(Date.now() - 172860000).toISOString(),
                ],
            );
            await client.request('/login');
            await client.request('/login', {
                method: 'POST',
                body: credentials,
            });
            assert.equal(
                (await client.request('/settings/security')).headers.get(
                    'location',
                ),
                '/user/confirm-password',
            );
            await client.request('/user/confirm-password', {
                method: 'POST',
                body: { password },
            });
            const page = await client.request('/settings/security');
            assert.equal(page.status, 200);
            const payload = await page.json();
            assert.equal(payload.component, 'settings/security');
            assert.equal(payload.props.canManagePasskeys, true);
            assert.equal(payload.props.canManageTwoFactor, true);
            assert.equal(payload.props.twoFactorEnabled, false);
            assert.equal(payload.props.requiresConfirmation, true);
            assert.equal(payload.props.passkeys[0].authenticator, '1Password');
            assert.equal(
                payload.props.passkeys[0].created_at_diff,
                '2 days ago',
            );
            assert.equal(
                JSON.stringify(payload).includes('fictional-public-key-marker'),
                false,
            );
            assert.equal(
                JSON.stringify(payload).includes('fictional-credential-id'),
                false,
            );
            const headers = { Accept: 'application/json', 'X-Inertia': '' };
            await client.request('/user/two-factor-authentication', {
                method: 'POST',
                headers,
            });
            assert.equal(
                (await client.request('/settings/security')).status,
                200,
            );
            assert.ok(
                (await new UsersModel(database).findById(user.id))
                    ?.two_factor_secret,
            );
            await database.query(
                "UPDATE web_sessions SET payload = jsonb_set(payload, '{twoFactorConfirmingAt}', '0')",
            );
            assert.equal(
                (await client.request('/settings/security')).status,
                200,
            );
            assert.equal(
                (await new UsersModel(database).findById(user.id))
                    ?.two_factor_secret,
                null,
            );
            assert.equal(
                (await client.request('/settings/profile')).status,
                200,
            );
        });
    },
);
