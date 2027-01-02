import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import type { Database } from '../database/database.js';
import { DatabaseError } from '../database/database.js';
import { Migrator } from '../database/migrator.js';
import { CollectionQueueService } from '../collections/collection-queue.service.js';
import { isolatedDatabase } from './helpers/database.js';

const options = { skip: !process.env.NETKEEP_TEST_DATABASE_URL };
async function run(
    database: Database,
    site: string | null,
    priority = 0,
    status = 'queued',
    future = false,
    trigger = 'scheduled',
) {
    const device = (
        await database.query<{ id: string }>(
            "INSERT INTO devices (uuid,name,ip_address,oxidized_model,site_id) VALUES ($1,'Example Router','192.0.2.10','ios',$2) RETURNING id",
            [randomUUID(), site],
        )
    ).rows[0]!;

    return (
        await database.query<{ id: string }>(
            "INSERT INTO collection_runs (uuid,device_id,trigger,status,priority,scheduled_for,cooldown_until) VALUES ($1,$2,$3,$4,$5,(clock_timestamp() AT TIME ZONE 'UTC') + ($6 * interval '1 hour'),clock_timestamp() AT TIME ZONE 'UTC') RETURNING id",
            [
                randomUUID(),
                device.id,
                trigger,
                status,
                priority,
                future ? 1 : -1,
            ],
        )
    ).rows[0]!.id;
}

test(
    'queue claims enforce global and site limits under concurrent callers without starvation',
    options,
    async () => {
        await isolatedDatabase(async (database) => {
            await new Migrator(database).run();
            const site = (
                await database.query<{ id: string }>(
                    "INSERT INTO sites (name) VALUES ('Example Site') RETURNING id",
                )
            ).rows[0]!.id;
            await run(database, site, 0, 'running');
            const first = await run(database, site, 100);

            for (let i = 0; i < 20; i++) {
                await run(database, site, 90);
            }

            const other = await run(database, null, 10, 'cooldown');
            const diagnostic = await run(
                database,
                null,
                200,
                'queued',
                false,
                'diagnostic',
            );
            await run(database, null, 300, 'cooldown', true);
            const service = new CollectionQueueService(database, 4, 2);
            const claimed = (
                await Promise.all(
                    Array.from({ length: 8 }, () => service.claim()),
                )
            ).flat();
            assert.deepEqual(
                claimed.map((item) => item.id),
                [diagnostic, first, other],
            );
            assert.equal(claimed[0]!.trigger, 'diagnostic');
            assert.equal(
                (
                    await database.query(
                        "SELECT count(*) FROM collection_runs WHERE status IN ('running','dispatched')",
                    )
                ).rows[0]!.count,
                '4',
            );
            assert.equal(
                (
                    await database.query(
                        "SELECT count(*) FROM collection_run_events WHERE code='dispatched'",
                    )
                ).rows[0]!.count,
                '3',
            );
            assert.equal(
                (
                    await database.query(
                        "SELECT count(*) FROM collection_runs WHERE status='dispatched' AND (dispatched_at IS NULL OR cooldown_until IS NOT NULL)",
                    )
                ).rows[0]!.count,
                '0',
            );
        });
    },
);

test(
    'queue dispatch state and events roll back together',
    options,
    async () => {
        await isolatedDatabase(async (database) => {
            await new Migrator(database).run();
            const id = await run(database, null);
            await database.query(
                "ALTER TABLE collection_run_events ADD CONSTRAINT reject_dispatch CHECK (code <> 'dispatched')",
            );
            await assert.rejects(
                new CollectionQueueService(database).claim(),
                (error: unknown) =>
                    error instanceof DatabaseError && error.code === '23514',
            );
            assert.equal(
                (
                    await database.query(
                        'SELECT status FROM collection_runs WHERE id=$1',
                        [id],
                    )
                ).rows[0]!.status,
                'queued',
            );
            assert.equal(
                (
                    await database.query(
                        'SELECT count(*) FROM collection_run_events',
                    )
                ).rows[0]!.count,
                '0',
            );
        });
    },
);

test(
    'queue bounds configured limits and treats unassigned sites independently',
    options,
    async () => {
        await isolatedDatabase(async (database) => {
            await new Migrator(database).run();
            await database.query(
                "INSERT INTO organizations (name,slug,settings) VALUES ('Example Organization','example','{\"collection_concurrency\":2}')",
            );
            await run(database, null);
            await run(database, null);
            await run(database, null);
            assert.equal(
                (await new CollectionQueueService(database, 1, 1).claim())
                    .length,
                2,
            );
            assert.equal(
                (await new CollectionQueueService(database, 20, 2).claim())
                    .length,
                0,
            );
            assert.throws(
                () => new CollectionQueueService(database, NaN),
                /collection_concurrency_invalid/,
            );
            assert.throws(
                () => new CollectionQueueService(database, 5, Infinity),
                /collection_concurrency_invalid/,
            );
        });
    },
);
