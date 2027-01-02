import assert from 'node:assert/strict';
import { test } from 'node:test';
import { PasskeyChallengesService } from '../auth/passkey-challenges.service.js';
import { Migrator } from '../database/migrator.js';
import { isolatedDatabase } from './helpers/database.js';

const enabled = Boolean(process.env.NETKEEP_TEST_DATABASE_URL);

test(
    'binds challenges to session, purpose and canonical origin and consumes each once under concurrency',
    { skip: !enabled },
    async () => {
        await isolatedDatabase(async (database) => {
            await new Migrator(database).run();
            const service = new PasskeyChallengesService(database);
            const session = 'fictional-session-for-challenge-tests';
            const first = await service.issue(
                session,
                'https://EXAMPLE.TEST:8443/',
                { purpose: 'login' },
            );
            assert.equal(first.origin, 'https://example.test:8443');
            assert.equal(first.rp_id, 'example.test');
            assert.equal(Buffer.from(first.challenge, 'base64url').length, 32);
            const second = await service.issue(session, first.origin, {
                purpose: 'login',
            });
            assert.notEqual(first.challenge, second.challenge);
            const rows = (
                await database.query(
                    "SELECT session_key, expires_at > CURRENT_TIMESTAMP AND expires_at <= CURRENT_TIMESTAMP + INTERVAL '5 minutes' AS valid FROM passkey_challenges",
                )
            ).rows;
            assert.equal(rows.length, 1);
            assert.match(rows[0]!.session_key, /^[a-f0-9]{64}$/);
            assert.notEqual(rows[0]!.session_key, session);
            assert.equal(rows[0]!.valid, true);
            assert.equal(
                await service.consume('another-fictional-session', 'login'),
                null,
            );
            assert.equal(await service.consume(session, 'registration'), null);
            const consumed = await Promise.all([
                service.consume(session, 'login'),
                service.consume(session, 'login'),
            ]);
            assert.equal(consumed.filter(Boolean).length, 1);
            assert.deepEqual(consumed.find(Boolean), second);
            assert.equal(await service.consume(session, 'login'), null);
            await service.issue(session, first.origin, { purpose: 'login' });
            await database.query(
                "UPDATE passkey_challenges SET expires_at = CURRENT_TIMESTAMP - INTERVAL '1 second'",
            );
            assert.equal(await service.consume(session, 'login'), null);
            assert.equal(
                (await database.query('SELECT * FROM passkey_challenges'))
                    .rowCount,
                0,
            );
        });
    },
);

test(
    'retains authenticated identity for registration and rejects invalid origins',
    { skip: !enabled },
    async () => {
        await isolatedDatabase(async (database) => {
            await new Migrator(database).run();
            const inserted = await database.query<{ id: string }>(
                "INSERT INTO users (name, email, password) VALUES ('Example User', 'user@example.test', 'fictional-unused-hash') RETURNING id",
            );
            const service = new PasskeyChallengesService(database);
            const identity = {
                purpose: 'registration' as const,
                userId: inserted.rows[0]!.id,
                authenticationVersion: 'a'.repeat(64),
            };
            const issued = await service.issue(
                'fictional-registration-session',
                'https://example.test',
                identity,
            );
            assert.equal(issued.user_id, identity.userId);
            assert.equal(
                issued.authentication_version,
                identity.authenticationVersion,
            );

            for (const origin of [
                'not-a-url',
                'http://example.test',
                'https://example.test/path',
                'https://example.test?query=1',
                'https://user:fictional@example.test',
            ]) {
                await assert.rejects(
                    service.issue('fictional-session', origin, {
                        purpose: 'login',
                    }),
                    { message: 'passkey_origin_invalid' },
                );
            }

            await database.query('DELETE FROM users WHERE id = $1', [
                identity.userId,
            ]);
            assert.equal(
                await service.consume(
                    'fictional-registration-session',
                    'registration',
                ),
                null,
            );
        });
    },
);
