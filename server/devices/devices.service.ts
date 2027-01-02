import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { Database } from '../database/database.js';
import type { CredentialCipher } from '../security/credential-cipher.js';
import { UsersModel } from '../models/users.model.js';
import type { AuthUser } from '../models/users.model.js';
import { AuditModel } from '../models/audit.model.js';
import type { AuditContext } from '../models/audit.model.js';
import { isAuthorized } from '../security/authorization.js';
import { authenticationVersion } from '../auth/authentication.service.js';
import { DeviceApprovalsModel } from '../models/device-approvals.model.js';
import { DevicesModel } from '../models/devices.model.js';
import { deviceInput } from './device-input.js';
import { parseDeviceCsv } from './device-csv.js';
import { csvRow, deviceCsvHeader } from './device-csv.js';
import type { DeviceInput } from './device-input.js';

const nativeModels = JSON.parse(
    readFileSync(resolve('config/oxidized-models.json'), 'utf8'),
) as { version: string; models: string[] };

export class DevicesService {
    private readonly model: DevicesModel;
    constructor(
        private readonly database: Database,
        private readonly cipher: CredentialCipher,
    ) {
        this.model = new DevicesModel(database);
    }

    async importCsv(actor: AuthUser, content: string, context: AuditContext) {
        const parsed = parseDeviceCsv(content);

        if ('error' in parsed) {
            return parsed;
        }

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
                !isAuthorized(current, 'inventory') ||
                authenticationVersion(current) !== authenticationVersion(actor)
            ) {
                return { forbidden: true as const };
            }

            const errors = [...parsed.rowErrors];
            const model = new DevicesModel(client);
            let imported = 0;

            for (const record of parsed.records) {
                const values = record.values;

                if (!values.name || !values.ip_address) {
                    errors.push({ row: record.row, error: 'required_fields' });
                    continue;
                }

                if (values.enabled && !['0', '1'].includes(values.enabled)) {
                    errors.push({ row: record.row, error: 'enabled' });
                    continue;
                }

                const invalidLocation = ['group', 'site'].find(
                    (field) => [...(values[field] ?? '')].length > 255,
                );

                if (invalidLocation) {
                    errors.push({ row: record.row, error: invalidLocation });
                    continue;
                }

                const input = deviceInput({
                    name: values.name,
                    hostname: values.hostname,
                    ip_address: values.ip_address,
                    port: values.port || 22,
                    transport: values.transport || 'ssh',
                    manufacturer: values.manufacturer,
                    hardware_model: values.hardware_model,
                    oxidized_model: values.oxidized_model,
                    backup_interval: 3600,
                    timeout: 20,
                });

                if ('error' in input) {
                    errors.push({ row: record.row, error: input.error.field });
                    continue;
                }

                await model.importRecord(
                    input.value,
                    values.group?.trim() || null,
                    values.site?.trim() || null,
                );
                imported++;
            }

            await new AuditModel(client).devicesImported(
                actor.id,
                parsed.rows,
                imported,
                errors.length,
                context,
            );

            return {
                rows: parsed.rows,
                imported,
                invalidRows: errors.length,
                errors: errors.sort((a, b) => a.row - b.row).slice(0, 100),
            };
        });
    }

    async *exportCsv(
        actor: AuthUser,
        locale: string,
        context: AuditContext,
    ): AsyncGenerator<string> {
        await new AuditModel(this.database).devicesExported(actor.id, context);
        const limit = await this.model.exportLimit();
        yield deviceCsvHeader(locale);
        let after = '0';

        while (true) {
            const rows = await this.model.exportBatch(after, limit);

            if (!rows.length) {
                return;
            }

            for (const row of rows) {
                yield csvRow([
                    row.name,
                    row.hostname,
                    row.ip_address,
                    row.port,
                    row.transport,
                    row.manufacturer,
                    row.hardware_model,
                    row.oxidized_model,
                    row.group,
                    row.site,
                    row.enabled ? '1' : '0',
                ]);
            }

            after = rows.at(-1)!.id;
        }
    }

    async create(actor: AuthUser, input: DeviceInput, context: AuditContext) {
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
                !isAuthorized(current, 'inventory') ||
                authenticationVersion(current) !== authenticationVersion(actor)
            ) {
                return { forbidden: true as const };
            }

            const encrypted = { ...input };

            for (const field of [
                'password_override',
                'enable_secret_override',
            ] as const) {
                if (typeof input[field] === 'string') {
                    encrypted[field] = this.cipher.encrypt(input[field]);
                }
            }

            const result = await new DevicesModel(client).create(encrypted);

            if ('id' in result) {
                await new AuditModel(client).deviceCreated(
                    actor.id,
                    result.id,
                    input.name,
                    input.ip_address,
                    context,
                );
            }

            return result;
        });
    }

    async revokeApproval(
        actor: AuthUser,
        id: string,
        context: AuditContext,
    ): Promise<'revoked' | 'missing' | 'forbidden'> {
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

            if (!(await new DevicesModel(client).forUpdate(id))) {
                return 'missing';
            }

            await new DeviceApprovalsModel(client).revoke(id);
            await new AuditModel(client).deviceApprovalRevoked(
                actor.id,
                id,
                context,
            );

            return 'revoked';
        });
    }

    async remove(
        actor: AuthUser,
        id: string,
        context: AuditContext,
    ): Promise<'deleted' | 'missing' | 'forbidden'> {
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
                !isAuthorized(current, 'inventory') ||
                authenticationVersion(current) !== authenticationVersion(actor)
            ) {
                return 'forbidden';
            }

            const model = new DevicesModel(client);

            if (!(await model.forUpdate(id))) {
                return 'missing';
            }

            await model.remove(id);
            await new AuditModel(client).deviceDeleted(actor.id, id, context);

            return 'deleted';
        });
    }

    async update(
        actor: AuthUser,
        id: string,
        input: DeviceInput,
        context: AuditContext,
    ) {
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
                !isAuthorized(current, 'inventory') ||
                authenticationVersion(current) !== authenticationVersion(actor)
            ) {
                return { forbidden: true as const };
            }

            const model = new DevicesModel(client);
            const stored = await model.forUpdate(id);

            if (!stored) {
                return { missing: true as const };
            }

            const encrypted = { ...input };
            let invalidated = false;

            for (const field of [
                'hostname',
                'ip_address',
                'port',
                'transport',
                'credential_profile_id',
                'username_override',
                'oxidized_model',
            ] as const) {
                if (
                    Object.hasOwn(input, field) &&
                    (input[field] ?? null) !== (stored[field] ?? null)
                ) {
                    invalidated = true;
                }
            }

            const customModel = await model.customModelId(input.oxidized_model);

            if (customModel !== stored.custom_model_id) {
                invalidated = true;
            }

            for (const field of [
                'password_override',
                'enable_secret_override',
            ] as const) {
                const value = input[field];

                if (value === undefined || value === null || value === '') {
                    delete encrypted[field];
                    continue;
                }

                const previous = stored[field]
                    ? this.cipher.decrypt(stored[field])
                    : null;

                if (value !== previous) {
                    invalidated = true;
                }

                encrypted[field] = this.cipher.encrypt(value);
            }

            const failure = await model.update(
                id,
                encrypted,
                invalidated,
                customModel,
            );

            if (failure) {
                return failure;
            }

            await new AuditModel(client).deviceUpdated(
                actor.id,
                id,
                Object.keys(input).filter(
                    (field) =>
                        field !== 'password_override' &&
                        field !== 'enable_secret_override',
                ),
                invalidated,
                context,
            );

            return { invalidated };
        });
    }

    async edit(id: string) {
        const stored = await this.model.find(id);

        if (!stored) {
            return null;
        }

        const { password_override, enable_secret_override, ...device } = stored;

        return {
            device: {
                ...device,
                has_password_override:
                    password_override !== null &&
                    this.cipher.decrypt(password_override).trim().length > 0,
                has_enable_secret_override:
                    enable_secret_override !== null &&
                    this.cipher.decrypt(enable_secret_override).trim().length >
                        0,
            },
            options: await this.options(),
        };
    }

    private async options() {
        const { published, ...options } = await this.model.options();

        return {
            ...options,
            oxidizedModels: [
                ...new Set([...nativeModels.models, ...published]),
            ].sort(),
            oxidizedVersion: nativeModels.version,
        };
    }

    async page(search: string, page: number) {
        const [total, data, options] = await Promise.all([
            this.model.count(search),
            this.model.page(search, (page - 1) * 25),
            this.options(),
        ]);
        const lastPage = Math.max(1, Math.ceil(total / 25));
        const url = (value: number) => {
            const query = new URLSearchParams();

            if (search) {
                query.set('search', search);
            }

            query.set('page', String(value));

            return '/devices?' + query.toString();
        };

        return {
            devices: {
                data,
                current_page: page,
                last_page: lastPage,
                per_page: 25,
                total,
                from: data.length ? (page - 1) * 25 + 1 : null,
                to: data.length ? (page - 1) * 25 + data.length : null,
                path: '/devices',
                first_page_url: url(1),
                last_page_url: url(lastPage),
                prev_page_url: page > 1 ? url(page - 1) : null,
                next_page_url: page < lastPage ? url(page + 1) : null,
            },
            filters: { search },
            options,
        };
    }
}
