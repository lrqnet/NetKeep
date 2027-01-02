import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { Migrator } from '../database/migrator.js';
import { migrations } from '../database/migrations.js';
import { isolatedDatabase } from './helpers/database.js';

const connectionString = process.env.NETKEEP_TEST_DATABASE_URL;

test(
    'creates the complete schema matching the previous backend and serializes concurrent migrations',
    { skip: !connectionString },
    async () => {
        await isolatedDatabase(async (database) => {
            const results = await Promise.all([
                new Migrator(database).run(),
                new Migrator(database).run(),
            ]);
            assert.equal(results.flat().length, migrations.length);
            const { rows } =
                await database.query(`SELECT table_name, column_name, ordinal_position,
            column_default, is_nullable, data_type, character_maximum_length
            FROM information_schema.columns
            WHERE table_schema = current_schema() AND table_name NOT IN ('netkeep_migrations', 'web_sessions', 'auth_rate_limits', 'auth_totp_uses', 'passkey_challenges')
            ORDER BY table_name, ordinal_position`);
            const expected: Array<Record<string, unknown>> = JSON.parse(
                await readFile(
                    'server/tests/fixtures/schema-columns.json',
                    'utf8',
                ),
            );
            const website = expected.find(
                (column) =>
                    column.table_name === 'manufacturers' &&
                    column.column_name === 'website',
            );
            assert.ok(website);
            website.character_maximum_length = 1000;
            const attempt = rows.find(
                (column) =>
                    column.table_name === 'devices' &&
                    column.column_name === 'approval_attempt',
            );
            assert.deepEqual(attempt, {
                table_name: 'devices',
                column_name: 'approval_attempt',
                ordinal_position:
                    Math.max(
                        ...expected
                            .filter((column) => column.table_name === 'devices')
                            .map((column) => Number(column.ordinal_position)),
                    ) + 1,
                column_default: null,
                is_nullable: 'YES',
                data_type: 'uuid',
                character_maximum_length: null,
            });
            assert.deepEqual(
                rows.filter((column) => column !== attempt),
                expected,
            );
            assert.deepEqual(await new Migrator(database).run(), []);
        });
    },
);

test(
    'preserves existing data and adopts the migration ledger from an existing installation',
    { skip: !connectionString },
    async () => {
        await isolatedDatabase(async (database) => {
            for (const migration of migrations) {
                for (const statement of migration.statements) {
                    await database.query(statement);
                }
            }

            await database.query(
                'CREATE TABLE migrations (id serial PRIMARY KEY, migration varchar(255) NOT NULL, batch integer NOT NULL)',
            );

            for (const migration of migrations) {
                await database.query(
                    'INSERT INTO migrations (migration, batch) VALUES ($1, 1)',
                    [migration.name],
                );
            }

            await database.query(
                "INSERT INTO users (name, email, password, role) VALUES ('Example Owner', 'owner@example.test', 'fictional-password-hash', 'owner')",
            );
            assert.deepEqual(await new Migrator(database).run(), []);
            assert.equal(
                (
                    await database.query(
                        'SELECT count(*)::int AS count FROM users',
                    )
                ).rows[0]?.count,
                1,
            );
            assert.equal(
                (
                    await database.query(
                        'SELECT count(*)::int AS count FROM netkeep_migrations',
                    )
                ).rows[0]?.count,
                migrations.length,
            );
        });
    },
);

test(
    'retains owner uniqueness and case-insensitive email uniqueness',
    { skip: !connectionString },
    async () => {
        await isolatedDatabase(async (database) => {
            await new Migrator(database).run();
            await database.query(
                "INSERT INTO users (name, email, password, role) VALUES ('Example Owner', 'owner@example.test', 'fictional-password-hash', 'owner')",
            );
            await assert.rejects(
                database.query(
                    "INSERT INTO users (name, email, password, role) VALUES ('Example Other', 'other@example.test', 'fictional-password-hash', 'owner')",
                ),
                { code: '23505' },
            );
            await assert.rejects(
                database.query(
                    "INSERT INTO users (name, email, password, role) VALUES ('Example Viewer', 'OWNER@example.test', 'fictional-password-hash', 'viewer')",
                ),
                { code: '23505' },
            );
        });
    },
);

test(
    'rolls back a failing migration and rejects changed migration definitions',
    { skip: !connectionString },
    async () => {
        await isolatedDatabase(async (database) => {
            await assert.rejects(
                new Migrator(database).run([
                    {
                        name: 'failing',
                        statements: [
                            'CREATE TABLE example (id integer)',
                            'SELECT missing_column FROM example',
                        ],
                    },
                ]),
            );
            assert.equal(
                (await database.query("SELECT to_regclass('example') AS name"))
                    .rows[0]?.name,
                null,
            );
            await new Migrator(database).run([
                {
                    name: 'first',
                    statements: ['CREATE TABLE example (id integer)'],
                },
            ]);
            await assert.rejects(
                new Migrator(database).run([
                    {
                        name: 'first',
                        statements: ['CREATE TABLE example (id bigint)'],
                    },
                ]),
                /^Error: database_migration_checksum_mismatch$/,
            );
            await assert.rejects(
                new Migrator(database).run([]),
                /^Error: database_migration_version_unsupported$/,
            );
        });
    },
);

test(
    'disables prior automatic updates while preserving unrelated organization settings',
    { skip: !connectionString },
    async () => {
        await isolatedDatabase(async (database) => {
            const boundary = migrations.findIndex((migration) =>
                migration.name.startsWith('2026_07_21'),
            );
            const migrator = new Migrator(database);
            await migrator.run(migrations.slice(0, boundary));
            await database.query(
                "INSERT INTO organizations (name, slug, settings) VALUES ($1, 'example', $2)",
                [
                    'Example Organization',
                    JSON.stringify({
                        other: true,
                        auto_update: true,
                        dangerous_features: {
                            other: { enabled: true },
                            automatic_updates: {
                                enabled: true,
                                accepted_by: 1,
                                accepted_at: '2026-01-01',
                                preserved: 'example',
                            },
                        },
                    }),
                ],
            );
            await migrator.run();
            const settings = (
                await database.query('SELECT settings FROM organizations')
            ).rows[0]?.settings;
            assert.deepEqual(settings, {
                other: true,
                auto_update: false,
                dangerous_features: {
                    other: { enabled: true },
                    automatic_updates: {
                        enabled: false,
                        accepted_by: null,
                        accepted_at: null,
                        preserved: 'example',
                    },
                },
            });
        });
    },
);

test(
    'expands existing manufacturer URLs without losing data and enforces the new limit',
    { skip: !connectionString },
    async () => {
        await isolatedDatabase(async (database) => {
            const boundary = migrations.findIndex(
                (migration) =>
                    migration.name ===
                    '2026_10_21_000200_expand_manufacturer_website',
            );
            assert.ok(boundary >= 0);
            const definitions = migrations.slice(0, boundary + 1);
            const previous = definitions.slice(0, -1);
            await new Migrator(database).run(previous);
            await database.query(
                "INSERT INTO manufacturers (name, website) VALUES ('Example Existing', 'https://example.test')",
            );
            const applied = await new Migrator(database).run(definitions);
            assert.deepEqual(applied, [
                '2026_10_21_000200_expand_manufacturer_website',
            ]);
            assert.equal(
                (
                    await database.query(
                        "SELECT website FROM manufacturers WHERE name='Example Existing'",
                    )
                ).rows[0]!.website,
                'https://example.test',
            );
            const prefix = 'https://example.test/';
            const url = prefix + 'a'.repeat(1000 - prefix.length);
            await database.query(
                "INSERT INTO manufacturers (name, website) VALUES ('Example Long', $1)",
                [url],
            );
            assert.equal(
                (
                    await database.query(
                        "SELECT website FROM manufacturers WHERE name='Example Long'",
                    )
                ).rows[0]!.website,
                url,
            );
            await assert.rejects(
                database.query(
                    "INSERT INTO manufacturers (name, website) VALUES ('Example Too Long', $1)",
                    [url + 'a'],
                ),
                { code: '22001' },
            );
            assert.deepEqual(await new Migrator(database).run(definitions), []);
        });
    },
);

test(
    'approval attempt migration preserves existing approved devices',
    { skip: !connectionString },
    async () => {
        await isolatedDatabase(async (database) => {
            const boundary = migrations.findIndex(
                (migration) =>
                    migration.name ===
                    '2026_10_21_000300_add_device_approval_attempt',
            );
            assert.ok(boundary >= 0);
            const definitions = migrations.slice(0, boundary + 1);
            await new Migrator(database).run(definitions.slice(0, -1));
            await database.query(
                "INSERT INTO devices (uuid,name,ip_address,oxidized_model,enabled,approval_status,approval_fingerprint) VALUES ('00000000-0000-4000-8000-000000000001','Example Router','192.0.2.10','ios',true,'approved','example-previous-fingerprint')",
            );
            assert.deepEqual(await new Migrator(database).run(definitions), [
                '2026_10_21_000300_add_device_approval_attempt',
            ]);
            assert.deepEqual(
                (
                    await database.query(
                        'SELECT enabled,approval_status,approval_fingerprint,approval_attempt FROM devices',
                    )
                ).rows[0],
                {
                    enabled: true,
                    approval_status: 'approved',
                    approval_fingerprint: 'example-previous-fingerprint',
                    approval_attempt: null,
                },
            );
        });
    },
);
