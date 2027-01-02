import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { CredentialSyncService } from '../credentials/credential-sync.service.js';
import { CredentialCipher } from '../security/credential-cipher.js';
import { Migrator } from '../database/migrator.js';
import { isolatedDatabase } from './helpers/database.js';

test(
    'credential synchronization reads current secrets and removes deleted profiles before reloading',
    { skip: !process.env.NETKEEP_TEST_DATABASE_URL },
    async () => {
        await isolatedDatabase(async (database) => {
            await new Migrator(database).run();
            const directory = await mkdtemp(
                join(tmpdir(), 'netkeep-sync-test-'),
            );
            const cipher = new CredentialCipher('f'.repeat(32));
            const calls: string[] = [];
            const materializer = {
                sync: async (
                    id: string,
                    key: string | null,
                    passphrase: string | null,
                ) => {
                    assert.equal(key, 'fictional-private-key');
                    assert.equal(passphrase, 'fictional-passphrase');
                    calls.push(`sync:${id}`);
                },
                remove: async (id: string) => {
                    calls.push(`remove:${id}`);
                },
            };
            const collector = {
                reload: async () => {
                    calls.push('reload');

                    return true;
                },
            };
            const sync = new CredentialSyncService(
                database,
                cipher,
                directory,
                materializer,
                collector,
            );

            try {
                const profile = (
                    await database.query(
                        "INSERT INTO credential_profiles (name,private_key,private_key_passphrase) VALUES ('Example Profile',$1,$2) RETURNING id",
                        [
                            cipher.encrypt('fictional-private-key'),
                            cipher.encrypt('fictional-passphrase'),
                        ],
                    )
                ).rows[0]!;
                assert.equal(await sync.synchronize(profile.id), true);
                assert.deepEqual(calls, [`sync:${profile.id}`, 'reload']);
                assert.equal(
                    await readFile(join(directory, '.ssh/known_hosts'), 'utf8'),
                    '',
                );
                calls.length = 0;
                assert.equal(await sync.refreshHosts(), true);
                assert.deepEqual(calls, ['reload']);
                await database.query(
                    'DELETE FROM credential_profiles WHERE id=$1',
                    [profile.id],
                );
                calls.length = 0;
                assert.equal(await sync.synchronize(profile.id), true);
                assert.deepEqual(calls, [`remove:${profile.id}`, 'reload']);
                const failed = new CredentialSyncService(
                    database,
                    cipher,
                    directory,
                    {
                        ...materializer,
                        remove: async () => {
                            throw new Error('fictional-sensitive-detail');
                        },
                    },
                    collector,
                );
                calls.length = 0;
                assert.equal(await failed.synchronize(profile.id), false);
                assert.deepEqual(calls, []);
                const unavailable = new CredentialSyncService(
                    database,
                    cipher,
                    directory,
                    materializer,
                    { reload: async () => false },
                );
                assert.equal(await unavailable.synchronize(profile.id), false);
            } finally {
                await rm(directory, { recursive: true, force: true });
            }
        });
    },
);

test(
    'credential synchronization holds the shared lock through filesystem and collector work',
    { skip: !process.env.NETKEEP_TEST_DATABASE_URL },
    async () => {
        await isolatedDatabase(async (database) => {
            await new Migrator(database).run();
            const directory = await mkdtemp(
                join(tmpdir(), 'netkeep-sync-lock-test-'),
            );
            let enter!: () => void;
            let unblock!: () => void;
            const entered = new Promise<void>((resolve) => {
                enter = resolve;
            });
            const release = new Promise<void>((resolve) => {
                unblock = resolve;
            });
            const sync = new CredentialSyncService(
                database,
                new CredentialCipher('f'.repeat(32)),
                directory,
                {
                    sync: async () => undefined,
                    remove: async () => {
                        enter();
                        await release;
                    },
                },
                { reload: async () => true },
            );
            const operation = sync.synchronize('123');

            try {
                await entered;
                const locked = await database.transaction(
                    async (client) =>
                        (
                            await client.query(
                                "SELECT pg_try_advisory_xact_lock(hashtext('netkeep.credentials.sync')) AS acquired",
                            )
                        ).rows[0]!.acquired as boolean,
                );
                assert.equal(locked, false);
            } finally {
                unblock();
                assert.equal(await operation, true);
                await rm(directory, { recursive: true, force: true });
            }

            const available = await database.transaction(
                async (client) =>
                    (
                        await client.query(
                            "SELECT true AS acquired, pg_advisory_xact_lock(hashtext('netkeep.credentials.sync'))",
                        )
                    ).rows[0]!.acquired as boolean,
            );
            assert.equal(available, true);
        });
    },
);
