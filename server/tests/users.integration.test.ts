import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Migrator } from '../database/migrator.js';
import { UsersService } from '../users/users.service.js';
import { createApplication } from '../application.js';
import { hashPassword } from '../auth/passwords.js';
import { isolatedDatabase } from './helpers/database.js';
import { HttpClient } from './helpers/http-client.js';

test(
    'administration lists only public account fields and translated roles',
    { skip: !process.env.NETKEEP_TEST_DATABASE_URL },
    async () => {
        await isolatedDatabase(async (database) => {
            await new Migrator(database).run();
            await database.query(
                "INSERT INTO users (name,email,password,role,two_factor_secret,two_factor_recovery_codes,remember_token) VALUES ('Example Z','owner@example.test','fictional-private-hash','owner','fictional-private-secret','fictional-private-codes','fictional-private-token'), ('Example A','viewer@example.test','fictional-private-hash','viewer',NULL,NULL,NULL)",
            );
            const service = new UsersService(database);
            const data = await service.data('pt_BR');
            assert.deepEqual(
                data.users.map((user) => user.name),
                ['Example A', 'Example Z'],
            );
            assert.equal(
                JSON.stringify(data).includes('fictional-private'),
                false,
            );
            assert.deepEqual(
                Object.keys(data.users[0]!).sort(),
                [
                    'created_at',
                    'email',
                    'id',
                    'is_active',
                    'last_login_at',
                    'locale',
                    'name',
                    'role',
                ].sort(),
            );
            assert.equal(data.roles[1]!.value, 'administrator');
            assert.equal(data.roles[1]!.label, 'Administrador');
            assert.equal(
                (await service.data('es')).roles[0]!.label,
                'Propietario',
            );
            assert.equal(
                (await service.data('unknown')).roles[0]!.label,
                'Owner',
            );
        });
    },
);

test(
    'users page requires setup and administrative permission',
    { skip: !process.env.NETKEEP_TEST_DATABASE_URL },
    async () => {
        await isolatedDatabase(async (database) => {
            await new Migrator(database).run();
            const password = 'Fictional-Users-Password-42!';
            await database.query(
                "INSERT INTO users (name,email,password,role) VALUES ('Example Owner','owner@example.test',$1,'owner'), ('Example Viewer','viewer@example.test',$1,'viewer'), ('Example Operator','operator@example.test',$1,'operator'), ('Example Administrator','admin@example.test',$1,'administrator')",
                [await hashPassword(password)],
            );
            const app = await createApplication(database, {
                appKey: 'f'.repeat(32),
                sessionLifetime: 7200000,
                secureCookies: false,
                trustedProxies: ['loopback'],
            });
            await app.listen(0, '127.0.0.1');

            try {
                const owner = new HttpClient(await app.getUrl());
                assert.equal(
                    (await owner.request('/users')).headers.get('location'),
                    '/login',
                );
                await owner.request('/login', {
                    method: 'POST',
                    body: { email: 'owner@example.test', password },
                });
                assert.equal(
                    (await owner.request('/users')).headers.get('location'),
                    '/setup',
                );
                await database.query(
                    "INSERT INTO organizations (name,slug,setup_completed_at) VALUES ('Example Organization','example',CURRENT_TIMESTAMP)",
                );
                const page = await owner.request('/users');
                assert.equal(page.status, 200);
                assert.equal(
                    page.headers.get('cache-control'),
                    'no-store, private',
                );
                const payload = await page.json();
                assert.equal(payload.component, 'users/index');
                assert.equal(payload.props.users.length, 4);
                const invitation = {
                    name: 'Example Invited',
                    email: ' INVITED@example.test ',
                    role: 'viewer',
                    locale: 'en',
                };
                assert.equal(
                    (
                        await owner.request('/users', {
                            method: 'POST',
                            body: invitation,
                            csrf: false,
                        })
                    ).status,
                    419,
                );
                const invalid = await owner.request('/users', {
                    method: 'POST',
                    body: { ...invitation, role: 'owner' },
                    headers: { Accept: 'application/json', 'X-Inertia': '' },
                });
                assert.equal(invalid.status, 422);
                assert.equal(
                    (
                        await owner.request('/users', {
                            method: 'POST',
                            body: invitation,
                        })
                    ).status,
                    303,
                );
                const result = await (await owner.request('/users')).json();
                assert.equal(result.flash.toast.type, 'warning');
                assert.ok(
                    result.props.users.some(
                        (user: { email: string }) =>
                            user.email === 'invited@example.test',
                    ),
                );

                for (const [email, status] of [
                    ['viewer@example.test', 403],
                    ['operator@example.test', 403],
                    ['admin@example.test', 200],
                ] as const) {
                    const client = new HttpClient(await app.getUrl());
                    await client.request('/login');
                    await client.request('/login', {
                        method: 'POST',
                        body: { email, password },
                    });
                    assert.equal(
                        (await client.request('/users')).status,
                        status,
                    );
                }
            } finally {
                await app.close();
            }
        });
    },
);
