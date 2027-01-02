import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { TOTP, Secret } from 'otpauth';
import type { Request } from 'express';
import type { Database, SqlExecutor } from '../database/database.js';
import { UsersModel } from '../models/users.model.js';
import type { AuthUser } from '../models/users.model.js';
import type { CredentialCipher } from '../security/credential-cipher.js';
import { storedString, serializeString } from '../security/encrypted-string.js';
import { hashPassword, verifyPassword } from './passwords.js';

export function authenticationVersion(user: AuthUser): string {
    return createHash('sha256')
        .update(
            JSON.stringify([
                user.password,
                user.two_factor_secret,
                user.two_factor_confirmed_at,
            ]),
        )
        .digest('hex');
}

export class AuthenticationService {
    private readonly dummyPassword = hashPassword(
        randomBytes(32).toString('hex'),
    );

    constructor(
        private readonly database: Database,
        private readonly cipher: CredentialCipher,
    ) {}

    async allowAttempt(
        scope: string,
        identity: string,
        limit = 5,
    ): Promise<boolean> {
        const key = createHash('sha256')
            .update(`${scope}:${identity}`)
            .digest('hex');
        const { rows } = await this.database.query<{ attempts: number }>(
            `INSERT INTO auth_rate_limits (key, attempts, expires_at) VALUES ($1, 1, CURRENT_TIMESTAMP + INTERVAL '1 minute')
            ON CONFLICT (key) DO UPDATE SET
                attempts = CASE WHEN auth_rate_limits.expires_at <= CURRENT_TIMESTAMP THEN 1 ELSE auth_rate_limits.attempts + 1 END,
                expires_at = CASE WHEN auth_rate_limits.expires_at <= CURRENT_TIMESTAMP THEN CURRENT_TIMESTAMP + INTERVAL '1 minute' ELSE auth_rate_limits.expires_at END
            RETURNING attempts`,
            [key],
        );

        return (rows[0]?.attempts ?? limit + 1) <= limit;
    }

    async passwordLogin(
        email: string,
        password: string,
        request: Request,
    ): Promise<AuthUser | null> {
        const user = await new UsersModel(this.database).findByEmail(email);
        const valid = await verifyPassword(
            password,
            user?.password ?? (await this.dummyPassword),
        );

        if (!valid || !user?.is_active) {
            await this.audit(this.database, 'auth.failed', null, request, {
                identity_hash: createHash('sha256')
                    .update(email.toLowerCase())
                    .digest('hex'),
            });

            return null;
        }

        return user;
    }

    async twoFactor(
        userId: string,
        code: unknown,
        recoveryCode: unknown,
        expectedVersion: string,
    ): Promise<AuthUser | null> {
        return this.database.transaction(async (client) => {
            const user = await new UsersModel(client).findById(userId, true);

            if (
                !user?.is_active ||
                !user.two_factor_secret ||
                !user.two_factor_confirmed_at ||
                authenticationVersion(user) !== expectedVersion
            ) {
                return null;
            }

            if (
                typeof recoveryCode === 'string' &&
                recoveryCode.length > 0 &&
                recoveryCode.length <= 128
            ) {
                const recovered: unknown = JSON.parse(
                    storedString(
                        this.cipher.decrypt(
                            user.two_factor_recovery_codes ?? '',
                        ),
                    ),
                );

                if (
                    !Array.isArray(recovered) ||
                    !recovered.every((entry) => typeof entry === 'string')
                ) {
                    return null;
                }

                const codes = recovered as string[];
                const index = codes.findIndex(
                    (entry) =>
                        Buffer.byteLength(entry) ===
                            Buffer.byteLength(recoveryCode) &&
                        timingSafeEqual(
                            Buffer.from(entry),
                            Buffer.from(recoveryCode),
                        ),
                );

                if (index < 0) {
                    return null;
                }

                codes[index] =
                    `${randomBytes(5).toString('hex')}-${randomBytes(5).toString('hex')}`;
                await client.query(
                    'UPDATE users SET two_factor_recovery_codes = $2, updated_at = CURRENT_TIMESTAMP WHERE id = $1',
                    [
                        userId,
                        this.cipher.encrypt(
                            serializeString(JSON.stringify(codes)),
                        ),
                    ],
                );

                return user;
            }

            if (typeof code !== 'string' || !/^\d{6}$/.test(code)) {
                return null;
            }

            const secret = storedString(
                this.cipher.decrypt(user.two_factor_secret),
            );
            const timestamp = Date.now();
            const totp = new TOTP({
                secret: Secret.fromBase32(secret),
                algorithm: 'SHA1',
                digits: 6,
                period: 30,
            });
            const delta = totp.validate({ token: code, timestamp, window: 1 });

            if (delta === null) {
                return null;
            }

            const step = Math.floor(timestamp / 30000) + delta;
            const inserted = await client.query(
                'INSERT INTO auth_totp_uses (user_id, step) VALUES ($1, $2) ON CONFLICT DO NOTHING',
                [userId, step],
            );

            return inserted.rowCount === 1 ? user : null;
        });
    }

    async recordLogin(user: AuthUser, request: Request): Promise<void> {
        await this.database.transaction(async (client) => {
            await client.query(
                'UPDATE users SET last_login_at = CURRENT_TIMESTAMP WHERE id = $1',
                [user.id],
            );
            await this.audit(client, 'auth.login', user.id, request);
        });
    }

    async recordLogout(user: AuthUser, request: Request): Promise<void> {
        await this.audit(this.database, 'auth.logout', user.id, request);
    }

    async changeLocale(
        user: AuthUser,
        locale: string,
        request: Request,
    ): Promise<void> {
        if (user.locale === locale) {
            return;
        }

        await this.database.transaction(async (client) => {
            await new UsersModel(client).updateLocale(user.id, locale);
            await this.audit(client, 'user.locale_updated', user.id, request, {
                previous_locale: user.locale,
                locale,
            });
        });
    }

    private async audit(
        database: SqlExecutor,
        action: string,
        userId: string | null,
        request: Request,
        metadata: Record<string, string> = {},
    ): Promise<void> {
        await database.query(
            'INSERT INTO audit_events (user_id, action, subject_type, subject_id, ip_address, user_agent, metadata) VALUES ($1, $2, $3, $1, $4, $5, $6)',
            [
                userId,
                action,
                userId ? 'App\\Models\\User' : null,
                request.ip ?? null,
                (request.get('User-Agent') ?? '').slice(0, 1000),
                JSON.stringify(metadata),
            ],
        );
    }
}
