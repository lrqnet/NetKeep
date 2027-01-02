import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { Migrator } from '../database/migrator.js';
import { ApprovalFingerprint } from '../devices/approval-fingerprint.js';
import type { ApprovalIdentity } from '../devices/approval-fingerprint.js';
import { CredentialCipher } from '../security/credential-cipher.js';
import { CollectionDispatchService } from '../collections/collection-dispatch.service.js';
import { CollectionRequestService } from '../collections/collection-request.service.js';
import { CollectionFailureService } from '../collections/collection-failure.service.js';
import { isolatedDatabase } from './helpers/database.js';

const options = { skip: !process.env.NETKEEP_TEST_DATABASE_URL };
const cipher = new CredentialCipher('f'.repeat(32));

for (const scenario of [
    'accepted',
    'rejected',
    'changed-key',
    'changed-target',
    'diagnostic',
]) {
    test(
        `dispatch ${scenario} preserves collection safety and transaction boundaries`,
        options,
        async () => {
            await isolatedDatabase(async (database) => {
                await new Migrator(database).run();
                const node = randomUUID();
                const device = (
                    await database.query<ApprovalIdentity & { id: string }>(
                        `INSERT INTO devices (uuid,name,ip_address,oxidized_model,enabled,approval_status,status,approved_resolved_addresses,ssh_host_key_fingerprint)
                 VALUES ($1,'Example Router','192.0.2.10','ios',true,'approved','healthy','["192.0.2.10"]','SHA256:example') RETURNING *`,
                        [node],
                    )
                ).rows[0]!;
                await database.query(
                    'UPDATE devices SET approval_fingerprint=$1',
                    [new ApprovalFingerprint(cipher).calculate(device)],
                );
                const run = (
                    await database.query<{ id: string }>(
                        "INSERT INTO collection_runs (uuid,device_id,trigger,status,scheduled_for) VALUES ($1,$2,$3,'dispatched',CURRENT_TIMESTAMP) RETURNING id",
                        [
                            randomUUID(),
                            device.id,
                            scenario === 'diagnostic' ? 'diagnostic' : 'manual',
                        ],
                    )
                ).rows[0]!;
                let refreshes = 0;
                let calls = 0;
                const sync = {
                    refreshHosts: async () => {
                        refreshes++;
                        assert.equal(
                            (
                                await database.query(
                                    'SELECT enabled FROM devices',
                                )
                            ).rows[0]!.enabled,
                            false,
                        );

                        return true;
                    },
                };
                const targets = {
                    assertApprovedResolution: async () => {
                        if (scenario === 'changed-target') {
                            throw new Error('target_changed');
                        }

                        return ['192.0.2.10'];
                    },
                };
                const failures = new CollectionFailureService(
                    database,
                    new CollectionRequestService(
                        database,
                        cipher,
                        sync,
                        targets,
                    ),
                    sync,
                );
                const service = new CollectionDispatchService(
                    database,
                    cipher,
                    failures,
                    sync,
                    {
                        collect: async (uuid) => {
                            calls++;
                            assert.equal(uuid, node);
                            const stored = (
                                await database.query(
                                    'SELECT status,engine_reference FROM collection_runs WHERE id=$1',
                                    [run.id],
                                )
                            ).rows[0]!;
                            assert.equal(stored.status, 'running');
                            assert.equal(stored.engine_reference, node);

                            return scenario !== 'rejected';
                        },
                    },
                    targets,
                    {
                        scan: async (address) => {
                            assert.equal(address, '192.0.2.10');

                            return {
                                fingerprint:
                                    scenario === 'changed-key'
                                        ? 'SHA256:other'
                                        : 'SHA256:example',
                                keys: '',
                            };
                        },
                    },
                );
                const results = await Promise.all(
                    Array.from({ length: 4 }, () => service.dispatch(run.id)),
                );
                assert.equal(
                    results.filter(Boolean).length,
                    scenario === 'accepted' ? 1 : 0,
                );
                assert.equal(
                    calls,
                    ['accepted', 'rejected'].includes(scenario) ? 1 : 0,
                );
                assert.equal(
                    refreshes,
                    scenario.startsWith('changed-') ? 1 : 0,
                );
                const stored = (
                    await database.query(
                        'SELECT status,error_code FROM collection_runs WHERE id=$1',
                        [run.id],
                    )
                ).rows[0]!;
                assert.equal(
                    stored.status,
                    scenario === 'accepted'
                        ? 'running'
                        : scenario === 'rejected'
                          ? 'failed'
                          : scenario === 'diagnostic'
                            ? 'dispatched'
                            : 'cancelled',
                );
                const retries = await database.query(
                    'SELECT id FROM collection_runs WHERE parent_id=$1',
                    [run.id],
                );
                assert.equal(retries.rowCount, scenario === 'rejected' ? 1 : 0);

                if (scenario === 'changed-key') {
                    assert.equal(stored.error_code, 'ssh_host_key_changed');
                    assert.equal(
                        (
                            await database.query(
                                'SELECT approval_status FROM devices',
                            )
                        ).rows[0]!.approval_status,
                        'host_key_changed',
                    );
                }
            });
        },
    );
}
