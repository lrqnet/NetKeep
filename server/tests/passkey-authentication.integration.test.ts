import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Database } from '../database/database.js';
import { Migrator } from '../database/migrator.js';
import { UsersModel } from '../models/users.model.js';
import { PasskeyChallengesService } from '../auth/passkey-challenges.service.js';
import { PasskeyAuthenticationService } from '../auth/passkey-authentication.service.js';
import { authenticationVersion } from '../auth/authentication.service.js';
import { isolatedDatabase } from './helpers/database.js';
import { passkeyFixture } from './helpers/passkey-fixture.js';

const enabled = Boolean(process.env.NETKEEP_TEST_DATABASE_URL);
const context = { ip: '127.0.0.1', userAgent: 'Example Test' };
async function setup(database: Database) {
    await new Migrator(database).run();
    const fixture = passkeyFixture('ES256');
    await database.query(
        "INSERT INTO users (name, email, password, role) VALUES ('Example User', 'user@example.test', 'fictional-unused-password-hash', 'owner')",
    );
    const user = await new UsersModel(database).findByEmail(
        'user@example.test',
    );
    assert.ok(user);
    await database.query(
        "INSERT INTO passkeys (user_id, name, credential_id, credential) VALUES ($1, 'Example Key', $2, $3)",
        [user.id, fixture.credentialId, JSON.stringify(fixture.stored)],
    );

    return {
        fixture,
        user,
        challenges: new PasskeyChallengesService(database),
        service: new PasskeyAuthenticationService(database),
    };
}

test(
    'consumes a login challenge once and atomically records counter, last use and audit',
    { skip: !enabled },
    async () => {
        await isolatedDatabase(async (database) => {
            const { fixture, user, challenges, service } =
                await setup(database);
            const session = 'fictional-login-session';
            const challenge = await challenges.issue(
                session,
                fixture.expected.origin,
                { purpose: 'login' },
            );
            fixture.expected.challenge = challenge.challenge;
            const response = fixture.response();
            const results = await Promise.all(
                [0, 1].map(() =>
                    service.authenticate(
                        session,
                        'login',
                        response,
                        fixture.expected.origin,
                        null,
                        context,
                    ),
                ),
            );
            assert.equal(results.filter(Boolean).length, 1);
            assert.equal(results.find(Boolean)?.id, user.id);
            const stored = (
                await database.query(
                    'SELECT credential, last_used_at FROM passkeys',
                )
            ).rows[0]!;
            assert.equal(stored.credential.counter, 1);
            assert.ok(stored.last_used_at);
            const audit = (
                await database.query(
                    "SELECT metadata FROM audit_events WHERE action = 'auth.passkey_verified'",
                )
            ).rows;
            assert.equal(audit.length, 1);
            assert.deepEqual(audit[0]!.metadata, { purpose: 'login' });
            const confirmed = await challenges.issue(
                session,
                fixture.expected.origin,
                {
                    purpose: 'confirmation',
                    userId: user.id,
                    authenticationVersion: authenticationVersion(user),
                },
            );
            fixture.expected.challenge = confirmed.challenge;
            assert.equal(
                (
                    await service.authenticate(
                        session,
                        'confirmation',
                        fixture.response(5, 2),
                        fixture.expected.origin,
                        user,
                        context,
                    )
                )?.id,
                user.id,
            );
            assert.equal(
                (await database.query('SELECT credential FROM passkeys'))
                    .rows[0]!.credential.counter,
                2,
            );
        });
    },
);

test(
    'burns failed challenges and rejects changed origin, inactive accounts and stale confirmation',
    { skip: !enabled },
    async () => {
        await isolatedDatabase(async (database) => {
            const { fixture, user, challenges, service } =
                await setup(database);
            const session = 'fictional-rejection-session';
            const issue = async () => {
                fixture.expected.challenge = (
                    await challenges.issue(session, fixture.expected.origin, {
                        purpose: 'login',
                    })
                ).challenge;
            };
            await issue();
            assert.equal(
                await service.authenticate(
                    session,
                    'login',
                    fixture.response(),
                    'https://changed.example.test',
                    null,
                    context,
                ),
                null,
            );
            assert.equal(
                await service.authenticate(
                    session,
                    'login',
                    fixture.response(),
                    fixture.expected.origin,
                    null,
                    context,
                ),
                null,
            );
            await issue();
            assert.equal(
                await service.authenticate(
                    session,
                    'login',
                    fixture.response(1),
                    fixture.expected.origin,
                    null,
                    context,
                ),
                null,
            );
            assert.equal(await challenges.consume(session, 'login'), null);
            await issue();
            await database.query('UPDATE users SET is_active = false');
            assert.equal(
                await service.authenticate(
                    session,
                    'login',
                    fixture.response(),
                    fixture.expected.origin,
                    null,
                    context,
                ),
                null,
            );
            await database.query('UPDATE users SET is_active = true');
            fixture.expected.challenge = (
                await challenges.issue(session, fixture.expected.origin, {
                    purpose: 'confirmation',
                    userId: user.id,
                    authenticationVersion: authenticationVersion(user),
                })
            ).challenge;
            await database.query(
                "UPDATE users SET password = 'fictional-changed-password-hash'",
            );
            assert.equal(
                await service.authenticate(
                    session,
                    'confirmation',
                    fixture.response(),
                    fixture.expected.origin,
                    user,
                    context,
                ),
                null,
            );
            assert.equal(
                (await database.query('SELECT credential FROM passkeys'))
                    .rows[0]!.credential.counter,
                0,
            );
            assert.equal(
                (await database.query('SELECT * FROM audit_events')).rowCount,
                0,
            );
        });
    },
);

test(
    'rolls back credential changes when audit persistence fails without restoring the challenge',
    { skip: !enabled },
    async () => {
        await isolatedDatabase(async (database) => {
            const { fixture, challenges, service } = await setup(database);
            await database.query(
                "ALTER TABLE audit_events ADD CONSTRAINT fictional_audit_failure CHECK (action <> 'auth.passkey_verified')",
            );
            fixture.expected.challenge = (
                await challenges.issue(
                    'fictional-rollback-session',
                    fixture.expected.origin,
                    { purpose: 'login' },
                )
            ).challenge;
            await assert.rejects(
                service.authenticate(
                    'fictional-rollback-session',
                    'login',
                    fixture.response(),
                    fixture.expected.origin,
                    null,
                    context,
                ),
                { message: 'database_operation_failed' },
            );
            assert.equal(
                await challenges.consume('fictional-rollback-session', 'login'),
                null,
            );
            const stored = (
                await database.query(
                    'SELECT credential, last_used_at FROM passkeys',
                )
            ).rows[0]!;
            assert.equal(stored.credential.counter, 0);
            assert.equal(stored.last_used_at, null);
        });
    },
);
