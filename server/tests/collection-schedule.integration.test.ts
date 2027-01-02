import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { DatabaseError } from '../database/database.js';
import type { Database } from '../database/database.js';
import { Migrator } from '../database/migrator.js';
import { ApprovalFingerprint } from '../devices/approval-fingerprint.js';
import type { ApprovalIdentity } from '../devices/approval-fingerprint.js';
import { CredentialCipher } from '../security/credential-cipher.js';
import { CollectionRequestService } from '../collections/collection-request.service.js';
import { CollectionScheduleService } from '../collections/collection-schedule.service.js';
import { isolatedDatabase } from './helpers/database.js';

const cipher = new CredentialCipher('f'.repeat(32));
const options = { skip: !process.env.NETKEEP_TEST_DATABASE_URL };
async function seed(database: Database) {
    await new Migrator(database).run();
    const device = (
        await database.query<ApprovalIdentity & { id: string }>(
            "INSERT INTO devices (uuid,name,ip_address,oxidized_model,enabled,approval_status,approved_resolved_addresses,backup_interval) VALUES ($1,'Example Router','192.0.2.10','ios',true,'approved','[\"192.0.2.10\"]',3600) RETURNING *",
            [randomUUID()],
        )
    ).rows[0]!;
    await database.query('UPDATE devices SET approval_fingerprint=$1', [
        new ApprovalFingerprint(cipher).calculate(device),
    ]);

    return device.id;
}

test(
    'scheduled requests advance due dates atomically and only once across concurrent ticks',
    options,
    async () => {
        await isolatedDatabase(async (database) => {
            const id = await seed(database);
            const sync = { refreshHosts: async () => true };
            const requests = new CollectionRequestService(
                database,
                cipher,
                sync,
                { assertApprovedResolution: async () => ['192.0.2.10'] },
            );
            const service = new CollectionScheduleService(
                database,
                requests,
                sync,
            );
            assert.equal(
                (
                    await Promise.all(
                        Array.from({ length: 8 }, () => service.scheduleDue()),
                    )
                ).reduce((a, b) => a + b, 0),
                1,
            );
            const stored = (
                await database.query(
                    "SELECT extract(epoch FROM ((next_collection_at AT TIME ZONE 'UTC')-clock_timestamp()))::float8 AS delay FROM devices WHERE id=$1",
                    [id],
                )
            ).rows[0]!;
            assert.ok(stored.delay >= 3595 && stored.delay <= 3961);
            assert.equal(
                (await database.query('SELECT count(*) FROM collection_runs'))
                    .rows[0]!.count,
                '1',
            );
            await database.query('UPDATE devices SET next_collection_at=NULL');
            assert.equal(await service.scheduleDue(), 1);
            assert.equal(
                (await database.query('SELECT count(*) FROM collection_runs'))
                    .rows[0]!.count,
                '1',
            );
            assert.equal(
                (
                    await database.query(
                        'SELECT count(*) FROM collection_run_events',
                    )
                ).rows[0]!.count,
                '1',
            );
        });
    },
);

test(
    'scheduler commits security invalidation before synchronization without advancing dates',
    options,
    async () => {
        await isolatedDatabase(async (database) => {
            await seed(database);
            let refreshes = 0;
            const sync = {
                refreshHosts: async () => {
                    refreshes++;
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
                        throw new Error('target_changed');
                    },
                },
            );
            assert.equal(
                await new CollectionScheduleService(
                    database,
                    requests,
                    sync,
                ).scheduleDue(),
                0,
            );
            assert.equal(refreshes, 1);
            assert.equal(
                (await database.query('SELECT next_collection_at FROM devices'))
                    .rows[0]!.next_collection_at,
                null,
            );
            assert.equal(
                (await database.query('SELECT count(*) FROM collection_runs'))
                    .rows[0]!.count,
                '0',
            );
        });
    },
);

test(
    'scheduler rolls back queued runs and events if advancing the schedule fails',
    options,
    async () => {
        await isolatedDatabase(async (database) => {
            await seed(database);
            await database.query(
                'ALTER TABLE devices ADD CONSTRAINT reject_schedule CHECK (next_collection_at IS NULL)',
            );
            const sync = { refreshHosts: async () => true };
            const requests = new CollectionRequestService(
                database,
                cipher,
                sync,
                { assertApprovedResolution: async () => ['192.0.2.10'] },
            );
            await assert.rejects(
                new CollectionScheduleService(
                    database,
                    requests,
                    sync,
                ).scheduleDue(),
                (error: unknown) =>
                    error instanceof DatabaseError && error.code === '23514',
            );
            assert.equal(
                (await database.query('SELECT count(*) FROM collection_runs'))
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
                (await database.query('SELECT next_collection_at FROM devices'))
                    .rows[0]!.next_collection_at,
                null,
            );
        });
    },
);
