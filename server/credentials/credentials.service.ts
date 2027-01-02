import { DatabaseError } from '../database/database.js';
import { DeviceApprovalsModel } from '../models/device-approvals.model.js';
import type { AuthUser } from '../models/users.model.js';
import { UsersModel } from '../models/users.model.js';
import { AuditModel } from '../models/audit.model.js';
import type { AuditContext } from '../models/audit.model.js';
import { authenticationVersion } from '../auth/authentication.service.js';
import { isAuthorized } from '../security/authorization.js';
import type { Database } from '../database/database.js';
import { CredentialProfilesModel } from '../models/credential-profiles.model.js';
import type { CredentialCipher } from '../security/credential-cipher.js';
import type { CredentialInput } from './credential-input.js';

export class CredentialsService {
    private readonly profiles: CredentialProfilesModel;
    constructor(
        private readonly database: Database,
        private readonly cipher: CredentialCipher,
    ) {
        this.profiles = new CredentialProfilesModel(database);
    }

    async remove(
        actor: AuthUser,
        id: string,
        context: AuditContext,
    ): Promise<'deleted' | 'forbidden' | 'missing' | 'in_use'> {
        return this.database.transaction(async (client) => {
            await client.query(
                "SELECT pg_advisory_xact_lock(hashtext('netkeep.credentials.sync'))",
            );
            const current = await new UsersModel(client).findById(
                actor.id,
                true,
            );

            if (
                !current ||
                !isAuthorized(current, 'system') ||
                authenticationVersion(current) !== authenticationVersion(actor)
            ) {
                return 'forbidden';
            }

            const model = new CredentialProfilesModel(client);
            const profile = await model.findForUpdate(id);

            if (!profile) {
                return 'missing';
            }

            if (await model.inUse(id)) {
                return 'in_use';
            }

            await model.remove(id);
            await new AuditModel(client).credentialDeleted(
                actor.id,
                id,
                profile.name,
                context,
            );

            return 'deleted';
        });
    }

    async update(
        actor: AuthUser,
        id: string,
        input: CredentialInput,
        context: AuditContext,
    ): Promise<
        | { invalidated: number }
        | { error: 'forbidden' | 'missing' | 'duplicate' }
    > {
        try {
            return await this.database.transaction(async (client) => {
                await client.query(
                    "SELECT pg_advisory_xact_lock(hashtext('netkeep.credentials.sync'))",
                );
                const current = await new UsersModel(client).findById(
                    actor.id,
                    true,
                );

                if (
                    !current ||
                    !isAuthorized(current, 'system') ||
                    authenticationVersion(current) !==
                        authenticationVersion(actor)
                ) {
                    return { error: 'forbidden' as const };
                }

                const model = new CredentialProfilesModel(client);
                const stored = await model.findForUpdate(id);

                if (!stored) {
                    return { error: 'missing' as const };
                }

                let changed =
                    Object.hasOwn(input, 'username') &&
                    input.username !== stored.username;
                const encrypted: CredentialInput = { ...input };

                for (const field of [
                    'password',
                    'enable_secret',
                    'private_key',
                    'private_key_passphrase',
                ] as const) {
                    const value = input[field];

                    if (value === undefined || value === null || value === '') {
                        delete encrypted[field];
                        continue;
                    }

                    const previous =
                        stored[field] == null
                            ? null
                            : this.cipher.decrypt(stored[field]);

                    if (previous !== value) {
                        changed = true;
                    }

                    encrypted[field] = this.cipher.encrypt(value);
                }

                await model.update(id, encrypted);
                const invalidated = changed
                    ? await new DeviceApprovalsModel(client).invalidateProfile(
                          id,
                      )
                    : 0;
                await new AuditModel(client).credentialUpdated(
                    actor.id,
                    id,
                    Object.keys(encrypted),
                    invalidated,
                    context,
                );

                return { invalidated };
            });
        } catch (error) {
            if (error instanceof DatabaseError && error.code === '23505') {
                return { error: 'duplicate' };
            }

            throw error;
        }
    }

    async create(
        actor: AuthUser,
        input: CredentialInput,
        context: AuditContext,
    ): Promise<{ id: string } | { error: 'forbidden' | 'duplicate' }> {
        return this.database.transaction(async (client) => {
            await client.query(
                "SELECT pg_advisory_xact_lock(hashtext('netkeep.credentials.sync'))",
            );
            const current = await new UsersModel(client).findById(
                actor.id,
                true,
            );

            if (
                !current ||
                !isAuthorized(current, 'system') ||
                authenticationVersion(current) !== authenticationVersion(actor)
            ) {
                return { error: 'forbidden' as const };
            }

            const encrypted: CredentialInput = { ...input };

            for (const field of [
                'password',
                'enable_secret',
                'private_key',
                'private_key_passphrase',
            ] as const) {
                if (typeof input[field] === 'string') {
                    encrypted[field] = this.cipher.encrypt(input[field]);
                }
            }

            const id = await new CredentialProfilesModel(client).create(
                encrypted,
                actor.id,
            );

            if (!id) {
                return { error: 'duplicate' as const };
            }

            const fields = Object.keys(input).filter((field) =>
                Boolean(input[field as keyof CredentialInput]),
            );
            await new AuditModel(client).credentialCreated(
                actor.id,
                id,
                fields,
                context,
            );

            return { id };
        });
    }

    async list() {
        return (await this.profiles.list()).map((profile) => ({
            id: profile.id,
            name: profile.name,
            username: profile.username,
            notes: profile.notes,
            devices_count: profile.devices_count,
            has_password: this.filled(profile.password),
            has_enable: this.filled(profile.enable_secret),
            has_private_key: this.filled(profile.private_key),
            updated_at: profile.updated_at,
        }));
    }

    private filled(value: string | null): boolean {
        return value !== null && this.cipher.decrypt(value).trim().length > 0;
    }
}
