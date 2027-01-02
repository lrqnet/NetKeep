import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { createApplication } from '../application.js';
import { hashPassword } from '../auth/passwords.js';
import { CollectionHistoryService } from '../collections/collection-history.service.js';
import { Migrator } from '../database/migrator.js';
import type { Database } from '../database/database.js';
import { isolatedDatabase } from './helpers/database.js';
import { HttpClient } from './helpers/http-client.js';

const filters = { status: null, origin: null, from: null, to: null, page: 1 };
const viewer = { role: 'viewer' as const, is_active: true };
const admin = { role: 'administrator' as const, is_active: true };
const options = { skip: !process.env.NETKEEP_TEST_DATABASE_URL };

async function seed(database: Database) {
    await new Migrator(database).run();
    const id = (
        await database.query<{ id: string }>(
            "INSERT INTO devices (uuid,name,ip_address,oxidized_model) VALUES ($1,'Example Router','192.0.2.10','ios') RETURNING id",
            [randomUUID()],
        )
    ).rows[0]!.id;
    await database.query(
        "INSERT INTO collection_runs (uuid,device_id,trigger,status,scheduled_for,created_at) SELECT md5('example-run-'||n)::uuid,$1,'scheduled','failed','2026-01-01','2026-01-01' FROM generate_series(1,26) n",
        [id],
    );
    const run = (
        await database.query<{ id: string; uuid: string }>(
            'SELECT id,uuid FROM collection_runs ORDER BY id DESC LIMIT 1',
        )
    ).rows[0]!;
    await database.query(
        "UPDATE collection_runs SET trigger='manual',status='succeeded',started_at='2026-01-02 01:00:00',finished_at='2026-01-02 01:00:12',created_at='2026-01-02 23:59:59',engine_reference='example-engine',metadata='{\"internal\":\"fictional-hidden-metadata\"}' WHERE id=$1",
        [run.id],
    );
    await database.query(
        "INSERT INTO collection_run_events (event_id,collection_run_id,occurred_at,source,level,code,technical_message,context) SELECT md5('example-event-'||n)::uuid,$1,'2026-01-02 01:00:00','worker','info','example.event','Example technical message','{\"example\":true}' FROM generate_series(1,201) n",
        [run.id],
    );
    await database.query(
        "INSERT INTO collection_run_artifacts (uuid,collection_run_id,type,encrypted_path,encryption_version,size,checksum,expires_at) VALUES ($1,$2,'raw_trace','fictional-hidden-path','v1',42,'fictional-hidden-checksum','2100-01-01')",
        [randomUUID(), run.id],
    );

    return { id, run };
}

test(
    'collection history preserves pagination, filters and role-specific fields without leaking artifact storage',
    options,
    async () => {
        await isolatedDatabase(async (database) => {
            const { id, run } = await seed(database);
            const history = new CollectionHistoryService(database);
            const page = await history.page(id, filters, viewer);
            assert.ok(page);
            assert.deepEqual(page.meta, {
                current_page: 1,
                last_page: 2,
                per_page: 25,
                total: 26,
            });
            assert.equal(page.data.length, 25);
            assert.equal(page.data[0]!.uuid, run.uuid);
            assert.equal(page.data[0]!.duration_seconds, 12);
            assert.equal(page.data[0]!.started_at, '2026-01-02T01:00:00+00:00');
            assert.equal('engine_reference' in page.data[0]!, false);
            assert.equal(
                (page.data[0]!.artifact as { available: boolean }).available,
                true,
            );
            assert.equal(
                (await history.page(id, { ...filters, page: 2 }, viewer))!.data
                    .length,
                1,
            );
            assert.equal(
                (await history.page(
                    id,
                    {
                        ...filters,
                        status: 'succeeded',
                        origin: 'manual',
                        from: '2026-01-02',
                        to: '2026-01-02',
                    },
                    viewer,
                ))!.meta.total,
                1,
            );
            assert.equal(
                (await history.page(
                    id,
                    { ...filters, to: '2026-01-01' },
                    viewer,
                ))!.meta.total,
                25,
            );
            const details = await history.events(run.uuid, '0', viewer);
            assert.ok(details);
            assert.equal(details.events.length, 200);
            assert.equal('technical_message' in details.events[0]!, false);
            assert.equal('context' in details.events[0]!, false);
            assert.equal(
                (await history.events(
                    run.uuid,
                    String(details.events.at(-1)!.id),
                    viewer,
                ))!.events.length,
                1,
            );
            const privileged = await history.events(run.uuid, '0', admin);
            assert.equal(privileged!.run.engine_reference, 'example-engine');
            assert.equal(
                privileged!.events[0]!.technical_message,
                'Example technical message',
            );
            assert.deepEqual(privileged!.events[0]!.context, { example: true });

            for (const result of [page, details, privileged]) {
                for (const hidden of [
                    'fictional-hidden',
                    'encrypted_path',
                    'checksum',
                    'encryption_version',
                ]) {
                    assert.ok(!JSON.stringify(result).includes(hidden));
                }
            }

            await database.query(
                "UPDATE collection_run_artifacts SET expires_at='2000-01-01'",
            );
            assert.equal(
                (
                    (await history.events(run.uuid, '0', viewer))!.run
                        .artifact as { available: boolean }
                ).available,
                false,
            );
            await database.query(
                "UPDATE collection_run_artifacts SET expires_at='2100-01-01',purged_at=CURRENT_TIMESTAMP",
            );
            assert.equal(
                (
                    (await history.events(run.uuid, '0', viewer))!.run
                        .artifact as { available: boolean }
                ).available,
                false,
            );
            await database.query(
                'UPDATE devices SET deleted_at=CURRENT_TIMESTAMP',
            );
            assert.equal(await history.page(id, filters, viewer), null);
            assert.ok(await history.events(run.uuid, '0', viewer));
            assert.equal(await history.events(randomUUID(), '0', viewer), null);
        });
    },
);

test(
    'collection history HTTP enforces login/setup and validates filters, IDs and event cursors',
    options,
    async () => {
        await isolatedDatabase(async (database) => {
            const { id, run } = await seed(database);
            const password = 'Fictional-History-Password-42!';
            await database.query(
                "INSERT INTO users (name,email,password,role) VALUES ('Example Viewer','viewer@example.test',$1,'viewer')",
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
                const path = `/devices/${id}/collection-runs`;
                assert.equal(
                    (await client.request(path)).headers.get('location'),
                    '/login',
                );
                await client.request('/login');
                await client.request('/login', {
                    method: 'POST',
                    body: { email: 'viewer@example.test', password },
                });
                assert.equal(
                    (await client.request(path)).headers.get('location'),
                    '/setup',
                );
                await database.query(
                    "INSERT INTO organizations (name,slug,setup_completed_at) VALUES ('Example Organization','example',CURRENT_TIMESTAMP)",
                );
                const page = await client.request(path);
                assert.equal(page.status, 200);
                assert.equal(
                    page.headers.get('cache-control'),
                    'no-store, private',
                );
                assert.equal((await page.json()).meta.total, 26);

                for (const query of [
                    'status=success',
                    'origin=unknown',
                    'page=0',
                    'page=1.5',
                    'status[]=queued',
                    'from=2026-02-30',
                    'to=0000-01-01',
                    'from=2026-02-01&to=2026-01-01',
                    'from=2026-1-1',
                ]) {
                    assert.equal(
                        (await client.request(path + '?' + query)).status,
                        422,
                        query,
                    );
                }

                assert.equal(
                    (
                        await client.request(
                            path + '?from=2024-02-29&to=2026-01-02',
                        )
                    ).status,
                    200,
                );
                assert.equal(
                    (
                        await client.request(
                            '/devices/9223372036854775808/collection-runs',
                        )
                    ).status,
                    404,
                );
                assert.equal(
                    (await client.request('/devices/999999/collection-runs'))
                        .status,
                    404,
                );
                assert.equal(
                    (await client.request('/collection-runs/not-a-uuid/events'))
                        .status,
                    404,
                );

                for (const after of [
                    '-1',
                    '1.5',
                    '9223372036854775808',
                    'bad',
                ]) {
                    assert.equal(
                        (
                            await client.request(
                                `/collection-runs/${run.uuid}/events?after=${after}`,
                            )
                        ).status,
                        422,
                    );
                }

                const events = await client.request(
                    `/collection-runs/${run.uuid}/events?after=0`,
                );
                assert.equal(events.status, 200);
                const payload = await events.json();
                assert.equal(payload.events.length, 200);
                assert.equal('technical_message' in payload.events[0], false);
            } finally {
                await app.close();
            }
        });
    },
);
