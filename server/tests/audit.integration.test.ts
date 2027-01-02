import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Migrator } from '../database/migrator.js';
import { AuditService } from '../audit/audit.service.js';
import { createApplication } from '../application.js';
import { hashPassword } from '../auth/passwords.js';
import { isolatedDatabase } from './helpers/database.js';
import { HttpClient } from './helpers/http-client.js';

test(
    'audit paginates fifty records, preserves action filters and resolves optional actors',
    { skip: !process.env.NETKEEP_TEST_DATABASE_URL },
    async () => {
        await isolatedDatabase(async (database) => {
            await new Migrator(database).run();
            await database.query(
                "INSERT INTO audit_events (action, metadata, user_agent) SELECT 'catalog.created', json_build_object('example', n), 'fictional-user-agent' FROM generate_series(1, 51) n",
            );
            await database.query(
                "INSERT INTO audit_events (action) VALUES ('auth.login')",
            );
            const service = new AuditService(database);
            const first = await service.page('catalog.', 1);
            assert.equal(first.total, 51);
            assert.equal(first.data.length, 50);
            assert.equal(first.last_page, 2);
            assert.equal(first.prev_page_url, null);
            assert.equal(first.next_page_url, '/audit?action=catalog.&page=2');
            assert.equal(first.data[0]!.user, null);
            assert.equal('user_agent' in first.data[0]!, false);
            const last = await service.page('catalog.', 2);
            assert.equal(last.data.length, 1);
            assert.equal(last.next_page_url, null);
            assert.equal(last.from, 51);
            const ids = [...first.data, ...last.data].map((entry) => entry.id);
            assert.equal(new Set(ids).size, 51);
            assert.equal((await service.page("x' OR true --", 1)).total, 0);
            assert.equal((await service.page('', 1)).total, 52);
            assert.equal((await service.page('missing', 1)).last_page, 1);
        });
    },
);

test(
    'audit page enforces permissions and validates query input',
    { skip: !process.env.NETKEEP_TEST_DATABASE_URL },
    async () => {
        await isolatedDatabase(async (database) => {
            await new Migrator(database).run();
            const password = 'Fictional-Audit-Password-42!';
            await database.query(
                "INSERT INTO users (name,email,password,role) VALUES ('Example Owner','owner@example.test',$1,'owner'), ('Example Viewer','viewer@example.test',$1,'viewer')",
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
                    (await client.request('/audit')).headers.get('location'),
                    '/login',
                );
                await client.request('/login', {
                    method: 'POST',
                    body: { email: 'owner@example.test', password },
                });
                assert.equal(
                    (await client.request('/audit')).headers.get('location'),
                    '/setup',
                );
                await database.query(
                    "INSERT INTO organizations (name,slug,setup_completed_at) VALUES ('Example Organization','example',CURRENT_TIMESTAMP)",
                );
                const page = await client.request('/audit?action=auth.');
                assert.equal(page.status, 200);
                assert.equal(
                    page.headers.get('cache-control'),
                    'no-store, private',
                );
                const payload = await page.json();
                assert.equal(payload.component, 'audit/index');
                assert.equal(
                    payload.props.events.data[0].user.email,
                    'owner@example.test',
                );
                assert.equal(
                    (await client.request('/audit?page=-1')).status,
                    422,
                );
                assert.equal(
                    (await client.request('/audit?action=' + 'a'.repeat(97)))
                        .status,
                    422,
                );
                const viewer = new HttpClient(await app.getUrl());
                await viewer.request('/login');
                await viewer.request('/login', {
                    method: 'POST',
                    body: { email: 'viewer@example.test', password },
                });
                assert.equal((await viewer.request('/audit')).status, 403);
            } finally {
                await app.close();
            }
        });
    },
);
