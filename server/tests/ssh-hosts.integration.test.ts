import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { Migrator } from '../database/migrator.js';
import { SshHostsModel } from '../models/ssh-hosts.model.js';
import { isolatedDatabase } from './helpers/database.js';

test(
    'SSH trust excludes disabled, unapproved, deleted and non-SSH devices',
    { skip: !process.env.NETKEEP_TEST_DATABASE_URL },
    async () => {
        await isolatedDatabase(async (database) => {
            await new Migrator(database).run();

            for (const [enabled, approval, transport, deleted, key] of [
                [
                    true,
                    'approved',
                    'ssh',
                    false,
                    'example ssh-ed25519 ZmljdGlvbmFs',
                ],
                [
                    false,
                    'approved',
                    'ssh',
                    false,
                    'example ssh-ed25519 ZmljdGlvbmFs',
                ],
                [
                    true,
                    'pending',
                    'ssh',
                    false,
                    'example ssh-ed25519 ZmljdGlvbmFs',
                ],
                [
                    true,
                    'approved',
                    'telnet',
                    false,
                    'example ssh-ed25519 ZmljdGlvbmFs',
                ],
                [
                    true,
                    'approved',
                    'ssh',
                    true,
                    'example ssh-ed25519 ZmljdGlvbmFs',
                ],
                [true, 'approved', 'ssh', false, null],
            ]) {
                await database.query(
                    "INSERT INTO devices (uuid,name,ip_address,oxidized_model,enabled,approval_status,transport,deleted_at,ssh_host_key,approved_resolved_addresses) VALUES ($1,'Example Router','192.0.2.1','example',$2,$3,$4,CASE WHEN $5 THEN CURRENT_TIMESTAMP ELSE NULL END,$6,$7)",
                    [
                        randomUUID(),
                        enabled,
                        approval,
                        transport,
                        deleted,
                        key,
                        JSON.stringify(['192.0.2.1']),
                    ],
                );
            }

            const hosts = await new SshHostsModel(database).approved();
            assert.equal(hosts.length, 1);
            assert.equal(hosts[0]!.port, 22);
            assert.deepEqual(hosts[0]!.approved_resolved_addresses, [
                '192.0.2.1',
            ]);
            assert.equal(Object.hasOwn(hosts[0]!, 'password_override'), false);
        });
    },
);
