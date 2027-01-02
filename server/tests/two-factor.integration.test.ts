import assert from 'node:assert/strict';
import { test } from 'node:test';
import { TOTP, Secret } from 'otpauth';
import { TwoFactorService } from '../auth/two-factor.service.js';
import { UsersModel } from '../models/users.model.js';
import { Migrator } from '../database/migrator.js';
import { CredentialCipher } from '../security/credential-cipher.js';
import { isolatedDatabase } from './helpers/database.js';

const enabled = Boolean(process.env.NETKEEP_TEST_DATABASE_URL);
const context = { ip: '127.0.0.1', userAgent: 'Example Test' };

test(
    'manages encrypted second-factor setup, confirmation, regeneration and disabling',
    { skip: !enabled },
    async () => {
        await isolatedDatabase(async (database) => {
            await new Migrator(database).run();
            await database.query(
                "INSERT INTO users (name, email, password, role) VALUES ('Example Owner', 'owner@example.test', 'fictional-unused-hash', 'owner')",
            );
            const original = await new UsersModel(database).findByEmail(
                'owner@example.test',
            );
            assert.ok(original);
            const cipher = new CredentialCipher('f'.repeat(32));
            const service = new TwoFactorService(database, cipher);
            assert.deepEqual(service.recoveryCodes(original), []);
            let user = await service.change(
                original,
                { action: 'enable' },
                'example-session',
                context,
            );
            assert.ok(user);
            const secret = service.secret(user);
            assert.ok(secret);
            assert.match(secret, /^[A-Z2-7]{16}$/);
            assert.notEqual(user.two_factor_secret, secret);
            assert.match(cipher.decrypt(user.two_factor_secret!), /^s:16:/);
            const initialCodes = service.recoveryCodes(user);
            assert.equal(new Set(initialCodes).size, 8);
            assert.ok(initialCodes.every((code) => code.length === 21));
            assert.equal(user.two_factor_confirmed_at, null);
            assert.equal(
                await service.change(
                    original,
                    { action: 'disable' },
                    'example-session',
                    context,
                ),
                null,
            );
            assert.equal(
                (
                    await service.change(
                        user,
                        { action: 'enable' },
                        'example-session',
                        context,
                    )
                )?.two_factor_secret,
                user.two_factor_secret,
            );
            assert.equal(
                await service.change(
                    user,
                    { action: 'confirm', code: 'invalid' },
                    'example-session',
                    context,
                ),
                null,
            );
            const totp = new TOTP({
                secret: Secret.fromBase32(secret),
                algorithm: 'SHA1',
                digits: 6,
                period: 30,
            });
            user = await service.change(
                user,
                { action: 'confirm', code: totp.generate() },
                'example-session',
                context,
            );
            assert.ok(user?.two_factor_confirmed_at);
            assert.equal(
                (await database.query('SELECT * FROM auth_totp_uses')).rowCount,
                1,
            );
            await database.query(
                "INSERT INTO web_sessions (id, payload, expires_at) VALUES ('fictional-other-session', $1, CURRENT_TIMESTAMP + INTERVAL '1 hour')",
                [JSON.stringify({ userId: user.id })],
            );
            user = await service.change(
                user,
                { action: 'recovery' },
                'example-session',
                context,
            );
            assert.ok(user);
            assert.equal(
                service
                    .recoveryCodes(user)
                    .some((code) => initialCodes.includes(code)),
                false,
            );
            assert.equal(
                (await database.query('SELECT * FROM web_sessions')).rowCount,
                0,
            );
            user = await service.change(
                user,
                { action: 'disable' },
                'example-session',
                context,
            );
            assert.ok(user);
            assert.equal(user.two_factor_secret, null);
            assert.equal(user.two_factor_recovery_codes, null);
            assert.equal(user.two_factor_confirmed_at, null);
            const audits = (
                await database.query(
                    'SELECT action, metadata FROM audit_events ORDER BY id',
                )
            ).rows;
            assert.deepEqual(
                audits.map((event) => event.action),
                [
                    'auth.two_factor_enable',
                    'auth.two_factor_confirm',
                    'auth.two_factor_recovery',
                    'auth.two_factor_disable',
                ],
            );
            assert.ok(
                audits.every(
                    (event) => JSON.stringify(event.metadata) === '{}',
                ),
            );
            user = await service.change(
                user,
                { action: 'enable' },
                'example-session',
                context,
            );
            assert.ok(user);
            assert.equal(
                (await database.query('SELECT * FROM auth_totp_uses')).rowCount,
                0,
            );
            assert.notEqual(service.secret(user), secret);
        });
    },
);
