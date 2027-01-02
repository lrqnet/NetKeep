import { createHash } from 'node:crypto';
import type { Database } from './database.js';
import { migrations } from './migrations.js';
import type { Migration } from './migrations.js';

export class Migrator {
    constructor(private readonly database: Database) {}

    async run(
        definitions: readonly Migration[] = migrations,
    ): Promise<string[]> {
        return this.database.transaction(async (client) => {
            await client.query('SELECT pg_advisory_xact_lock(714238991)');
            await client.query(`CREATE TABLE IF NOT EXISTS netkeep_migrations (
                name varchar(255) PRIMARY KEY,
                checksum char(64) NOT NULL,
                applied_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP
            )`);
            const { rows } = await client.query<{
                name: string;
                checksum: string;
            }>('SELECT name, checksum FROM netkeep_migrations');
            const applied = new Map(
                rows.map((row) => [row.name, row.checksum]),
            );
            const legacyExists = await client.query<{ exists: boolean }>(
                "SELECT to_regclass('migrations') IS NOT NULL AS exists",
            );
            const legacy = legacyExists.rows[0]?.exists
                ? (
                      await client.query<{ migration: string }>(
                          'SELECT migration FROM migrations',
                      )
                  ).rows.map((row) => row.migration)
                : [];
            const known = new Set(
                definitions.map((migration) => migration.name),
            );

            if (
                [...applied.keys(), ...legacy].some((name) => !known.has(name))
            ) {
                throw new Error('database_migration_version_unsupported');
            }

            const executed: string[] = [];

            for (const migration of definitions) {
                const checksum = createHash('sha256')
                    .update(JSON.stringify(migration.statements))
                    .digest('hex');
                const stored = applied.get(migration.name);

                if (stored) {
                    if (stored !== checksum) {
                        throw new Error('database_migration_checksum_mismatch');
                    }

                    continue;
                }

                if (!legacy.includes(migration.name)) {
                    for (const statement of migration.statements) {
                        await client.query(statement);
                    }

                    executed.push(migration.name);
                }

                await client.query(
                    'INSERT INTO netkeep_migrations (name, checksum) VALUES ($1, $2)',
                    [migration.name, checksum],
                );
            }

            return executed;
        });
    }
}
