import { randomUUID } from 'node:crypto';
import type { DeviceInput } from '../devices/device-input.js';
import type { SqlExecutor } from '../database/database.js';

const writableFields = [
    'name',
    'hostname',
    'ip_address',
    'port',
    'transport',
    'manufacturer',
    'hardware_model',
    'oxidized_model',
    'site_id',
    'device_group_id',
    'credential_profile_id',
    'username_override',
    'password_override',
    'enable_secret_override',
    'backup_interval',
    'timeout',
    'remove_secrets',
] as const;

export class DevicesModel {
    constructor(private readonly database: SqlExecutor) {}

    async create(
        input: DeviceInput,
    ): Promise<{ id: string } | { field: string; rule: 'exists' | 'unique' }> {
        const failure = await this.validate(input);

        if (failure) {
            return failure;
        }

        const customModel = await this.customModelId(input.oxidized_model);
        const fields = writableFields;
        const row = (
            await this.database.query<{ id: string }>(
                `INSERT INTO devices (${fields.join(',')},uuid,custom_model_id,enabled,status,approval_status,created_at,updated_at) VALUES (${fields.map((_, index) => '$' + (index + 1)).join(',')},$18,$19,false,'pending','pending',CURRENT_TIMESTAMP,CURRENT_TIMESTAMP) RETURNING id`,
                [
                    ...fields.map((field) => input[field] ?? null),
                    randomUUID(),
                    customModel,
                ],
            )
        ).rows[0]!;

        await this.replaceTags(row.id, input.tags);

        return row;
    }

    private async validate(
        input: DeviceInput,
        id: string | null = null,
    ): Promise<{ field: string; rule: 'exists' | 'unique' } | null> {
        const references = {
            site_id: 'sites',
            device_group_id: 'device_groups',
            credential_profile_id: 'credential_profiles',
        } as const;

        for (const field of Object.keys(references) as Array<
            keyof typeof references
        >) {
            if (
                input[field] &&
                !(
                    await this.database.query(
                        `SELECT id FROM ${references[field]} WHERE id=$1 FOR KEY SHARE`,
                        [input[field]],
                    )
                ).rowCount
            ) {
                return { field, rule: 'exists' };
            }
        }

        if (
            (
                await this.database.query(
                    'SELECT id FROM devices WHERE name=$1 AND deleted_at IS NULL AND ($2::bigint IS NULL OR id<>$2) LIMIT 1',
                    [input.name, id],
                )
            ).rowCount
        ) {
            return { field: 'name', rule: 'unique' };
        }

        return null;
    }

    private async replaceTags(id: string, tags: string[]): Promise<void> {
        await this.database.query('DELETE FROM device_tag WHERE device_id=$1', [
            id,
        ]);

        for (const name of tags) {
            const tag = (
                await this.database.query<{ id: string }>(
                    'INSERT INTO tags (name,created_at,updated_at) VALUES ($1,CURRENT_TIMESTAMP,CURRENT_TIMESTAMP) ON CONFLICT(name) DO UPDATE SET name=EXCLUDED.name RETURNING id',
                    [name],
                )
            ).rows[0]!;
            await this.database.query(
                'INSERT INTO device_tag (device_id,tag_id) VALUES ($1,$2)',
                [id, tag.id],
            );
        }
    }

    private async importLocation(
        table: 'sites' | 'device_groups',
        name: string | null,
    ): Promise<string | null> {
        if (!name) {
            return null;
        }

        await this.database.query(
            'SELECT pg_advisory_xact_lock(hashtext($1))',
            ['catalog-create:' + (table === 'sites' ? 'site' : 'group')],
        );
        const existing = (
            await this.database.query<{ id: string }>(
                `SELECT id FROM ${table} WHERE name=$1 ORDER BY id LIMIT 1 FOR KEY SHARE`,
                [name],
            )
        ).rows[0];

        if (existing) {
            return existing.id;
        }

        return (
            await this.database.query<{ id: string }>(
                `INSERT INTO ${table} (name,created_at,updated_at) VALUES ($1,CURRENT_TIMESTAMP,CURRENT_TIMESTAMP) RETURNING id`,
                [name],
            )
        ).rows[0]!.id;
    }

    async importRecord(
        input: DeviceInput,
        group: string | null,
        site: string | null,
    ): Promise<void> {
        const groupId = await this.importLocation('device_groups', group);
        const siteId = await this.importLocation('sites', site);
        const existing = (
            await this.database.query<{ id: string }>(
                'SELECT id FROM devices WHERE name=$1 AND deleted_at IS NULL ORDER BY id LIMIT 1 FOR UPDATE',
                [input.name],
            )
        ).rows[0];
        const customModel = await this.customModelId(input.oxidized_model);
        const fields = [
            'hostname',
            'ip_address',
            'port',
            'transport',
            'manufacturer',
            'hardware_model',
            'oxidized_model',
        ] as const;

        if (existing) {
            await this.database.query(
                `UPDATE devices SET ${fields.map((field, index) => field + '=$' + (index + 2)).join(',')},device_group_id=$9,site_id=$10,custom_model_id=$11,enabled=false,status='pending',approval_status='pending',approval_fingerprint=NULL,approved_by=NULL,approved_at=NULL,approved_resolved_addresses=NULL,next_collection_at=NULL,updated_at=CURRENT_TIMESTAMP WHERE id=$1`,
                [
                    existing.id,
                    ...fields.map((field) => input[field] ?? null),
                    groupId,
                    siteId,
                    customModel,
                ],
            );
        } else {
            await this.database.query(
                `INSERT INTO devices (name,${fields.join(',')},device_group_id,site_id,custom_model_id,uuid,enabled,status,approval_status,created_at,updated_at) VALUES ($1,${fields.map((_, index) => '$' + (index + 2)).join(',')},$9,$10,$11,$12,false,'pending','pending',CURRENT_TIMESTAMP,CURRENT_TIMESTAMP)`,
                [
                    input.name,
                    ...fields.map((field) => input[field] ?? null),
                    groupId,
                    siteId,
                    customModel,
                    randomUUID(),
                ],
            );
        }
    }

    async exportLimit(): Promise<string> {
        return (
            await this.database.query<{ id: string }>(
                'SELECT COALESCE(MAX(id),0)::text AS id FROM devices WHERE deleted_at IS NULL',
            )
        ).rows[0]!.id;
    }

    async exportBatch(after: string, limit: string) {
        return (
            await this.database.query<{
                id: string;
                name: string;
                hostname: string | null;
                ip_address: string;
                port: number;
                transport: string;
                manufacturer: string | null;
                hardware_model: string | null;
                oxidized_model: string;
                group: string | null;
                site: string | null;
                enabled: boolean;
            }>(
                `SELECT d.id,d.name,d.hostname,d.ip_address,d.port,d.transport,d.manufacturer,d.hardware_model,d.oxidized_model,g.name AS "group",s.name AS site,d.enabled
             FROM devices d LEFT JOIN device_groups g ON g.id=d.device_group_id LEFT JOIN sites s ON s.id=d.site_id
             WHERE d.deleted_at IS NULL AND d.id>$1 AND d.id<=$2 ORDER BY d.id LIMIT 500`,
                [after, limit],
            )
        ).rows;
    }

    async remove(id: string): Promise<void> {
        await this.database.query(
            "UPDATE devices SET enabled=false,status='disabled',deleted_at=CURRENT_TIMESTAMP,updated_at=CURRENT_TIMESTAMP WHERE id=$1",
            [id],
        );
    }

    async customModelId(slug: string): Promise<string | null> {
        return (
            (
                await this.database.query<{ id: string }>(
                    'SELECT id FROM custom_models WHERE slug=$1 FOR KEY SHARE',
                    [slug],
                )
            ).rows[0]?.id ?? null
        );
    }

    async forUpdate(id: string) {
        return (
            (
                await this.database.query<
                    DeviceInput & { custom_model_id: string | null }
                >(
                    'SELECT name,hostname,ip_address,port,transport,credential_profile_id,username_override,password_override,enable_secret_override,oxidized_model,custom_model_id FROM devices WHERE id=$1 AND deleted_at IS NULL FOR UPDATE',
                    [id],
                )
            ).rows[0] ?? null
        );
    }

    async update(
        id: string,
        input: DeviceInput,
        invalidate: boolean,
        customModel: string | null,
    ) {
        const failure = await this.validate(input, id);

        if (failure) {
            return failure;
        }

        const fields = writableFields;
        const present = fields.filter((field) => Object.hasOwn(input, field));
        await this.database.query(
            `UPDATE devices SET ${present.map((field, index) => field + '=$' + (index + 2)).join(',')},custom_model_id=$${present.length + 2},updated_at=CURRENT_TIMESTAMP WHERE id=$1`,
            [id, ...present.map((field) => input[field]), customModel],
        );

        if (invalidate) {
            await this.database.query(
                "UPDATE devices SET enabled=false,status='pending',approval_status='pending',approval_fingerprint=NULL,approved_by=NULL,approved_at=NULL,approved_resolved_addresses=NULL,next_collection_at=NULL WHERE id=$1",
                [id],
            );
        }

        await this.replaceTags(id, input.tags);

        return null;
    }

    async find(id: string) {
        return (
            (
                await this.database.query<{
                    id: string;
                    name: string;
                    hostname: string | null;
                    ip_address: string;
                    port: number;
                    transport: string;
                    manufacturer: string | null;
                    hardware_model: string | null;
                    oxidized_model: string;
                    site_id: string | null;
                    device_group_id: string | null;
                    credential_profile_id: string | null;
                    username_override: string | null;
                    backup_interval: number;
                    timeout: number;
                    enabled: boolean;
                    remove_secrets: boolean | null;
                    approval_status: string;
                    approved_at: Date | null;
                    ssh_host_key_fingerprint: string | null;
                    last_backup_at: Date | null;
                    next_collection_at: Date | null;
                    manual_cooldown_until: Date | null;
                    password_override: string | null;
                    enable_secret_override: string | null;
                    tags: string[];
                }>(
                    `SELECT d.id,d.name,d.hostname,d.ip_address,d.port,d.transport,d.manufacturer,d.hardware_model,
                d.oxidized_model,d.site_id,d.device_group_id,d.credential_profile_id,d.username_override,
                d.backup_interval,d.timeout,d.enabled,d.remove_secrets,d.approval_status,d.ssh_host_key_fingerprint,
                d.approved_at AT TIME ZONE 'UTC' AS approved_at,
                d.last_backup_at AT TIME ZONE 'UTC' AS last_backup_at,
                d.next_collection_at AT TIME ZONE 'UTC' AS next_collection_at,
                d.manual_cooldown_until AT TIME ZONE 'UTC' AS manual_cooldown_until,
                d.password_override,d.enable_secret_override,
                COALESCE((SELECT json_agg(t.name ORDER BY t.name,t.id) FROM tags t JOIN device_tag dt ON dt.tag_id=t.id WHERE dt.device_id=d.id),'[]'::json) AS tags
             FROM devices d WHERE d.id=$1 AND d.deleted_at IS NULL`,
                    [id],
                )
            ).rows[0] ?? null
        );
    }

    async count(search: string): Promise<number> {
        const result = await this.database.query<{ total: number }>(
            "SELECT COUNT(*)::integer AS total FROM devices WHERE deleted_at IS NULL AND ($1='' OR name ILIKE $2 OR ip_address ILIKE $2 OR hostname ILIKE $2)",
            [search, `%${search}%`],
        );

        return result.rows[0]!.total;
    }

    async page(search: string, offset: number) {
        return (
            await this.database.query(
                `SELECT d.id,d.name,d.hostname,d.ip_address,d.port,d.transport,d.oxidized_model,d.status,d.enabled,d.approval_status,
                d.last_backup_at AT TIME ZONE 'UTC' AS last_backup_at,
                d.next_collection_at AT TIME ZONE 'UTC' AS next_collection_at,
                d.manual_cooldown_until AT TIME ZONE 'UTC' AS manual_cooldown_until,
                CASE WHEN g.id IS NULL THEN NULL ELSE json_build_object('id',g.id,'name',g.name) END AS "group",
                CASE WHEN s.id IS NULL THEN NULL ELSE json_build_object('id',s.id,'name',s.name) END AS site,
                CASE WHEN c.id IS NULL THEN NULL ELSE json_build_object('id',c.id,'name',c.name) END AS credentials,
                COALESCE((SELECT json_agg(json_build_object('id',t.id,'name',t.name,'color',t.color) ORDER BY t.name,t.id) FROM tags t JOIN device_tag dt ON dt.tag_id=t.id WHERE dt.device_id=d.id),'[]'::json) AS tags
             FROM devices d LEFT JOIN device_groups g ON g.id=d.device_group_id LEFT JOIN sites s ON s.id=d.site_id LEFT JOIN credential_profiles c ON c.id=d.credential_profile_id
             WHERE d.deleted_at IS NULL AND ($1='' OR d.name ILIKE $2 OR d.ip_address ILIKE $2 OR d.hostname ILIKE $2)
             ORDER BY d.created_at DESC,d.id DESC LIMIT 25 OFFSET $3`,
                [search, `%${search}%`, offset],
            )
        ).rows;
    }

    async options() {
        const [
            groups,
            sites,
            credentials,
            tags,
            manufacturers,
            hardwareModels,
            published,
            settings,
        ] = await Promise.all([
            this.database.query(
                'SELECT id,name FROM device_groups ORDER BY name,id',
            ),
            this.database.query('SELECT id,name FROM sites ORDER BY name,id'),
            this.database.query(
                'SELECT id,name FROM credential_profiles ORDER BY name,id',
            ),
            this.database.query(
                'SELECT id,name,color FROM tags ORDER BY name,id',
            ),
            this.database.query(
                'SELECT id,name FROM manufacturers ORDER BY name,id',
            ),
            this.database.query(
                "SELECT h.id,h.manufacturer_id,h.name,h.oxidized_model, CASE WHEN m.id IS NULL THEN NULL ELSE json_build_object('id',m.id,'name',m.name) END AS manufacturer FROM hardware_models h LEFT JOIN manufacturers m ON m.id=h.manufacturer_id ORDER BY h.name,h.id",
            ),
            this.database.query<{ slug: string }>(
                "SELECT slug FROM custom_models WHERE status='published' ORDER BY slug",
            ),
            this.database.query<{
                backup_interval: number;
                timeout: number;
                telnet: boolean;
            }>(
                "SELECT COALESCE((settings->>'default_backup_interval')::integer,3600) AS backup_interval, COALESCE((settings->>'default_timeout')::integer,20) AS timeout, COALESCE((settings->'dangerous_features'->'telnet'->>'enabled')::boolean,false) AS telnet FROM organizations ORDER BY id LIMIT 1",
            ),
        ]);

        return {
            groups: groups.rows,
            sites: sites.rows,
            credentials: credentials.rows,
            tags: tags.rows,
            manufacturers: manufacturers.rows,
            hardwareModels: hardwareModels.rows,
            published: published.rows.map((row) => row.slug),
            defaults: {
                backup_interval: settings.rows[0]?.backup_interval ?? 3600,
                timeout: settings.rows[0]?.timeout ?? 20,
            },
            telnetEnabled: settings.rows[0]?.telnet ?? false,
        };
    }
}
