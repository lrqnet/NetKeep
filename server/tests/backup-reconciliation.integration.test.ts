import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { execFile } from 'node:child_process';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { CollectionEventsService } from '../collections/collection-events.service.js';
import type { Database } from '../database/database.js';
import { Migrator } from '../database/migrator.js';
import { ApprovalFingerprint } from '../devices/approval-fingerprint.js';
import type { ApprovalIdentity } from '../devices/approval-fingerprint.js';
import { CredentialCipher } from '../security/credential-cipher.js';
import { CollectionRequestService } from '../collections/collection-request.service.js';
import { CollectionFailureService } from '../collections/collection-failure.service.js';
import { BackupReconciliationService } from '../backups/backup-reconciliation.service.js';
import type { GitVersion } from '../backups/git-history.js';
import { isolatedDatabase } from './helpers/database.js';

const options = { skip: !process.env.NETKEEP_TEST_DATABASE_URL };
const cipher = new CredentialCipher('f'.repeat(32));
async function seed(database: Database) {
    await new Migrator(database).run();
    const device = (
        await database.query<ApprovalIdentity & { id: string }>(
            "INSERT INTO devices (uuid,name,ip_address,oxidized_model,enabled,approval_status,status,consecutive_failures,approved_resolved_addresses) VALUES ($1,'Example Router','192.0.2.10','ios',true,'approved','failing',2,'[\"192.0.2.10\"]') RETURNING *",
            [randomUUID()],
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
    const version: GitVersion = {
        hash: 'b'.repeat(40),
        date: new Date().toISOString(),
        author: 'Example Tester',
        subject: 'Example snapshot',
    };
    const sync = { refreshHosts: async () => true };
    const requests = new CollectionRequestService(database, cipher, sync, {
        assertApprovedResolution: async () => ['192.0.2.10'],
    });
    const failures = new CollectionFailureService(database, requests, sync);

    return {
        device,
        run,
        version,
        service: (versions: () => Promise<GitVersion[]>) =>
            new BackupReconciliationService(database, failures, sync, {
                versions,
            }),
    };
}

async function previous(
    database: Database,
    deviceId: string,
    hash: string,
    runId: string | null = null,
) {
    await database.query(
        "INSERT INTO backup_runs (device_id,collection_run_id,status,started_at,git_commit) VALUES ($1,$2,'completed',(clock_timestamp() AT TIME ZONE 'UTC')-interval '1 day',$3)",
        [deviceId, runId, hash],
    );
}

test(
    'backup reconciliation atomically records changed recovery, terminal state and durable alerts once',
    options,
    async () => {
        await isolatedDatabase(async (database) => {
            const { device, run, version, service } = await seed(database);
            await previous(database, device.id, 'a'.repeat(40));
            let reads = 0;
            const reconciler = service(async () => {
                reads++;

                return [version];
            });
            const results = await Promise.all(
                Array.from({ length: 8 }, () =>
                    reconciler.reconcile(run.id, new Date()),
                ),
            );
            assert.equal(
                results.reduce((sum, result) => sum + result.created, 0),
                1,
            );
            assert.equal(reads, 1);
            const backup = (
                await database.query(
                    'SELECT status,changed,git_commit,metadata FROM backup_runs WHERE collection_run_id=$1',
                    [run.id],
                )
            ).rows[0]!;
            assert.equal(backup.status, 'completed');
            assert.equal(backup.changed, true);
            assert.equal(backup.git_commit, version.hash);
            assert.equal(backup.metadata.configuration_changed, true);
            assert.equal(
                (
                    await database.query(
                        'SELECT status FROM collection_runs WHERE id=$1',
                        [run.id],
                    )
                ).rows[0]!.status,
                'succeeded',
            );
            assert.deepEqual(
                (
                    await database.query(
                        'SELECT status,consecutive_failures,last_backup_at IS NOT NULL AS backed_up FROM devices',
                    )
                ).rows[0],
                { status: 'healthy', consecutive_failures: 0, backed_up: true },
            );
            const jobs = (
                await database.query(
                    'SELECT queue,payload,attempts,reserved_at FROM jobs ORDER BY id',
                )
            ).rows;
            assert.equal(jobs.length, 2);
            assert.ok(
                jobs.every(
                    (job) =>
                        job.queue === 'netkeep.alerts' &&
                        job.attempts === 0 &&
                        job.reserved_at === null,
                ),
            );
            assert.deepEqual(
                jobs.map((job) => JSON.parse(job.payload).event),
                ['recovery', 'change'],
            );
            assert.deepEqual(JSON.parse(jobs[1]!.payload), {
                version: 1,
                type: 'notification',
                event: 'change',
                messageKey: 'netkeep.alerts.device_changed',
                context: {
                    device_id: device.id,
                    device: 'Example Router',
                    git_commit: version.hash,
                },
            });
            assert.equal(
                (
                    await database.query(
                        "SELECT count(*) FROM collection_run_events WHERE code='success'",
                    )
                ).rows[0]!.count,
                '1',
            );
        });
    },
);

test(
    'unchanged collections reuse a previous commit without a change alert or copied commit metadata',
    options,
    async () => {
        await isolatedDatabase(async (database) => {
            const { device, run, version, service } = await seed(database);
            await database.query("UPDATE devices SET status='healthy'");
            await previous(database, device.id, version.hash);
            version.date = new Date(Date.now() - 86400000).toISOString();
            assert.deepEqual(
                await service(async () => [version]).reconcile(
                    run.id,
                    new Date(),
                ),
                { created: 1, failed: 0, recovered: 0 },
            );
            const backup = (
                await database.query(
                    'SELECT changed,metadata FROM backup_runs WHERE collection_run_id=$1',
                    [run.id],
                )
            ).rows[0]!;
            assert.equal(backup.changed, false);
            assert.deepEqual(backup.metadata, {
                engine_status: 'success',
                configuration_changed: false,
            });
            assert.equal(
                (await database.query('SELECT count(*) FROM jobs')).rows[0]!
                    .count,
                '0',
            );
        });
    },
);

test(
    'already linked backups complete without rereading Git or recreating notifications',
    options,
    async () => {
        await isolatedDatabase(async (database) => {
            const { device, run, version, service } = await seed(database);
            await previous(database, device.id, version.hash, run.id);
            assert.deepEqual(
                await service(async () => {
                    throw new Error('must_not_read');
                }).reconcile(run.id, new Date()),
                { created: 0, failed: 0, recovered: 0 },
            );
            assert.equal(
                (await database.query('SELECT status FROM collection_runs'))
                    .rows[0]!.status,
                'succeeded',
            );
            assert.equal(
                (await database.query('SELECT count(*) FROM jobs')).rows[0]!
                    .count,
                '0',
            );
        });
    },
);

for (const reason of ['missing', 'unavailable']) {
    test(
        `backup reconciliation handles ${reason} history through the bounded failure policy`,
        options,
        async () => {
            await isolatedDatabase(async (database) => {
                const { run, service } = await seed(database);
                const reconciler = service(async () => {
                    if (reason === 'unavailable') {
                        throw new Error('fictional-sensitive-path');
                    }

                    return [];
                });

                if (reason === 'missing') {
                    assert.deepEqual(
                        await reconciler.reconcile(run.id, new Date(), false),
                        { created: 0, failed: 0, recovered: 0 },
                    );
                    assert.equal(
                        (
                            await database.query(
                                'SELECT status FROM collection_runs',
                            )
                        ).rows[0]!.status,
                        'running',
                    );
                }

                assert.deepEqual(
                    await reconciler.reconcile(run.id, new Date()),
                    { created: 0, failed: 1, recovered: 0 },
                );
                assert.equal(
                    (
                        await database.query(
                            'SELECT error_code FROM collection_runs WHERE id=$1',
                            [run.id],
                        )
                    ).rows[0]!.error_code,
                    reason === 'missing'
                        ? 'configuration_not_persisted'
                        : 'configuration_history_unavailable',
                );
                assert.equal(
                    (
                        await database.query(
                            'SELECT count(*) FROM collection_runs WHERE parent_id=$1',
                            [run.id],
                        )
                    ).rows[0]!.count,
                    '1',
                );
                assert.equal(
                    (await database.query('SELECT count(*) FROM backup_runs'))
                        .rows[0]!.count,
                    '0',
                );
            });
        },
    );
}

test(
    'outbox failure rolls back backup, success, device health and events',
    options,
    async () => {
        await isolatedDatabase(async (database) => {
            const { run, version, service } = await seed(database);
            await database.query(
                "ALTER TABLE jobs ADD CONSTRAINT reject_alert CHECK (queue <> 'netkeep.alerts')",
            );
            await assert.rejects(
                service(async () => [version]).reconcile(run.id, new Date()),
                { message: 'database_operation_failed', code: '23514' },
            );
            assert.equal(
                (await database.query('SELECT count(*) FROM backup_runs'))
                    .rows[0]!.count,
                '0',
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
                (await database.query('SELECT status FROM collection_runs'))
                    .rows[0]!.status,
                'running',
            );
            assert.deepEqual(
                (
                    await database.query(
                        'SELECT status,consecutive_failures,last_backup_at FROM devices',
                    )
                ).rows[0],
                {
                    status: 'failing',
                    consecutive_failures: 2,
                    last_backup_at: null,
                },
            );
        });
    },
);

test(
    'diagnostic, revoked, deleted and stale results cannot publish backup success',
    options,
    async () => {
        await isolatedDatabase(async (database) => {
            const { run, service } = await seed(database);
            const reconciler = service(async () => {
                throw new Error('must_not_read');
            });
            const empty = { created: 0, failed: 0, recovered: 0 };
            assert.deepEqual(
                await reconciler.reconcile(run.id, new Date(0)),
                empty,
            );
            await database.query(
                "UPDATE collection_runs SET trigger='diagnostic'",
            );
            assert.deepEqual(
                await reconciler.reconcile(run.id, new Date()),
                empty,
            );
            await database.query("UPDATE collection_runs SET trigger='manual'");
            await database.query(
                "UPDATE devices SET enabled=false,approval_status='revoked'",
            );
            assert.deepEqual(
                await reconciler.reconcile(run.id, new Date()),
                empty,
            );
            await database.query(
                "UPDATE devices SET enabled=true,approval_status='approved',deleted_at=clock_timestamp() AT TIME ZONE 'UTC'",
            );
            assert.deepEqual(
                await reconciler.reconcile(run.id, new Date()),
                empty,
            );
            assert.equal(
                (await database.query('SELECT count(*) FROM backup_runs'))
                    .rows[0]!.count,
                '0',
            );
        });
    },
);

test(
    'backup CLI reconciles persisted storage events against real Git without PHP',
    options,
    async () => {
        await isolatedDatabase(async (database) => {
            const { device, run } = await seed(database);
            const root = await mkdtemp(
                join(tmpdir(), 'netkeep-reconcile-test-'),
            );
            const execute = promisify(execFile);
            const schema = (
                await database.query<{ name: string }>(
                    'SELECT current_schema() AS name',
                )
            ).rows[0]!.name;
            assert.match(schema, /^test_[a-f0-9]+$/u);
            const connection = new URL(process.env.NETKEEP_TEST_DATABASE_URL!);
            const environment = {
                PATH: process.env.PATH,
                APP_KEY: 'f'.repeat(32),
                DB_HOST: connection.hostname,
                DB_PORT: connection.port,
                DB_DATABASE: connection.pathname.slice(1),
                DB_USERNAME: decodeURIComponent(connection.username),
                DB_PASSWORD: decodeURIComponent(connection.password),
                PGOPTIONS: `-c search_path=${schema}`,
                OXIDIZED_GIT_PATH: root,
            };

            try {
                const uuid = (
                    await database.query(
                        'SELECT uuid FROM devices WHERE id=$1',
                        [device.id],
                    )
                ).rows[0]!.uuid;
                const git = async (...args: string[]) =>
                    execute(
                        'git',
                        [
                            '-c',
                            'user.name=Example Tester',
                            '-c',
                            'user.email=tester@example.test',
                            '-C',
                            root,
                            ...args,
                        ],
                        {
                            env: {
                                PATH: process.env.PATH,
                                GIT_CONFIG_GLOBAL: '/dev/null',
                                GIT_CONFIG_NOSYSTEM: '1',
                            },
                        },
                    );
                await git('init', '--initial-branch=main');
                await mkdir(join(root, 'default'));
                await writeFile(
                    join(root, 'default', uuid),
                    'hostname example-router\n',
                );
                await git('add', '.');
                await git('commit', '-m', 'Example snapshot');
                await new CollectionEventsService(database).record(
                    run.id,
                    'configuration_stored',
                    { source: 'oxidized' },
                );
                const cli = fileURLToPath(
                    new URL('../cli.js', import.meta.url),
                );
                const first = await execute(
                    process.execPath,
                    [cli, 'backups:reconcile'],
                    { env: environment },
                );
                assert.equal(first.stderr, '');
                assert.deepEqual(JSON.parse(first.stdout), {
                    created: 1,
                    failed: 0,
                    recovered: 1,
                });
                assert.equal(
                    (await database.query('SELECT git_commit FROM backup_runs'))
                        .rows[0]!.git_commit,
                    (await git('rev-parse', 'HEAD')).stdout.trim(),
                );
                const repeated = await execute(
                    process.execPath,
                    [cli, 'backups:reconcile'],
                    { env: environment },
                );
                assert.deepEqual(JSON.parse(repeated.stdout), {
                    created: 0,
                    failed: 0,
                    recovered: 0,
                });
                assert.equal(
                    (await database.query('SELECT count(*) FROM jobs')).rows[0]!
                        .count,
                    '1',
                );
                await database.query(
                    "INSERT INTO collection_runs (uuid,device_id,trigger,status,scheduled_for,started_at,created_at) VALUES ($1,$2,'scheduled','running',clock_timestamp() AT TIME ZONE 'UTC',(clock_timestamp() AT TIME ZONE 'UTC')-interval '2 minutes',clock_timestamp() AT TIME ZONE 'UTC')",
                    [randomUUID(), device.id],
                );
                let unavailable = false;
                const collector = createServer((_request, response) => {
                    response.writeHead(unavailable ? 503 : 200, {
                        'Content-Type': 'application/json',
                    });
                    response.end(
                        JSON.stringify([
                            {
                                name: uuid,
                                last: {
                                    status: 'unchanged',
                                    end: new Date().toISOString(),
                                },
                            },
                        ]),
                    );
                });
                collector.listen(0, '127.0.0.1');
                await once(collector, 'listening');

                try {
                    const address = collector.address();
                    assert.ok(address && typeof address !== 'string');
                    const pollingEnvironment = {
                        ...environment,
                        OXIDIZED_URL: `http://127.0.0.1:${address.port}`,
                    };
                    const polled = await execute(
                        process.execPath,
                        [cli, 'backups:poll'],
                        { env: pollingEnvironment },
                    );
                    assert.deepEqual(JSON.parse(polled.stdout), {
                        available: true,
                        created: 1,
                        failed: 0,
                        recovered: 0,
                    });
                    unavailable = true;
                    const missingEngine = await execute(
                        process.execPath,
                        [cli, 'backups:poll'],
                        { env: pollingEnvironment },
                    );
                    assert.deepEqual(JSON.parse(missingEngine.stdout), {
                        available: false,
                        created: 0,
                        failed: 0,
                        recovered: 0,
                    });
                    assert.equal(
                        (await database.query('SELECT count(*) FROM jobs'))
                            .rows[0]!.count,
                        '1',
                    );
                } finally {
                    collector.close();
                    await once(collector, 'close');
                }

                await assert.rejects(
                    execute(process.execPath, [cli, 'backups:reconcile'], {
                        env: { ...environment, APP_KEY: 'invalid' },
                    }),
                    { code: 1, stderr: 'backup_reconciliation_failed\n' },
                );
            } finally {
                await rm(root, { recursive: true, force: true });
            }
        });
    },
);
