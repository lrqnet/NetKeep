import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { classifyCollectionError } from '../collections/error-classifier.js';
import { CollectionStateService } from '../collections/collection-state.service.js';
import type { Database } from '../database/database.js';
import { Migrator } from '../database/migrator.js';
import { isolatedDatabase } from './helpers/database.js';

test('collection failures retain classification precedence and return fixed codes only', () => {
    for (const [type, reason, expected] of [
        ['Net::SSH::AuthenticationFailed', null, 'authentication_failed'],
        [
            null,
            'PERMISSION DENIED and connection refused',
            'authentication_failed',
        ],
        [null, 'invalid credential', 'authentication_failed'],
        [null, 'login failed', 'authentication_failed'],
        [null, 'connection refused timeout', 'connection_refused'],
        [null, 'time limit timeout', 'collection_timelimit'],
        ['timelimit', null, 'collection_timelimit'],
        [null, 'collection_timeout', 'collection_timelimit'],
        [null, 'timed out waiting for prompt', 'connection_timeout'],
        [null, 'prompt host key mismatch', 'prompt_not_detected'],
        [null, 'HOSTKEY changed model error', 'ssh_host_key_changed'],
        [null, 'host key changed', 'ssh_host_key_changed'],
        [null, 'syntax not implemented', 'driver_error'],
        ['UnknownFailure', 'fictional-sensitive-detail', 'engine_failure'],
        [null, null, 'engine_failure'],
    ] as const) {
        assert.equal(classifyCollectionError(type, reason), expected);
    }
});

async function seed(database: Database) {
    await new Migrator(database).run();
    const device = (
        await database.query<{ id: string }>(
            "INSERT INTO devices (uuid,name,ip_address,oxidized_model,enabled,approval_status,status,consecutive_failures,last_error) VALUES ($1,'Example Router','192.0.2.10','ios',true,'approved','failing',4,'Example safe failure') RETURNING id",
            [randomUUID()],
        )
    ).rows[0]!.id;
    const run = (
        await database.query<{ id: string }>(
            "INSERT INTO collection_runs (uuid,device_id,trigger,status,scheduled_for,started_at,error_code) VALUES ($1,$2,'manual','running',CURRENT_TIMESTAMP,CURRENT_TIMESTAMP,'example_previous') RETURNING id",
            [randomUUID(), device],
        )
    ).rows[0]!.id;

    return { device, run };
}

test(
    'success is atomic and concurrent notifications produce one state transition and one event',
    { skip: !process.env.NETKEEP_TEST_DATABASE_URL },
    async () => {
        await isolatedDatabase(async (database) => {
            const { run } = await seed(database);
            const state = new CollectionStateService(database);
            const outcomes = await Promise.all(
                Array.from({ length: 8 }, () => state.succeed(run)),
            );
            assert.equal(outcomes.filter(Boolean).length, 1);
            assert.deepEqual(
                (
                    await database.query(
                        'SELECT status,error_code,finished_at IS NOT NULL AS finished FROM collection_runs',
                    )
                ).rows[0],
                { status: 'succeeded', error_code: null, finished: true },
            );
            assert.deepEqual(
                (
                    await database.query(
                        'SELECT status,consecutive_failures,last_error FROM devices',
                    )
                ).rows[0],
                {
                    status: 'healthy',
                    consecutive_failures: 0,
                    last_error: null,
                },
            );
            assert.equal(
                (
                    await database.query(
                        "SELECT id FROM collection_run_events WHERE code='success'",
                    )
                ).rowCount,
                1,
            );
            assert.equal(await state.cancel(run, 'example_cancelled'), false);
            assert.equal(await state.succeed('999999'), false);

            for (const status of [
                'queued',
                'dispatched',
                'cooldown',
                'failed',
                'cancelled',
                'succeeded',
            ]) {
                await database.query('UPDATE collection_runs SET status=$1', [
                    status,
                ]);
                assert.equal(await state.succeed(run), false, status);
            }
        });
    },
);

test(
    'diagnostics and late success on revoked or deleted devices do not restore operational health',
    { skip: !process.env.NETKEEP_TEST_DATABASE_URL },
    async () => {
        await isolatedDatabase(async (database) => {
            const { run } = await seed(database);
            const state = new CollectionStateService(database);
            await database.query(
                "UPDATE collection_runs SET trigger='diagnostic'",
            );
            assert.equal(await state.succeed(run), true);
            assert.equal(
                (
                    await database.query(
                        'SELECT consecutive_failures FROM devices',
                    )
                ).rows[0]!.consecutive_failures,
                4,
            );

            for (const mode of ['revoked', 'deleted']) {
                await database.query(
                    "UPDATE collection_runs SET status='running',trigger='manual'",
                );
                await database.query(
                    "UPDATE devices SET enabled=false,status='disabled',approval_status='revoked',deleted_at=CASE WHEN $1='deleted' THEN CURRENT_TIMESTAMP ELSE NULL END",
                    [mode],
                );
                assert.equal(await state.succeed(run), true);
                assert.deepEqual(
                    (
                        await database.query(
                            'SELECT enabled,status,consecutive_failures FROM devices',
                        )
                    ).rows[0],
                    {
                        enabled: false,
                        status: 'disabled',
                        consecutive_failures: 4,
                    },
                );
            }
        });
    },
);

test(
    'event failure rolls back success and cancellation including device health',
    { skip: !process.env.NETKEEP_TEST_DATABASE_URL },
    async () => {
        await isolatedDatabase(async (database) => {
            const { run } = await seed(database);
            const state = new CollectionStateService(database);
            await database.query(
                "ALTER TABLE collection_run_events ADD CONSTRAINT example_event_failure CHECK (code NOT IN ('success','cancelled')) NOT VALID",
            );
            await assert.rejects(state.succeed(run), {
                message: 'database_operation_failed',
            });
            await assert.rejects(
                state.cancel(run, 'target_validation_failed'),
                { message: 'database_operation_failed' },
            );
            assert.deepEqual(
                (
                    await database.query(
                        'SELECT status,error_code,finished_at FROM collection_runs',
                    )
                ).rows[0],
                {
                    status: 'running',
                    error_code: 'example_previous',
                    finished_at: null,
                },
            );
            assert.deepEqual(
                (
                    await database.query(
                        'SELECT status,consecutive_failures FROM devices',
                    )
                ).rows[0],
                { status: 'failing', consecutive_failures: 4 },
            );
            await database.query(
                'ALTER TABLE collection_run_events DROP CONSTRAINT example_event_failure',
            );
            const outcomes = await Promise.all([
                state.cancel(run, 'target_validation_failed'),
                state.cancel(run, 'target_validation_failed'),
            ]);
            assert.equal(outcomes.filter(Boolean).length, 1);
            assert.deepEqual(
                (
                    await database.query(
                        'SELECT status,error_code FROM collection_runs',
                    )
                ).rows[0],
                { status: 'cancelled', error_code: 'target_validation_failed' },
            );
            assert.deepEqual(
                (
                    await database.query(
                        'SELECT code,level,context FROM collection_run_events',
                    )
                ).rows[0],
                {
                    code: 'cancelled',
                    level: 'warning',
                    context: { error_code: 'target_validation_failed' },
                },
            );
            await database.query("UPDATE collection_runs SET status='queued'");
            assert.equal(await state.cancel(run, 'example_cancelled'), false);
            await database.query(
                "UPDATE collection_runs SET status='dispatched'",
            );
            assert.equal(await state.cancel(run, 'example_cancelled'), true);
            await assert.rejects(state.cancel(run, 'fictional unsafe detail'), {
                message: 'collection_error_code_invalid',
            });
            await assert.rejects(state.succeed('0'), {
                message: 'collection_run_invalid',
            });
        });
    },
);
