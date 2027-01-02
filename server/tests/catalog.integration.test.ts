import { randomUUID } from 'node:crypto';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { catalogInput } from '../catalog/catalog-input.js';
import { UsersModel } from '../models/users.model.js';
import { createApplication } from '../application.js';
import { Migrator } from '../database/migrator.js';
import { hashPassword } from '../auth/passwords.js';
import { CatalogService } from '../catalog/catalog.service.js';
import { isolatedDatabase } from './helpers/database.js';
import { HttpClient } from './helpers/http-client.js';

test(
    'catalog lists ordered records and optional manufacturer relations',
    { skip: !process.env.NETKEEP_TEST_DATABASE_URL },
    async () => {
        await isolatedDatabase(async (database) => {
            await new Migrator(database).run();
            await database.query(
                "INSERT INTO sites (name, location) VALUES ('Example Z', 'Example Location'), ('Example A', NULL)",
            );
            await database.query(
                "INSERT INTO device_groups (name, remove_secrets) VALUES ('Example Group', true)",
            );
            await database.query(
                "INSERT INTO tags (name, color) VALUES ('Example Tag', '#112233')",
            );
            const manufacturer = (
                await database.query<{ id: string }>(
                    "INSERT INTO manufacturers (name, website) VALUES ('Example Manufacturer', 'https://example.test') RETURNING id",
                )
            ).rows[0]!;
            await database.query(
                "INSERT INTO hardware_models (name, manufacturer_id, oxidized_model) VALUES ('Example A', $1, 'example'), ('Example B', NULL, NULL)",
                [manufacturer.id],
            );
            const data = await new CatalogService(database).data();
            assert.deepEqual(
                data.sites.map((site) => site.name),
                ['Example A', 'Example Z'],
            );
            assert.equal(data.groups[0]!.remove_secrets, true);
            assert.equal(data.tags[0]!.color, '#112233');
            assert.equal(
                data.manufacturers[0]!.website,
                'https://example.test',
            );
            assert.equal(
                data.hardwareModels[0]!.manufacturer.name,
                'Example Manufacturer',
            );
            assert.equal(data.hardwareModels[1]!.manufacturer, null);
        });
    },
);

test(
    'catalog requires setup and restricts the existing page to administrators and owner',
    { skip: !process.env.NETKEEP_TEST_DATABASE_URL },
    async () => {
        await isolatedDatabase(async (database) => {
            await new Migrator(database).run();
            const password = 'Fictional-Catalog-Password-42!';
            await database.query(
                "INSERT INTO users (name, email, password, role) VALUES ('Example Owner', 'owner@example.test', $1, 'owner'), ('Example Viewer', 'viewer@example.test', $1, 'viewer'), ('Example Operator', 'operator@example.test', $1, 'operator'), ('Example Administrator', 'admin@example.test', $1, 'administrator')",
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
                const client = new HttpClient(await app.getUrl());
                assert.equal(
                    (await client.request('/catalog')).headers.get('location'),
                    '/login',
                );
                await client.request('/login', {
                    method: 'POST',
                    body: { email: 'owner@example.test', password },
                });
                assert.equal(
                    (await client.request('/catalog')).headers.get('location'),
                    '/setup',
                );
                await database.query(
                    "INSERT INTO organizations (name, slug, setup_completed_at) VALUES ('Example Organization', 'example', CURRENT_TIMESTAMP)",
                );
                const page = await client.request('/catalog');
                assert.equal(page.status, 200);
                const payload = await page.json();
                assert.equal(payload.component, 'catalog/index');
                assert.deepEqual(payload.props.hardwareModels, []);
                assert.equal(
                    (
                        await client.request('/catalog', {
                            method: 'POST',
                            csrf: false,
                            body: { kind: 'site', name: 'Example New Site' },
                        })
                    ).status,
                    419,
                );
                assert.equal(
                    (
                        await client.request('/catalog', {
                            method: 'POST',
                            body: { kind: 'site', name: 'Example New Site' },
                        })
                    ).status,
                    303,
                );
                const invalid = await client.request('/catalog', {
                    method: 'POST',
                    body: {
                        kind: 'tag',
                        name: 'Example Invalid',
                        color: 'red',
                    },
                    headers: { Accept: 'application/json', 'X-Inertia': '' },
                });
                assert.equal(invalid.status, 422);
                assert.ok((await invalid.json()).errors.color);

                const tag = (
                    await database.query<{ id: string }>(
                        "INSERT INTO tags (name) VALUES ('Example HTTP Tag') RETURNING id",
                    )
                ).rows[0]!;
                const path = `/catalog/tag/${tag.id}`;
                assert.equal(
                    (
                        await client.request(path, {
                            method: 'DELETE',
                            csrf: false,
                        })
                    ).status,
                    419,
                );
                assert.equal(
                    (
                        await client.request('/catalog/invalid/1', {
                            method: 'DELETE',
                        })
                    ).status,
                    404,
                );
                const removed = await client.request(path, {
                    method: 'DELETE',
                });
                assert.equal(removed.status, 303);
                assert.equal(removed.headers.get('location'), '/catalog');
                assert.equal(
                    (await (await client.request('/catalog')).json()).flash
                        .toast.type,
                    'success',
                );
                assert.equal(
                    (await client.request(path, { method: 'DELETE' })).status,
                    404,
                );

                for (const [email, expected] of [
                    ['viewer@example.test', 403],
                    ['operator@example.test', 403],
                    ['admin@example.test', 200],
                ] as const) {
                    const other = new HttpClient(await app.getUrl());
                    await other.request('/login');
                    await other.request('/login', {
                        method: 'POST',
                        body: { email, password },
                    });
                    assert.equal(
                        (await other.request('/catalog')).status,
                        expected,
                    );
                }
            } finally {
                await app.close();
            }
        });
    },
);

test(
    'catalog deletion preserves devices and history and rolls back when audit fails',
    { skip: !process.env.NETKEEP_TEST_DATABASE_URL },
    async () => {
        await isolatedDatabase(async (database) => {
            await new Migrator(database).run();
            await database.query(
                "INSERT INTO users (name, email, password, role) VALUES ('Example Owner', 'owner@example.test', 'fictional-hash', 'owner')",
            );
            const user = await new UsersModel(database).findByEmail(
                'owner@example.test',
            );
            assert.ok(user);
            const site = (
                await database.query<{ id: string }>(
                    "INSERT INTO sites (name) VALUES ('Example Site') RETURNING id",
                )
            ).rows[0]!;
            const device = (
                await database.query<{ id: string }>(
                    "INSERT INTO devices (uuid, name, ip_address, oxidized_model, site_id) VALUES ($1, 'Example Device', '192.0.2.10', 'example', $2) RETURNING id",
                    [randomUUID(), site.id],
                )
            ).rows[0]!;
            await database.query(
                "INSERT INTO backup_runs (device_id, status, started_at) VALUES ($1, 'success', CURRENT_TIMESTAMP)",
                [device.id],
            );
            const service = new CatalogService(database);
            const context = { ip: '127.0.0.1', userAgent: 'Example Test' };
            await database.query(
                "ALTER TABLE audit_events ADD CONSTRAINT fictional_failure CHECK (action <> 'catalog.deleted')",
            );
            await assert.rejects(
                service.remove(user, 'site', site.id, context),
                { message: 'database_operation_failed' },
            );
            assert.equal(
                (await database.query('SELECT id FROM sites')).rowCount,
                1,
            );
            assert.equal(
                (await database.query('SELECT site_id FROM devices')).rows[0]!
                    .site_id,
                site.id,
            );
            await database.query(
                'ALTER TABLE audit_events DROP CONSTRAINT fictional_failure',
            );
            assert.equal(
                await service.remove(user, 'site', site.id, context),
                'deleted',
            );
            assert.equal(
                (await database.query('SELECT site_id FROM devices')).rows[0]!
                    .site_id,
                null,
            );
            assert.equal(
                (await database.query('SELECT id FROM backup_runs')).rowCount,
                1,
            );
            assert.equal(
                await service.remove(user, 'site', site.id, context),
                'missing',
            );
            assert.deepEqual(
                (
                    await database.query(
                        "SELECT metadata FROM audit_events WHERE action='catalog.deleted'",
                    )
                ).rows[0]!.metadata,
                { kind: 'site', name: 'Example Site' },
            );
            const tag = (
                await database.query<{ id: string }>(
                    "INSERT INTO tags (name) VALUES ('Example Tag') RETURNING id",
                )
            ).rows[0]!;
            await database.query("UPDATE users SET role='viewer'");
            assert.equal(
                await service.remove(user, 'tag', tag.id, context),
                'forbidden',
            );
            assert.equal(
                (await database.query('SELECT id FROM tags')).rowCount,
                1,
            );
        });
    },
);

test(
    'creates all catalog types with duplicate protection and atomic audit',
    { skip: !process.env.NETKEEP_TEST_DATABASE_URL },
    async () => {
        await isolatedDatabase(async (database) => {
            await new Migrator(database).run();
            await database.query(
                "INSERT INTO users (name,email,password,role) VALUES ('Example Owner','owner@example.test','fictional-hash','owner')",
            );
            const user = await new UsersModel(database).findByEmail(
                'owner@example.test',
            );
            assert.ok(user);
            const service = new CatalogService(database);
            const context = { ip: '127.0.0.1', userAgent: 'Example Test' };

            for (const kind of [
                'site',
                'group',
                'tag',
                'manufacturer',
                'hardware_model',
            ] as const) {
                const parsed = catalogInput(kind, {
                    name: 'Example ' + kind,
                    color: '#123456',
                    remove_secrets: '1',
                });
                assert.ok('value' in parsed);
                const outcomes: string[] = await Promise.all(
                    [0, 1].map(() =>
                        service.create(user, kind, parsed.value, context),
                    ),
                );
                assert.deepEqual(outcomes.sort(), ['created', 'duplicate']);
            }

            assert.equal(
                (
                    await database.query(
                        "SELECT id FROM audit_events WHERE action='catalog.created'",
                    )
                ).rowCount,
                5,
            );
            assert.equal(
                await service.create(
                    user,
                    'hardware_model',
                    {
                        name: 'Example Missing Manufacturer',
                        manufacturer_id: '99999',
                        oxidized_model: null,
                    },
                    context,
                ),
                'manufacturer',
            );
            await database.query(
                "ALTER TABLE audit_events ADD CONSTRAINT fictional_create_failure CHECK (action <> 'catalog.created') NOT VALID",
            );
            await assert.rejects(
                service.create(
                    user,
                    'site',
                    {
                        name: 'Example Rollback',
                        location: null,
                        description: null,
                    },
                    context,
                ),
                { message: 'database_operation_failed' },
            );
            assert.equal(
                (
                    await database.query(
                        "SELECT id FROM sites WHERE name='Example Rollback'",
                    )
                ).rowCount,
                0,
            );
        });
    },
);

test('catalog validation rejects unsafe and malformed fields and ignores unrelated input', () => {
    for (const [kind, body] of [
        ['site', { name: [] }],
        ['group', { name: 'Example', remove_secrets: 'yes' }],
        ['tag', { name: 'Example', color: '#12' }],
        ['manufacturer', { name: 'Example', website: 'javascript:alert(1)' }],
        [
            'hardware_model',
            { name: 'Example', manufacturer_id: '9223372036854775808' },
        ],
        ['hardware_model', { name: 'Example', oxidized_model: '../example' }],
    ] as const) {
        assert.ok('error' in catalogInput(kind, body));
    }

    const parsed = catalogInput('site', {
        name: ' Example ',
        location: '',
        description: null,
        role: 'owner',
    });
    assert.deepEqual(parsed, {
        value: { name: 'Example', location: null, description: null },
    });
});

test('manufacturer website validation preserves the 1000-character contract', () => {
    const prefix = 'https://example.test/';
    const website = prefix + 'a'.repeat(1000 - prefix.length);
    assert.ok(
        'value' in
            catalogInput('manufacturer', {
                name: 'Example Manufacturer',
                website,
            }),
    );
    assert.deepEqual(
        catalogInput('manufacturer', {
            name: 'Example Manufacturer',
            website: website + 'a',
        }),
        { error: { field: 'website', rule: 'max', bound: 1000 } },
    );
});
