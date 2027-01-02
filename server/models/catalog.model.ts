import type { CatalogInput } from '../catalog/catalog-input.js';
import type { SqlExecutor } from '../database/database.js';

export const catalogTables = {
    site: 'sites',
    group: 'device_groups',
    tag: 'tags',
    manufacturer: 'manufacturers',
    hardware_model: 'hardware_models',
} as const;

export type CatalogKind = keyof typeof catalogTables;

export function isCatalogKind(value: string): value is CatalogKind {
    return Object.hasOwn(catalogTables, value);
}

export class CatalogModel {
    constructor(private readonly database: SqlExecutor) {}

    async create(
        kind: CatalogKind,
        input: CatalogInput,
    ): Promise<{ id: string; name: string } | null> {
        await this.database.query(
            'SELECT pg_advisory_xact_lock(hashtext($1))',
            ['catalog-create:' + kind],
        );
        const table = catalogTables[kind];
        const duplicate = await this.database.query(
            `SELECT id FROM ${table} WHERE name = $1${kind === 'hardware_model' ? ' AND manufacturer_id IS NOT DISTINCT FROM $2::bigint' : ''}`,
            kind === 'hardware_model'
                ? [input.name, input.manufacturer_id]
                : [input.name],
        );

        if (duplicate.rowCount) {
            return null;
        }

        const fields = {
            site: ['name', 'location', 'description'],
            group: ['name', 'description', 'remove_secrets'],
            tag: ['name', 'color'],
            manufacturer: ['name', 'website'],
            hardware_model: ['name', 'manufacturer_id', 'oxidized_model'],
        }[kind];

        return (
            await this.database.query<{ id: string; name: string }>(
                `INSERT INTO ${table} (${fields.join(', ')}, created_at, updated_at) VALUES (${fields.map((_, index) => '$' + (index + 1)).join(', ')}, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP) RETURNING id, name`,
                fields.map((field) => input[field]),
            )
        ).rows[0]!;
    }

    async manufacturerExists(id: string): Promise<boolean> {
        return Boolean(
            (
                await this.database.query(
                    'SELECT id FROM manufacturers WHERE id = $1 FOR KEY SHARE',
                    [id],
                )
            ).rowCount,
        );
    }

    async remove(
        kind: CatalogKind,
        id: string,
    ): Promise<{ id: string; name: string } | null> {
        return (
            (
                await this.database.query<{ id: string; name: string }>(
                    `DELETE FROM ${catalogTables[kind]} WHERE id = $1 RETURNING id, name`,
                    [id],
                )
            ).rows[0] ?? null
        );
    }

    async sites() {
        return (
            await this.database.query(
                "SELECT id, name, location, description, created_at AT TIME ZONE 'UTC' AS created_at, updated_at AT TIME ZONE 'UTC' AS updated_at FROM sites ORDER BY name, id",
            )
        ).rows;
    }

    async groups() {
        return (
            await this.database.query(
                "SELECT id, name, description, remove_secrets, created_at AT TIME ZONE 'UTC' AS created_at, updated_at AT TIME ZONE 'UTC' AS updated_at FROM device_groups ORDER BY name, id",
            )
        ).rows;
    }

    async tags() {
        return (
            await this.database.query(
                "SELECT id, name, color, created_at AT TIME ZONE 'UTC' AS created_at, updated_at AT TIME ZONE 'UTC' AS updated_at FROM tags ORDER BY name, id",
            )
        ).rows;
    }

    async manufacturers() {
        return (
            await this.database.query(
                "SELECT id, name, website, created_at AT TIME ZONE 'UTC' AS created_at, updated_at AT TIME ZONE 'UTC' AS updated_at FROM manufacturers ORDER BY name, id",
            )
        ).rows;
    }

    async hardwareModels() {
        return (
            await this.database.query(
                "SELECT h.id, h.name, h.manufacturer_id, h.oxidized_model, h.created_at AT TIME ZONE 'UTC' AS created_at, h.updated_at AT TIME ZONE 'UTC' AS updated_at, CASE WHEN m.id IS NULL THEN NULL ELSE json_build_object('id', m.id, 'name', m.name) END AS manufacturer FROM hardware_models h LEFT JOIN manufacturers m ON m.id = h.manufacturer_id ORDER BY h.name, h.id",
            )
        ).rows;
    }
}
