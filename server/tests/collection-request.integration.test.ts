import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import type { Database } from '../database/database.js';
import { Migrator } from '../database/migrator.js';
import { CollectionRequestService } from '../collections/collection-request.service.js';
import { ApprovalFingerprint } from '../devices/approval-fingerprint.js';
import type { ApprovalIdentity } from '../devices/approval-fingerprint.js';
import { CredentialCipher } from '../security/credential-cipher.js';
import { UsersModel } from '../models/users.model.js';
import { isolatedDatabase } from './helpers/database.js';

const cipher = new CredentialCipher('f'.repeat(32));
const targets = { assertApprovedResolution: async () => ['192.0.2.10'] };
const options = { skip: !process.env.NETKEEP_TEST_DATABASE_URL };

async function seed(database: Database) {
    await new Migrator(database).run();
    await database.query(
        "INSERT INTO users (name,email,password,role) VALUES ('Example Admin','admin@example.test','fictional-hash','administrator'),('Example Operator','operator@example.test','fictional-hash','operator')",
    );
    const users = new UsersModel(database);
    const admin = (await users.findByEmail('admin@example.test'))!;
    const operator = (await users.findByEmail('operator@example.test'))!;
    const device = (
        await database.query<ApprovalIdentity & { id: string }>(
            "INSERT INTO devices (uuid,name,ip_address,oxidized_model,enabled,approval_status,approved_resolved_addresses) VALUES ($1,'Example Router','192.0.2.10','ios',true,'approved','[\"192.0.2.10\"]') RETURNING *",
            [randomUUID()],
        )
    ).rows[0]!;
    await database.query('UPDATE devices SET approval_fingerprint=$1', [
        new ApprovalFingerprint(cipher).calculate(device),
    ]);

    return { device, admin, operator };
}

test(
    'manual collection requests serialize duplicates, enforce cooldown and revalidate actor permissions',
    options,
    async () => {
        await isolatedDatabase(async (database) => {
            const { device, admin, operator } = await seed(database);
            const service = new CollectionRequestService(
                database,
                cipher,
                { refreshHosts: async () => true },
                targets,
                300,
            );
            const results = await Promise.all(
                Array.from({ length: 8 }, () =>
                    service.request(device.id, 'manual', { actor: operator }),
                ),
            );
            assert.equal(
                results.filter(
                    (result) => 'created' in result && result.created,
                ).length,
                1,
            );
            const first = results[0]!;
            assert.ok('run' in first);
            assert.equal(first.run.priority, 100);
            assert.equal(first.run.status, 'queued');
            assert.equal(
                (await database.query('SELECT id FROM collection_runs'))
                    .rowCount,
                1,
            );
            assert.equal(
                (
                    await database.query(
                        "SELECT id FROM collection_run_events WHERE code='queued'",
                    )
                ).rowCount,
                1,
            );
            assert.equal(
                (
                    await database.query(
                        'SELECT requested_by FROM collection_runs',
                    )
                ).rows[0]!.requested_by,
                operator.id,
            );
            assert.deepEqual(
                await service.request(device.id, 'diagnostic', {
                    actor: admin,
                    rejectActive: true,
                }),
                { error: 'collection_active' },
            );
            assert.deepEqual(
                await service.request(device.id, 'manual', {
                    actor: operator,
                    force: true,
                }),
                { error: 'forbidden' },
            );
            assert.deepEqual(await service.request(device.id, 'manual'), {
                error: 'forbidden',
            });
            await database.query(
                "UPDATE collection_runs SET status='succeeded'",
            );
            const cooling = await service.request(device.id, 'manual', {
                actor: operator,
            });
            assert.ok(
                'error' in cooling &&
                    cooling.error === 'collection_cooldown' &&
                    cooling.until,
            );
            assert.ok(Date.parse(cooling.until) > Date.now());
            const forced = await service.request(device.id, 'manual', {
                actor: admin,
                force: true,
            });
            assert.ok('run' in forced && forced.created);
            await database.query("UPDATE users SET role='viewer' WHERE id=$1", [
                operator.id,
            ]);
            assert.deepEqual(
                await service.request(device.id, 'manual', { actor: operator }),
                { error: 'forbidden' },
            );
        });
    },
);

test(
    'request safety invalidation commits before trust synchronization and rejects changed DNS',
    options,
    async () => {
        await isolatedDatabase(async (database) => {
            const { device, operator } = await seed(database);
            let syncs = 0;
            let checks = 0;
            const service = new CollectionRequestService(
                database,
                cipher,
                {
                    refreshHosts: async () => {
                        syncs++;
                        assert.equal(
                            (
                                await database.query(
                                    'SELECT enabled FROM devices',
                                )
                            ).rows[0]!.enabled,
                            false,
                        );

                        return false;
                    },
                },
                {
                    assertApprovedResolution: async (target, addresses) => {
                        checks++;
                        assert.equal(target, '192.0.2.10');
                        assert.deepEqual(addresses, ['192.0.2.10']);

                        throw new Error('fictional-sensitive-DNS-error');
                    },
                },
            );
            assert.deepEqual(
                await service.request(device.id, 'manual', { actor: operator }),
                { error: 'target_validation_failed', invalidated: true },
            );
            assert.equal(syncs, 1);
            assert.equal(checks, 1);
            assert.deepEqual(
                (
                    await database.query(
                        'SELECT enabled,approval_status,approval_fingerprint,approved_resolved_addresses FROM devices',
                    )
                ).rows[0],
                {
                    enabled: false,
                    approval_status: 'pending',
                    approval_fingerprint: null,
                    approved_resolved_addresses: null,
                },
            );
            assert.equal(
                (await database.query('SELECT id FROM collection_runs'))
                    .rowCount,
                0,
            );
            assert.ok(
                !JSON.stringify(
                    (await database.query('SELECT metadata FROM audit_events'))
                        .rows,
                ).includes('fictional-sensitive'),
            );
            assert.deepEqual(
                await service.request(device.id, 'manual', { actor: operator }),
                { error: 'collection_requires_approval' },
            );
            await database.query(
                "UPDATE devices SET enabled=true,approval_status='approved',approval_fingerprint='example-stale'",
            );
            assert.deepEqual(await service.request(device.id, 'scheduled'), {
                error: 'collection_approval_invalidated',
                invalidated: true,
            });
            assert.equal(checks, 1);
            assert.equal(syncs, 2);
            assert.equal(
                (
                    await database.query(
                        "SELECT id FROM audit_events WHERE action='device.approval_invalidated'",
                    )
                ).rowCount,
                2,
            );
        });
    },
);

test(
    'future retries preserve parent linkage and events while diagnostics use elevated priority',
    options,
    async () => {
        await isolatedDatabase(async (database) => {
            const { device, admin } = await seed(database);
            const service = new CollectionRequestService(
                database,
                cipher,
                { refreshHosts: async () => true },
                targets,
            );
            const parent = await service.request(device.id, 'scheduled');
            assert.ok('run' in parent);
            await database.query("UPDATE collection_runs SET status='failed'");
            assert.deepEqual(
                await service.request(device.id, 'retry', {
                    parentId: '999999',
                    attempt: 2,
                }),
                { error: 'parent_invalid' },
            );
            assert.deepEqual(
                await service.request(device.id, 'retry', {
                    parentId: parent.run.id,
                    attempt: 3,
                }),
                { error: 'parent_invalid' },
            );
            const retry = await service.request(device.id, 'retry', {
                parentId: parent.run.id,
                attempt: 2,
                scheduledFor: new Date(Date.now() + 60000),
            });
            assert.ok('run' in retry);
            assert.equal(retry.run.status, 'cooldown');
            assert.equal(retry.run.priority, 0);
            assert.equal(retry.run.attempt, 2);
            assert.deepEqual(
                (
                    await database.query(
                        'SELECT parent_id,requested_by FROM collection_runs WHERE id=$1',
                        [retry.run.id],
                    )
                ).rows[0],
                { parent_id: parent.run.id, requested_by: null },
            );
            const event = (
                await database.query(
                    "SELECT context FROM collection_run_events WHERE collection_run_id=$1 AND code='retry_scheduled'",
                    [parent.run.id],
                )
            ).rows[0]!;
            assert.equal(event.context.retry_uuid, retry.run.uuid);
            await database.query("UPDATE collection_runs SET status='failed'");
            const diagnostic = await service.request(device.id, 'diagnostic', {
                actor: admin,
            });
            assert.ok('run' in diagnostic);
            assert.equal(diagnostic.run.priority, 200);
        });
    },
);

test(
    'event failures roll back queued requests and cooldown; audit failure rolls back safety invalidation',
    options,
    async () => {
        await isolatedDatabase(async (database) => {
            const { device, operator } = await seed(database);
            let syncs = 0;
            const service = new CollectionRequestService(
                database,
                cipher,
                {
                    refreshHosts: async () => {
                        syncs++;

                        return true;
                    },
                },
                targets,
            );
            await database.query(
                "ALTER TABLE collection_run_events ADD CONSTRAINT example_request_event CHECK (code <> 'queued') NOT VALID",
            );
            await assert.rejects(
                service.request(device.id, 'manual', { actor: operator }),
                { message: 'database_operation_failed', code: '23514' },
            );
            assert.equal(
                (await database.query('SELECT id FROM collection_runs'))
                    .rowCount,
                0,
            );
            assert.equal(
                (
                    await database.query(
                        'SELECT manual_cooldown_until FROM devices',
                    )
                ).rows[0]!.manual_cooldown_until,
                null,
            );
            await database.query(
                "ALTER TABLE audit_events ADD CONSTRAINT example_safety_audit CHECK (action <> 'device.approval_invalidated') NOT VALID",
            );
            await database.query(
                "UPDATE devices SET approval_fingerprint='example-stale'",
            );
            await assert.rejects(
                service.request(device.id, 'manual', { actor: operator }),
                { message: 'database_operation_failed', code: '23514' },
            );
            assert.equal(
                (await database.query('SELECT enabled FROM devices')).rows[0]!
                    .enabled,
                true,
            );
            assert.equal(syncs, 0);
            assert.throws(
                () =>
                    new CollectionRequestService(
                        database,
                        cipher,
                        { refreshHosts: async () => true },
                        targets,
                        -1,
                    ),
                { message: 'collection_cooldown_invalid' },
            );
        });
    },
);
