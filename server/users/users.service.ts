import { randomBytes } from 'node:crypto';
import { DatabaseError } from '../database/database.js';
import { SessionsModel } from '../models/sessions.model.js';
import type { UserRole } from '../security/authorization.js';
import { OrganizationsModel } from '../models/organizations.model.js';
import { hashPassword } from '../auth/passwords.js';
import { authenticationVersion } from '../auth/authentication.service.js';
import { isAuthorized } from '../security/authorization.js';
import type { AuthUser } from '../models/users.model.js';
import { AuditModel } from '../models/audit.model.js';
import type { AuditContext } from '../models/audit.model.js';
import { PasswordResetService } from '../auth/password-reset.service.js';
import { PasswordResetMailer } from '../mail/password-reset-mailer.js';
import type { Database } from '../database/database.js';
import { UsersModel } from '../models/users.model.js';

export type UserUpdateInput = {
    name: string;
    email: string;
    role: UserRole;
    locale: string;
    is_active: boolean;
};
export type UserUpdateResult =
    | { updated: true; oldEmail: string; newEmail: string; locale: string }
    | {
          error:
              | 'forbidden'
              | 'missing'
              | 'transfer_separately'
              | 'cannot_disable_self'
              | 'use_transfer'
              | 'duplicate';
      };

export type InvitationInput = {
    name: string;
    email: string;
    role: 'administrator' | 'operator' | 'viewer';
    locale: string;
};

const labels: Record<string, readonly string[]> = {
    en: ['Owner', 'Administrator', 'Operator', 'Viewer'],
    pt_BR: ['Proprietário', 'Administrador', 'Operador', 'Leitor'],
    es: ['Propietario', 'Administrador', 'Operador', 'Lector'],
};

export class UsersService {
    private readonly users: UsersModel;
    constructor(
        private readonly database: Database,
        private readonly mailer = new PasswordResetMailer(),
    ) {
        this.users = new UsersModel(database);
    }

    async update(
        actor: AuthUser,
        targetId: string,
        input: UserUpdateInput,
        context: AuditContext,
    ): Promise<UserUpdateResult> {
        try {
            return await this.database.transaction(
                async (client): Promise<UserUpdateResult> => {
                    const users = new UsersModel(client);
                    const locked = new Map<string, AuthUser>();

                    for (const id of [...new Set([actor.id, targetId])].sort(
                        (a, b) => (BigInt(a) < BigInt(b) ? -1 : 1),
                    )) {
                        const user = await users.findById(id, true);

                        if (user) {
                            locked.set(id, user);
                        }
                    }

                    const current = locked.get(actor.id);

                    if (
                        !current ||
                        !isAuthorized(current, 'system') ||
                        authenticationVersion(current) !==
                            authenticationVersion(actor)
                    ) {
                        return { error: 'forbidden' };
                    }

                    const target = locked.get(targetId);

                    if (!target) {
                        return { error: 'missing' };
                    }

                    if (
                        current.role === 'administrator' &&
                        target.role === 'owner'
                    ) {
                        return { error: 'forbidden' };
                    }

                    if (target.role === 'owner' && input.role !== 'owner') {
                        return { error: 'transfer_separately' };
                    }

                    if (actor.id === targetId && !input.is_active) {
                        return { error: 'cannot_disable_self' };
                    }

                    if (
                        (target.role === 'owner' && !input.is_active) ||
                        input.role === 'owner'
                    ) {
                        return { error: 'use_transfer' };
                    }

                    await users.updateAdministrative(targetId, input);

                    if (!input.is_active) {
                        await new SessionsModel(client).revokeAll(targetId);
                    }

                    await new AuditModel(client).userUpdated(
                        actor.id,
                        targetId,
                        input.role,
                        input.is_active,
                        target.email !== input.email,
                        context,
                    );

                    return {
                        updated: true,
                        oldEmail: target.email,
                        newEmail: input.email,
                        locale: input.locale,
                    };
                },
            );
        } catch (error) {
            if (error instanceof DatabaseError && error.code === '23505') {
                return { error: 'duplicate' };
            }

            throw error;
        }
    }

    async transferOwnership(
        actor: AuthUser,
        targetId: string,
        context: AuditContext,
    ): Promise<
        | 'transferred'
        | 'forbidden'
        | 'missing'
        | 'already_owner'
        | 'owner_must_be_active'
    > {
        return this.database.transaction(async (client) => {
            const users = new UsersModel(client);
            const ids = [...new Set([actor.id, targetId])].sort((a, b) =>
                BigInt(a) < BigInt(b) ? -1 : 1,
            );
            const locked = new Map<string, AuthUser>();

            for (const id of ids) {
                const user = await users.findById(id, true);

                if (user) {
                    locked.set(id, user);
                }
            }

            const current = locked.get(actor.id);

            if (
                !current ||
                !isAuthorized(current, 'ownership') ||
                authenticationVersion(current) !== authenticationVersion(actor)
            ) {
                return 'forbidden';
            }

            if (actor.id === targetId) {
                return 'already_owner';
            }

            const target = locked.get(targetId);

            if (!target) {
                return 'missing';
            }

            if (!target.is_active) {
                return 'owner_must_be_active';
            }

            await users.changeRole(actor.id, 'administrator');
            await users.changeRole(targetId, 'owner');
            await new OrganizationsModel(client).disableDangerousFeatures();
            await new AuditModel(client).ownershipTransferred(
                actor.id,
                targetId,
                context,
            );

            return 'transferred';
        });
    }

    async invite(
        actor: AuthUser,
        input: InvitationInput,
        origin: string | undefined,
        context: AuditContext,
    ): Promise<'sent' | 'manual' | 'duplicate' | 'forbidden'> {
        const password = await hashPassword(
            randomBytes(40).toString('base64url'),
        );
        const created = await this.database.transaction(async (client) => {
            const users = new UsersModel(client);
            const current = await users.findById(actor.id, true);

            if (
                !current ||
                !isAuthorized(current, 'system') ||
                authenticationVersion(current) !== authenticationVersion(actor)
            ) {
                return { error: 'forbidden' as const };
            }

            const id = await users.createInvited(input, password);

            if (!id) {
                return { error: 'duplicate' as const };
            }

            await new AuditModel(client).userInvited(
                actor.id,
                id,
                input.role,
                context,
            );

            return { id };
        });

        if ('error' in created) {
            return created.error!;
        }

        let sent = false;

        try {
            if (origin) {
                const issued = await new PasswordResetService(
                    this.database,
                ).issue(input.email);

                if (issued) {
                    await this.mailer.send(issued, origin);
                    sent = true;
                }
            }
        } catch {
            sent = false;
        }

        await new AuditModel(this.database).invitationDelivery(
            created.id,
            sent,
        );

        return sent ? 'sent' : 'manual';
    }

    async data(locale: string) {
        const text = labels[locale] ?? labels.en!;

        return {
            users: await this.users.listForAdministration(),
            roles: ['owner', 'administrator', 'operator', 'viewer'].map(
                (value, index) => ({
                    value,
                    label: text[index]!,
                }),
            ),
        };
    }
}
