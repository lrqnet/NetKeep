import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Migrator } from '../database/migrator.js';
import { UsersModel } from '../models/users.model.js';
import { UsersService } from '../users/users.service.js';
import { PasswordResetMailer } from '../mail/password-reset-mailer.js';
import { PasswordResetService } from '../auth/password-reset.service.js';
import { isolatedDatabase } from './helpers/database.js';

test(
    'invitation creates an audited account and defines its password without exposing a temporary password',
    { skip: !process.env.NETKEEP_TEST_DATABASE_URL },
    async (t) => {
        await isolatedDatabase(async (database) => {
            await new Migrator(database).run();
            await database.query(
                "INSERT INTO users (name,email,password,role) VALUES ('Example Owner','owner@example.test','fictional-hash','owner')",
            );
            const actor = await new UsersModel(database).findByEmail(
                'owner@example.test',
            );
            assert.ok(actor);
            const mailer = new PasswordResetMailer();
            let token = '';
            t.mock.method(
                mailer,
                'send',
                async (
                    input: { token: string; email: string },
                    origin: string,
                ) => {
                    token = input.token;
                    assert.equal(input.email, 'new@example.test');
                    assert.equal(origin, 'https://example.test');
                },
            );
            const service = new UsersService(database, mailer);
            const input = {
                name: 'Example New',
                email: 'new@example.test',
                role: 'viewer' as const,
                locale: 'pt_BR',
            };
            const context = { ip: '127.0.0.1', userAgent: 'Example Test' };
            assert.equal(
                await service.invite(
                    actor,
                    input,
                    'https://example.test',
                    context,
                ),
                'sent',
            );
            const user = await new UsersModel(database).findByEmail(
                input.email,
            );
            assert.ok(user?.is_active);
            assert.ok(user.email_verified_at);
            assert.notEqual(user.password, token);
            assert.equal(
                await service.invite(
                    actor,
                    input,
                    'https://example.test',
                    context,
                ),
                'duplicate',
            );
            assert.equal(
                await new PasswordResetService(database).reset(
                    input.email,
                    token,
                    'Fictional-Defined-Password-42!',
                    context,
                ),
                true,
            );
            const audit = (
                await database.query(
                    "SELECT metadata FROM audit_events WHERE action='user.invited'",
                )
            ).rows[0]!.metadata;
            assert.deepEqual(audit, {
                role: 'viewer',
                mail_status: 'passwords.sent',
            });
            t.mock.method(mailer, 'send', async () => {
                throw new Error('fictional-private-error');
            });
            assert.equal(
                await service.invite(
                    actor,
                    { ...input, email: 'manual@example.test' },
                    'https://example.test',
                    context,
                ),
                'manual',
            );
            assert.equal(
                (
                    await database.query(
                        'SELECT count(*)::int AS count FROM users',
                    )
                ).rows[0]!.count,
                3,
            );
            await database.query(
                "ALTER TABLE audit_events ADD CONSTRAINT fictional_failure CHECK (action <> 'user.invited') NOT VALID",
            );
            await assert.rejects(
                service.invite(
                    actor,
                    { ...input, email: 'rollback@example.test' },
                    'https://example.test',
                    context,
                ),
                { message: 'database_operation_failed' },
            );
            assert.equal(
                await new UsersModel(database).findByEmail(
                    'rollback@example.test',
                ),
                null,
            );
        });
    },
);
