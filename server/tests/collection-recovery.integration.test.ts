import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import type { Database } from '../database/database.js';
import { Migrator } from '../database/migrator.js';
import { ApprovalFingerprint } from '../devices/approval-fingerprint.js';
import type { ApprovalIdentity } from '../devices/approval-fingerprint.js';
import { CredentialCipher } from '../security/credential-cipher.js';
import { CollectionRequestService } from '../collections/collection-request.service.js';
import { CollectionFailureService } from '../collections/collection-failure.service.js';
import { CollectionRecoveryService } from '../collections/collection-recovery.service.js';
import { isolatedDatabase } from './helpers/database.js';

const cipher = new CredentialCipher('f'.repeat(32));
const options = { skip: !process.env.NETKEEP_TEST_DATABASE_URL };
async function seed(
    database: Database,
    status: string,
    age: number | null,
    trigger = 'manual',
    timeout = 20,
) {
    const device = (
        await database.query<ApprovalIdentity & { id: string }>(
            "INSERT INTO devices (uuid,name,ip_address,oxidized_model,enabled,approval_status,approved_resolved_addresses,timeout) VALUES ($1,'Example Router','192.0.2.10','ios',true,'approved','[\"192.0.2.10\"]',$2) RETURNING *",
            [randomUUID(), timeout],
        )
    ).rows[0]!;
    await database.query(
        'UPDATE devices SET approval_fingerprint=$1 WHERE id=$2',
        [new ApprovalFingerprint(cipher).calculate(device), device.id],
    );

    return (
        await database.query<{ id: string }>(
            "INSERT INTO collection_runs (uuid,device_id,trigger,status,scheduled_for,dispatched_at,started_at) VALUES ($1,$2,$3,$4,clock_timestamp() AT TIME ZONE 'UTC',(clock_timestamp() AT TIME ZONE 'UTC')-($5 * interval '1 second'),CASE WHEN $4::varchar(24)='dispatched' THEN NULL ELSE (clock_timestamp() AT TIME ZONE 'UTC')-($5 * interval '1 second') END) RETURNING id",
            [randomUUID(), device.id, trigger, status, age],
        )
    ).rows[0]!.id;
}
function service(
    database: Database,
    targets = { assertApprovedResolution: async () => ['192.0.2.10'] },
    sync = { refreshHosts: async () => true },
) {
    const requests = new CollectionRequestService(
        database,
        cipher,
        sync,
        targets,
    );

    return new CollectionRecoveryService(
        database,
        new CollectionFailureService(database, requests, sync),
        sync,
    );
}

test(
    'recovery distinguishes reserved and running work and obeys device deadlines concurrently',
    options,
    async () => {
        await isolatedDatabase(async (database) => {
            await new Migrator(database).run();
            const abandoned = await seed(database, 'dispatched', 180);
            const expired = await seed(database, 'running', 120);
            const diagnostic = await seed(
                database,
                'running',
                120,
                'diagnostic',
            );
            const fresh = await seed(database, 'dispatched', 10);
            const long = await seed(database, 'running', 120, 'manual', 300);
            const missing = await seed(database, 'running', null);
            const terminal = await seed(database, 'succeeded', 600);
            const recovery = service(database);
            const results = await Promise.all(
                Array.from({ length: 8 }, () => recovery.recover()),
            );
            assert.equal(
                results.reduce((sum, r) => sum + r.requeued, 0),
                1,
            );
            assert.equal(
                results.reduce((sum, r) => sum + r.failed, 0),
                2,
            );

            for (const [id, status] of [
                [abandoned, 'queued'],
                [expired, 'failed'],
                [diagnostic, 'failed'],
                [fresh, 'dispatched'],
                [long, 'running'],
                [missing, 'running'],
                [terminal, 'succeeded'],
            ]) {
                assert.equal(
                    (
                        await database.query(
                            'SELECT status FROM collection_runs WHERE id=$1',
                            [id],
                        )
                    ).rows[0]!.status,
                    status,
                );
            }

            assert.equal(
                (
                    await database.query(
                        'SELECT dispatched_at FROM collection_runs WHERE id=$1',
                        [abandoned],
                    )
                ).rows[0]!.dispatched_at,
                null,
            );
            assert.equal(
                (
                    await database.query(
                        'SELECT count(*) FROM collection_runs WHERE parent_id=$1',
                        [expired],
                    )
                ).rows[0]!.count,
                '1',
            );
            assert.equal(
                (
                    await database.query(
                        'SELECT count(*) FROM collection_runs WHERE parent_id=$1',
                        [diagnostic],
                    )
                ).rows[0]!.count,
                '0',
            );
            assert.equal(
                (
                    await database.query(
                        "SELECT count(*) FROM collection_run_events WHERE code='failure'",
                    )
                ).rows[0]!.count,
                '2',
            );
            assert.equal(
                (
                    await database.query(
                        'SELECT context FROM collection_run_events WHERE collection_run_id=$1',
                        [abandoned],
                    )
                ).rows[0]!.context.reason,
                'dispatch_timeout',
            );
            assert.deepEqual(await recovery.recover(), {
                requeued: 0,
                failed: 0,
            });
        });
    },
);

for (const status of ['dispatched', 'running']) {
    test(
        `recovery rolls back ${status} transitions when their event cannot persist`,
        options,
        async () => {
            await isolatedDatabase(async (database) => {
                await new Migrator(database).run();
                const id = await seed(database, status, 180);
                await database.query(
                    "ALTER TABLE collection_run_events ADD CONSTRAINT reject_recovery CHECK (code NOT IN ('queued','failure'))",
                );
                await assert.rejects(service(database).recover(), {
                    message: 'database_operation_failed',
                    code: '23514',
                });
                assert.equal(
                    (
                        await database.query(
                            'SELECT status FROM collection_runs WHERE id=$1',
                            [id],
                        )
                    ).rows[0]!.status,
                    status,
                );
                assert.equal(
                    (
                        await database.query(
                            'SELECT count(*) FROM collection_runs',
                        )
                    ).rows[0]!.count,
                    '1',
                );
                assert.equal(
                    (
                        await database.query(
                            'SELECT count(*) FROM collection_run_events',
                        )
                    ).rows[0]!.count,
                    '0',
                );
                assert.equal(
                    (
                        await database.query(
                            'SELECT consecutive_failures FROM devices',
                        )
                    ).rows[0]!.consecutive_failures,
                    0,
                );
            });
        },
    );
}

test(
    'recovery persists timeout and safety invalidation before refreshing trust',
    options,
    async () => {
        await isolatedDatabase(async (database) => {
            await new Migrator(database).run();
            const id = await seed(database, 'running', 180);
            let refreshed = 0;
            const recovery = service(
                database,
                {
                    assertApprovedResolution: async () => {
                        throw new Error('target_changed');
                    },
                },
                {
                    refreshHosts: async () => {
                        refreshed++;
                        assert.equal(
                            (
                                await database.query(
                                    'SELECT enabled FROM devices',
                                )
                            ).rows[0]!.enabled,
                            false,
                        );
                        assert.equal(
                            (
                                await database.query(
                                    'SELECT status FROM collection_runs WHERE id=$1',
                                    [id],
                                )
                            ).rows[0]!.status,
                            'failed',
                        );

                        return true;
                    },
                },
            );
            assert.deepEqual(await recovery.recover(), {
                requeued: 0,
                failed: 1,
            });
            assert.equal(refreshed, 1);
            assert.equal(
                (await database.query('SELECT count(*) FROM collection_runs'))
                    .rows[0]!.count,
                '1',
            );
        });
    },
);
