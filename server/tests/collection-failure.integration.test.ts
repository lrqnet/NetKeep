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
import { isolatedDatabase } from './helpers/database.js';

const cipher = new CredentialCipher('f'.repeat(32));
const targets = { assertApprovedResolution: async () => ['192.0.2.10'] };
const options = { skip: !process.env.NETKEEP_TEST_DATABASE_URL };

async function seed(database: Database) {
    await new Migrator(database).run();
    const device = (
        await database.query<ApprovalIdentity & { id: string }>(
            "INSERT INTO devices (uuid,name,ip_address,oxidized_model,enabled,approval_status,status,approved_resolved_addresses) VALUES ($1,'Example Router','192.0.2.10','ios',true,'approved','healthy','[\"192.0.2.10\"]') RETURNING *",
            [randomUUID()],
        )
    ).rows[0]!;
    await database.query('UPDATE devices SET approval_fingerprint=$1', [
        new ApprovalFingerprint(cipher).calculate(device),
    ]);
    const run = (
        await database.query<{ id: string }>(
            "INSERT INTO collection_runs (uuid,device_id,trigger,status,scheduled_for,started_at) VALUES ($1,$2,'manual','running',CURRENT_TIMESTAMP,CURRENT_TIMESTAMP) RETURNING id",
            [randomUUID(), device.id],
        )
    ).rows[0]!;
    const sync = { refreshHosts: async () => true };
    const requests = new CollectionRequestService(
        database,
        cipher,
        sync,
        targets,
    );

    return { device, run, requests, sync };
}

test(
    'failure creates the three bounded retries with parent links and safe localized state',
    options,
    async () => {
        await isolatedDatabase(async (database) => {
            const { run, requests, sync } = await seed(database);
            const service = new CollectionFailureService(
                database,
                requests,
                sync,
            );
            let id = run.id;

            for (const [index, delay] of [60, 300, 900, null].entries()) {
                assert.equal(
                    await service.fail(id, 'connection_timeout', {
                        locale: 'pt_BR',
                        message: 'password=fictional-sensitive-value',
                    }),
                    true,
                );
                const failed = (
                    await database.query(
                        'SELECT status,error_code,finished_at IS NOT NULL AS finished FROM collection_runs WHERE id=$1',
                        [id],
                    )
                ).rows[0];
                assert.deepEqual(failed, {
                    status: 'failed',
                    error_code: 'connection_timeout',
                    finished: true,
                });
                const child = (
                    await database.query<{
                        id: string;
                        attempt: number;
                        status: string;
                        delay: number;
                    }>(
                        "SELECT id,attempt,status,extract(epoch FROM ((scheduled_for AT TIME ZONE 'UTC')-clock_timestamp()))::float8 AS delay FROM collection_runs WHERE parent_id=$1",
                        [id],
                    )
                ).rows[0];

                if (delay === null) {
                    assert.equal(child, undefined);
                } else {
                    assert.ok(child);
                    assert.equal(child.attempt, index + 2);
                    assert.equal(child.status, 'cooldown');
                    assert.ok(
                        child.delay > delay - 5 && child.delay < delay + 2,
                    );
                    id = child.id;
                    await database.query(
                        "UPDATE collection_runs SET status='running' WHERE id=$1",
                        [id],
                    );
                }
            }

            assert.deepEqual(
                (
                    await database.query(
                        'SELECT status,consecutive_failures,last_error FROM devices',
                    )
                ).rows[0],
                {
                    status: 'failing',
                    consecutive_failures: 4,
                    last_error:
                        'A coleta falhou. Revise o estado do equipamento e os logs protegidos.',
                },
            );
            const events = (
                await database.query(
                    'SELECT code,technical_message,context FROM collection_run_events',
                )
            ).rows;
            assert.equal(
                events.filter((event) => event.code === 'failure').length,
                4,
            );
            assert.equal(
                events.filter((event) => event.code === 'queued').length,
                3,
            );
            assert.equal(
                events.filter((event) => event.code === 'retry_scheduled')
                    .length,
                3,
            );
            assert.ok(
                !JSON.stringify(events).includes('fictional-sensitive-value'),
            );
        });
    },
);

test(
    'concurrent failure notifications produce one retry and one failure count',
    options,
    async () => {
        await isolatedDatabase(async (database) => {
            const { run, requests, sync } = await seed(database);
            const service = new CollectionFailureService(
                database,
                requests,
                sync,
            );
            const results = await Promise.all(
                Array.from({ length: 8 }, () =>
                    service.fail(run.id, 'engine_failure'),
                ),
            );
            assert.equal(results.filter(Boolean).length, 1);
            assert.equal(
                (
                    await database.query(
                        'SELECT id FROM collection_runs WHERE parent_id=$1',
                        [run.id],
                    )
                ).rowCount,
                1,
            );
            assert.equal(
                (
                    await database.query(
                        'SELECT consecutive_failures FROM devices',
                    )
                ).rows[0]!.consecutive_failures,
                1,
            );
            assert.equal(
                (
                    await database.query(
                        "SELECT id FROM collection_run_events WHERE code='failure'",
                    )
                ).rowCount,
                1,
            );
            assert.equal(await service.fail('999999', 'engine_failure'), false);
        });
    },
);

test(
    'diagnostics and revoked devices fail without retry or operational-health mutation',
    options,
    async () => {
        await isolatedDatabase(async (database) => {
            const { run, requests, sync } = await seed(database);
            const service = new CollectionFailureService(
                database,
                requests,
                sync,
            );
            await database.query(
                "UPDATE collection_runs SET trigger='diagnostic'",
            );
            assert.equal(
                await service.fail(run.id, 'authentication_failed'),
                true,
            );
            assert.deepEqual(
                (
                    await database.query(
                        'SELECT status,consecutive_failures FROM devices',
                    )
                ).rows[0],
                { status: 'healthy', consecutive_failures: 0 },
            );
            assert.equal(
                (await database.query('SELECT id FROM collection_runs'))
                    .rowCount,
                1,
            );
            await database.query(
                "UPDATE collection_runs SET trigger='manual',status='dispatched'",
            );
            await database.query(
                "UPDATE devices SET enabled=false,status='disabled',approval_status='revoked'",
            );
            assert.equal(await service.fail(run.id, 'engine_failure'), true);
            assert.deepEqual(
                (
                    await database.query(
                        'SELECT enabled,status,consecutive_failures FROM devices',
                    )
                ).rows[0],
                { enabled: false, status: 'disabled', consecutive_failures: 0 },
            );
            assert.equal(
                (await database.query('SELECT id FROM collection_runs'))
                    .rowCount,
                1,
            );
            await database.query("UPDATE collection_runs SET status='running'");
            const before = (
                await database.query('SELECT id FROM collection_run_events')
            ).rowCount;
            assert.equal(
                await service.fail(run.id, 'engine_failure', {
                    recordEvent: false,
                }),
                true,
            );
            assert.equal(
                (await database.query('SELECT id FROM collection_run_events'))
                    .rowCount,
                before,
            );
        });
    },
);

test(
    'retry safety failure commits failed parent and invalidation before synchronizing trust',
    options,
    async () => {
        await isolatedDatabase(async (database) => {
            const { run } = await seed(database);
            let syncs = 0;
            const sync = {
                refreshHosts: async () => {
                    syncs++;
                    assert.equal(
                        (
                            await database.query(
                                'SELECT status FROM collection_runs',
                            )
                        ).rows[0]!.status,
                        'failed',
                    );
                    assert.equal(
                        (await database.query('SELECT enabled FROM devices'))
                            .rows[0]!.enabled,
                        false,
                    );

                    return true;
                },
            };
            const requests = new CollectionRequestService(
                database,
                cipher,
                sync,
                {
                    assertApprovedResolution: async () => {
                        throw new Error('fictional-sensitive-error');
                    },
                },
            );
            const service = new CollectionFailureService(
                database,
                requests,
                sync,
            );
            assert.equal(await service.fail(run.id, 'engine_failure'), true);
            assert.equal(syncs, 1);
            assert.equal(
                (await database.query('SELECT id FROM collection_runs'))
                    .rowCount,
                1,
            );
            assert.deepEqual(
                (
                    await database.query(
                        "SELECT context FROM collection_run_events WHERE code='failure'",
                    )
                ).rows[0]!.context,
                {
                    error_code: 'engine_failure',
                    retry_error: 'target_validation_failed',
                },
            );
            assert.equal(
                (
                    await database.query(
                        "SELECT id FROM audit_events WHERE action='device.approval_invalidated'",
                    )
                ).rowCount,
                1,
            );
        });
    },
);

test(
    'failure-event persistence error rolls back the parent, health, retry and its events',
    options,
    async () => {
        await isolatedDatabase(async (database) => {
            const { run, requests, sync } = await seed(database);
            const service = new CollectionFailureService(
                database,
                requests,
                sync,
            );
            await database.query(
                "ALTER TABLE collection_run_events ADD CONSTRAINT example_failure_event CHECK (code <> 'failure') NOT VALID",
            );
            await assert.rejects(service.fail(run.id, 'engine_failure'), {
                message: 'database_operation_failed',
                code: '23514',
            });
            assert.deepEqual(
                (
                    await database.query(
                        'SELECT status,finished_at FROM collection_runs',
                    )
                ).rows[0],
                { status: 'running', finished_at: null },
            );
            assert.equal(
                (await database.query('SELECT id FROM collection_runs'))
                    .rowCount,
                1,
            );
            assert.equal(
                (await database.query('SELECT id FROM collection_run_events'))
                    .rowCount,
                0,
            );
            assert.deepEqual(
                (
                    await database.query(
                        'SELECT status,consecutive_failures FROM devices',
                    )
                ).rows[0],
                { status: 'healthy', consecutive_failures: 0 },
            );
        });
    },
);
