import assert from 'node:assert/strict';
import { test } from 'node:test';
import { randomUUID } from 'node:crypto';
import { hashPassword } from '../auth/passwords.js';
import { createApplication } from '../application.js';
import { Migrator } from '../database/migrator.js';
import { DashboardService } from '../dashboard/dashboard.service.js';
import { OxidizedClient } from '../integrations/oxidized-client.js';
import { HttpClient } from './helpers/http-client.js';
import { isolatedDatabase } from './helpers/database.js';

test(
    'dashboard counts overdue enabled devices and excludes deleted devices and sensitive fields',
    { skip: !process.env.NETKEEP_TEST_DATABASE_URL },
    async () => {
        await isolatedDatabase(async (database) => {
            await new Migrator(database).run();

            for (const [status, enabled, deleted, backup] of [
                ['healthy', true, false, true],
                ['failing', true, false, false],
                ['healthy', false, false, false],
                ['failing', true, true, false],
            ] as const) {
                await database.query(
                    "INSERT INTO devices (uuid, name, ip_address, oxidized_model, status, enabled, deleted_at, last_backup_at, password_override, updated_at) VALUES ($1, 'Example Device', '192.0.2.10', 'example', $2, $3, CASE WHEN $4 THEN CURRENT_TIMESTAMP ELSE NULL END, CASE WHEN $5 THEN CURRENT_TIMESTAMP ELSE NULL END, 'fictional-private-value', CURRENT_TIMESTAMP)",
                    [randomUUID(), status, enabled, deleted, backup],
                );
            }

            await database.query(
                "INSERT INTO backup_runs (device_id, status, started_at, finished_at, changed, error, metadata) SELECT id, 'success', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP, true, 'fictional-private-error', '{\"private\":true}' FROM devices",
            );
            const engine = new OxidizedClient(
                'http://engine.example.test',
                1,
                async () =>
                    new Response(
                        JSON.stringify([
                            { name: '__netkeep_bootstrap__' },
                            { name: 'Example Device' },
                        ]),
                        { status: 200 },
                    ),
            );
            const data = await new DashboardService(database, engine).data();
            assert.deepEqual(data.stats, {
                total: 2,
                healthy: 2,
                failing: 1,
                overdue: 1,
            });
            assert.equal(data.recentDevices.length, 3);
            assert.equal(data.recentChanges.length, 3);
            assert.deepEqual(data.engine, { ok: true, status: 200, nodes: 1 });
            assert.equal(
                JSON.stringify(data).includes('fictional-private'),
                false,
            );
            assert.equal(
                JSON.stringify(data).includes('password_override'),
                false,
            );
            assert.equal(JSON.stringify(data).includes('metadata'), false);
        });
    },
);

test('engine health is read-only, rejects redirects and sanitizes failures', async () => {
    const client = new OxidizedClient(
        'http://engine.example.test',
        1,
        async (url, options) => {
            assert.equal(String(url), 'http://engine.example.test/nodes.json');
            assert.equal(options?.redirect, 'error');
            assert.equal(options?.method, undefined);

            throw new Error('fictional-private-connection-detail');
        },
    );
    assert.deepEqual(await client.health(), { ok: false, status: 0, nodes: 0 });
    const failed = new OxidizedClient(
        'http://engine.example.test',
        1,
        async () => new Response('unavailable', { status: 503 }),
    );
    assert.deepEqual(await failed.health(), {
        ok: false,
        status: 503,
        nodes: 0,
    });
});

test(
    'dashboard requires login and completed setup and renders the existing page',
    { skip: !process.env.NETKEEP_TEST_DATABASE_URL },
    async (t) => {
        await isolatedDatabase(async (database) => {
            await new Migrator(database).run();
            const password = 'Fictional-Dashboard-Password-42!';
            await database.query(
                "INSERT INTO users (name, email, password, role) VALUES ('Example Viewer', 'viewer@example.test', $1, 'viewer')",
                [await hashPassword(password)],
            );
            const app = await createApplication(database, {
                appKey: 'f'.repeat(32),
                sessionLifetime: 7200000,
                secureCookies: false,
                trustedProxies: ['loopback'],
            });
            const data = {
                stats: { total: 0, healthy: 0, failing: 0, overdue: 0 },
                recentDevices: [],
                recentChanges: [],
                engine: { ok: false, status: 0, nodes: 0 },
            };
            const mock = t.mock.method(
                app.get(DashboardService),
                'data',
                async () => data,
            );
            await app.listen(0, '127.0.0.1');

            try {
                const client = new HttpClient(await app.getUrl());
                assert.equal(
                    (await client.request('/dashboard')).headers.get(
                        'location',
                    ),
                    '/login',
                );
                await client.request('/login', {
                    method: 'POST',
                    body: { email: 'viewer@example.test', password },
                });
                assert.equal(
                    (await client.request('/dashboard')).headers.get(
                        'location',
                    ),
                    '/setup',
                );
                assert.equal(mock.mock.callCount(), 0);
                await database.query(
                    "INSERT INTO organizations (name, slug, setup_completed_at) VALUES ('Example Organization', 'example', CURRENT_TIMESTAMP)",
                );
                const page = await client.request('/dashboard');
                assert.equal(page.status, 200);
                const payload = await page.json();
                assert.equal(payload.component, 'dashboard');
                assert.deepEqual(payload.props.stats, data.stats);
                assert.equal(mock.mock.callCount(), 1);
            } finally {
                await app.close();
            }
        });
    },
);
