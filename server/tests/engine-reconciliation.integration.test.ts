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
import { BackupReconciliationService } from '../backups/backup-reconciliation.service.js';
import { EngineReconciliationService } from '../backups/engine-reconciliation.service.js';
import type { OxidizedState } from '../integrations/oxidized-state.js';
import { isolatedDatabase } from './helpers/database.js';

const cipher = new CredentialCipher('f'.repeat(32));
const options = { skip: !process.env.NETKEEP_TEST_DATABASE_URL };
async function seed(database: Database, status: OxidizedState['status']) {
    await new Migrator(database).run();
    const uuid = randomUUID();
    const device = (
        await database.query<ApprovalIdentity & { id: string }>(
            "INSERT INTO devices (uuid,name,ip_address,oxidized_model,enabled,approval_status,status,approved_resolved_addresses) VALUES ($1,'Example Router','192.0.2.10','ios',true,'approved','healthy','[\"192.0.2.10\"]') RETURNING *",
            [uuid],
        )
    ).rows[0]!;
    await database.query('UPDATE devices SET approval_fingerprint=$1', [
        new ApprovalFingerprint(cipher).calculate(device),
    ]);
    const run = (
        await database.query<{ id: string }>(
            "INSERT INTO collection_runs (uuid,device_id,trigger,status,scheduled_for,started_at,created_at) VALUES ($1,$2,'manual','running',clock_timestamp() AT TIME ZONE 'UTC',(clock_timestamp() AT TIME ZONE 'UTC')-interval '2 minutes',clock_timestamp() AT TIME ZONE 'UTC') RETURNING id",
            [randomUUID(), device.id],
        )
    ).rows[0]!;
    const sync = { refreshHosts: async () => true };
    const requests = new CollectionRequestService(database, cipher, sync, {
        assertApprovedResolution: async () => ['192.0.2.10'],
    });
    const failures = new CollectionFailureService(database, requests, sync);
    const backups = new BackupReconciliationService(database, failures, sync, {
        versions: async () => [
            {
                hash: 'a'.repeat(40),
                date: new Date().toISOString(),
                author: 'Example Tester',
                subject: 'Example snapshot',
            },
        ],
    });
    const snapshot: OxidizedState = { uuid, status, ended: new Date() };

    return {
        run,
        snapshot,
        service: (states: OxidizedState[] | null) =>
            new EngineReconciliationService(database, backups, failures, sync, {
                collectionStates: async () => states,
            }),
    };
}

for (const status of [
    'success',
    'done',
    'unchanged',
    'no_change',
    'error',
    'failed',
    'no_connection',
] as const) {
    test(
        `polling reconciles ${status} once without a reporter event`,
        options,
        async () => {
            await isolatedDatabase(async (database) => {
                const { run, snapshot, service } = await seed(database, status);
                const polling = service([snapshot]);
                const results = await Promise.all(
                    Array.from({ length: 4 }, () => polling.reconcile()),
                );
                const failure = ['error', 'failed', 'no_connection'].includes(
                    status,
                );
                assert.equal(
                    results.reduce((sum, result) => sum + result.created, 0),
                    failure ? 0 : 1,
                );
                assert.equal(
                    results.reduce((sum, result) => sum + result.failed, 0),
                    failure ? 1 : 0,
                );
                assert.equal(
                    (
                        await database.query(
                            'SELECT status FROM collection_runs WHERE id=$1',
                            [run.id],
                        )
                    ).rows[0]!.status,
                    failure ? 'failed' : 'succeeded',
                );
                assert.equal(
                    (
                        await database.query(
                            'SELECT count(*) FROM collection_runs WHERE parent_id=$1',
                            [run.id],
                        )
                    ).rows[0]!.count,
                    failure ? '1' : '0',
                );
                const jobs = (await database.query('SELECT payload FROM jobs'))
                    .rows;
                assert.equal(jobs.length, failure ? 1 : 0);

                if (failure) {
                    assert.equal(JSON.parse(jobs[0]!.payload).event, 'failure');
                    assert.equal(
                        JSON.parse(jobs[0]!.payload).messageKey,
                        'netkeep.alerts.device_failed',
                    );
                }
            });
        },
    );
}

test(
    'polling ignores unavailable, stale, unknown and diagnostic snapshots without changing health',
    options,
    async () => {
        await isolatedDatabase(async (database) => {
            const { snapshot, service } = await seed(database, 'failed');
            const empty = {
                available: true,
                created: 0,
                failed: 0,
                recovered: 0,
            };
            assert.deepEqual(await service(null).reconcile(), {
                ...empty,
                available: false,
            });
            assert.deepEqual(await service([]).reconcile(), empty);
            assert.deepEqual(
                await service([
                    { ...snapshot, uuid: randomUUID() },
                ]).reconcile(),
                empty,
            );
            assert.deepEqual(
                await service([
                    { ...snapshot, ended: new Date(0) },
                ]).reconcile(),
                empty,
            );
            await database.query(
                "UPDATE collection_runs SET trigger='diagnostic'",
            );
            assert.deepEqual(await service([snapshot]).reconcile(), empty);
            assert.equal(
                (await database.query('SELECT status FROM devices')).rows[0]!
                    .status,
                'healthy',
            );
            assert.equal(
                (await database.query('SELECT count(*) FROM jobs')).rows[0]!
                    .count,
                '0',
            );
        });
    },
);

test(
    'polling failure and alert roll back together when outbox persistence fails',
    options,
    async () => {
        await isolatedDatabase(async (database) => {
            const { snapshot, service } = await seed(database, 'error');
            await database.query(
                "ALTER TABLE jobs ADD CONSTRAINT reject_failure_alert CHECK (queue <> 'netkeep.alerts')",
            );
            await assert.rejects(service([snapshot]).reconcile(), {
                message: 'database_operation_failed',
                code: '23514',
            });
            assert.equal(
                (await database.query('SELECT count(*) FROM collection_runs'))
                    .rows[0]!.count,
                '1',
            );
            assert.equal(
                (await database.query('SELECT status FROM collection_runs'))
                    .rows[0]!.status,
                'running',
            );
            assert.equal(
                (await database.query('SELECT status FROM devices')).rows[0]!
                    .status,
                'healthy',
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
