import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Migrator } from '../database/migrator.js';
import { UsersModel } from '../models/users.model.js';
import { PasskeyRegistrationService } from '../auth/passkey-registration.service.js';
import { isolatedDatabase } from './helpers/database.js';
import { passkeyFixture } from './helpers/passkey-fixture.js';

test(
    'registration consumes challenges, rejects duplicates and stale identities, and rolls back on audit failure',
    { skip: !process.env.NETKEEP_TEST_DATABASE_URL },
    async () => {
        await isolatedDatabase(async (database) => {
            await new Migrator(database).run();
            await database.query(
                "INSERT INTO users (name, email, password, role) VALUES ('Example Owner', 'owner@example.test', 'fictional-hash', 'owner')",
            );
            const user = await new UsersModel(database).findByEmail(
                'owner@example.test',
            );
            assert.ok(user);
            const service = new PasskeyRegistrationService(
                database,
                'fictional-handle-secret',
            );
            const context = { ip: '127.0.0.1', userAgent: 'Example Test' };
            const fixture = passkeyFixture('ES256');
            const issue = async () => {
                fixture.expected.challenge = (
                    await service.options(
                        'fictional-session',
                        fixture.expected.origin,
                        user,
                    )
                ).challenge;
            };
            const register = (credential = fixture.registration()) =>
                service.register(
                    'fictional-session',
                    fixture.expected.origin,
                    user,
                    'Example Key',
                    credential,
                    context,
                );
            await issue();
            assert.equal(await register(fixture.registration(65)), null);
            assert.equal(await register(), null);
            await issue();
            const concurrent = await Promise.all([register(), register()]);
            assert.equal(concurrent.filter(Boolean).length, 1);
            await issue();
            assert.equal(await register(), null);
            await database.query('DELETE FROM passkeys');
            await issue();
            const changedSecret = new PasskeyRegistrationService(
                database,
                'fictional-rotated-secret',
            );
            assert.equal(
                await changedSecret.register(
                    'fictional-session',
                    fixture.expected.origin,
                    user,
                    'Example Key',
                    fixture.registration(),
                    context,
                ),
                null,
            );
            await issue();
            await database.query(
                "UPDATE users SET password = 'fictional-changed-hash'",
            );
            assert.equal(await register(), null);
            await database.query(
                "UPDATE users SET password = 'fictional-hash'",
            );
            await issue();
            await database.query(
                "ALTER TABLE audit_events ADD CONSTRAINT fictional_audit_failure CHECK (action <> 'auth.passkey_registered') NOT VALID",
            );
            await assert.rejects(register(), {
                message: 'database_operation_failed',
            });
            assert.equal(
                (await database.query('SELECT id FROM passkeys')).rowCount,
                0,
            );
            assert.equal(await register(), null);
        });
    },
);
