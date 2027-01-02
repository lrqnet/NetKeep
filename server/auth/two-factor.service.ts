import { randomBytes } from 'node:crypto';
import { TOTP, Secret } from 'otpauth';
import QRCode from 'qrcode';
import type { Database } from '../database/database.js';
import { UsersModel } from '../models/users.model.js';
import type { AuthUser } from '../models/users.model.js';
import { TwoFactorModel } from '../models/two-factor.model.js';
import { SessionsModel } from '../models/sessions.model.js';
import { AuditModel } from '../models/audit.model.js';
import type { AuditContext } from '../models/audit.model.js';
import type { CredentialCipher } from '../security/credential-cipher.js';
import { storedString, serializeString } from '../security/encrypted-string.js';
import { authenticationVersion } from './authentication.service.js';

type TwoFactorChange =
    | { action: 'enable' | 'disable' | 'recovery' }
    | { action: 'confirm'; code: string };

export class TwoFactorService {
    constructor(
        private readonly database: Database,
        private readonly cipher: CredentialCipher,
    ) {}

    secret(user: AuthUser): string | null {
        return user.two_factor_secret
            ? storedString(this.cipher.decrypt(user.two_factor_secret))
            : null;
    }

    async qrCode(user: AuthUser): Promise<{ svg: string; url: string } | null> {
        const secret = this.secret(user);

        if (!secret) {
            return null;
        }

        const encode = (value: string) =>
            encodeURIComponent(value).replace(
                /[!'()*]/g,
                (character) =>
                    `%${character.charCodeAt(0).toString(16).toUpperCase()}`,
            );
        const issuer = 'NetKeep';
        const url = `otpauth://totp/${encode(issuer)}:${encode(user.email)}?secret=${secret}&issuer=${encode(issuer)}&algorithm=SHA1&digits=6&period=30`;
        const svg = await QRCode.toString(url, {
            type: 'svg',
            width: 192,
            margin: 0,
            errorCorrectionLevel: 'L',
            color: { dark: '#2d3748', light: '#ffffff' },
        });

        return { svg, url };
    }

    recoveryCodes(user: AuthUser): string[] {
        if (!user.two_factor_secret || !user.two_factor_recovery_codes) {
            return [];
        }

        const codes: unknown = JSON.parse(
            storedString(this.cipher.decrypt(user.two_factor_recovery_codes)),
        );

        if (
            !Array.isArray(codes) ||
            !codes.every((value) => typeof value === 'string')
        ) {
            throw new Error('recovery_codes_invalid');
        }

        return codes;
    }

    private encryptedCodes(): string {
        const codes = Array.from(
            { length: 8 },
            () =>
                `${randomBytes(8).toString('base64url').slice(0, 10)}-${randomBytes(8).toString('base64url').slice(0, 10)}`,
        );

        return this.cipher.encrypt(serializeString(JSON.stringify(codes)));
    }

    async change(
        user: AuthUser,
        change: TwoFactorChange,
        sessionId: string,
        context: AuditContext,
    ): Promise<AuthUser | null> {
        return this.database.transaction(async (client) => {
            const users = new UsersModel(client);
            const current = await users.findById(user.id, true);

            if (
                !current?.is_active ||
                authenticationVersion(current) !== authenticationVersion(user)
            ) {
                return null;
            }

            const model = new TwoFactorModel(client);

            switch (change.action) {
                case 'enable':
                    if (current.two_factor_secret) {
                        return current;
                    }

                    await model.enable(
                        user.id,
                        this.cipher.encrypt(
                            serializeString(new Secret({ size: 10 }).base32),
                        ),
                        this.encryptedCodes(),
                    );
                    break;
                case 'disable':
                    if (
                        !current.two_factor_secret &&
                        !current.two_factor_recovery_codes &&
                        !current.two_factor_confirmed_at
                    ) {
                        return current;
                    }

                    await model.disable(user.id);
                    break;
                case 'recovery':
                    if (!current.two_factor_secret) {
                        return null;
                    }

                    await model.replaceRecoveryCodes(
                        user.id,
                        this.encryptedCodes(),
                    );
                    break;
                case 'confirm': {
                    const secret = this.secret(current);

                    if (
                        !secret ||
                        current.two_factor_confirmed_at ||
                        !/^\d{6}$/.test(change.code)
                    ) {
                        return null;
                    }

                    const timestamp = Date.now();
                    const totp = new TOTP({
                        secret: Secret.fromBase32(secret),
                        algorithm: 'SHA1',
                        digits: 6,
                        period: 30,
                    });
                    const delta = totp.validate({
                        token: change.code,
                        timestamp,
                        window: 1,
                    });

                    if (
                        delta === null ||
                        !(await model.confirm(
                            user.id,
                            Math.floor(timestamp / 30000) + delta,
                        ))
                    ) {
                        return null;
                    }

                    break;
                }
            }

            await new SessionsModel(client).revokeOthers(user.id, sessionId);
            await new AuditModel(client).twoFactorChanged(
                user.id,
                change.action,
                context,
            );

            return users.findById(user.id);
        });
    }
}
