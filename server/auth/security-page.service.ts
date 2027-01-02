import type { Request } from 'express';
import type { Database } from '../database/database.js';
import { PasskeysModel } from '../models/passkeys.model.js';
import type { TwoFactorService } from './two-factor.service.js';
import { authenticationVersion } from './authentication.service.js';
import { authenticatorLabels } from './authenticator-labels.js';

function relativeTime(date: Date, locale: string): string {
    const seconds = (date.getTime() - Date.now()) / 1000;
    const units: [Intl.RelativeTimeFormatUnit, number][] = [
        ['year', 31536000],
        ['month', 2592000],
        ['week', 604800],
        ['day', 86400],
        ['hour', 3600],
        ['minute', 60],
        ['second', 1],
    ];
    const [unit, divisor] =
        units.find(([, size]) => Math.abs(seconds) >= size) ??
        units[units.length - 1]!;
    const value =
        Math.sign(seconds || -1) *
        Math.max(1, Math.floor(Math.abs(seconds) / divisor));

    return new Intl.RelativeTimeFormat(locale.replace('_', '-'), {
        numeric: 'always',
    }).format(value, unit);
}

export class SecurityPageService {
    constructor(
        private readonly database: Database,
        private readonly twoFactor: TwoFactorService,
    ) {}

    async prepare(
        request: Request,
        locale: string,
    ): Promise<Record<string, unknown>> {
        let user = request.authUser!;
        const now = Math.floor(Date.now() / 1000);

        if (!user.two_factor_confirmed_at) {
            request.session.twoFactorEmptyAt = now;
        }

        if (
            user.two_factor_secret &&
            !user.two_factor_confirmed_at &&
            request.session.twoFactorEmptyAt !== undefined &&
            request.session.twoFactorConfirmingAt === undefined
        ) {
            request.session.twoFactorConfirmingAt = now;
        }

        if (
            !request.session.errors?.code &&
            !user.two_factor_confirmed_at &&
            request.session.twoFactorConfirmingAt !== now
        ) {
            const updated = await this.twoFactor.change(
                user,
                { action: 'disable' },
                request.sessionID,
                {
                    ip: request.ip ?? null,
                    userAgent: request.get('User-Agent') ?? '',
                },
            );

            if (updated) {
                user = updated;
                request.authUser = updated;
                request.session.authenticationVersion =
                    authenticationVersion(updated);
            }

            request.session.twoFactorEmptyAt = now;
            delete request.session.twoFactorConfirmingAt;
        }

        const passkeys = await new PasskeysModel(this.database).listForUser(
            user.id,
        );

        return {
            canManageTwoFactor: true,
            canManagePasskeys: true,
            twoFactorEnabled: Boolean(
                user.two_factor_secret && user.two_factor_confirmed_at,
            ),
            requiresConfirmation: true,
            passkeys: passkeys.map((passkey) => ({
                id: Number(passkey.id),
                name: passkey.name,
                authenticator:
                    passkey.aaguid &&
                    Object.hasOwn(authenticatorLabels, passkey.aaguid)
                        ? (authenticatorLabels[passkey.aaguid] ?? null)
                        : null,
                created_at_diff: relativeTime(passkey.created_at, locale),
                last_used_at_diff: passkey.last_used_at
                    ? relativeTime(passkey.last_used_at, locale)
                    : null,
            })),
        };
    }
}
