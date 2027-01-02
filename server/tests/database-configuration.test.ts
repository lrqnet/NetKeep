import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { databaseConfiguration } from '../database/configuration.js';
import { DatabaseError } from '../database/database.js';

test('loads database settings without accepting insecure TLS modes or invalid pool sizes', () => {
    const configuration = databaseConfiguration({
        DB_PASSWORD: 'fictional-example',
        DB_SSLMODE: 'verify-full',
    });
    assert.deepEqual(configuration.ssl, { rejectUnauthorized: true });
    assert.equal(configuration.port, 5432);
    assert.equal(configuration.max, 10);

    for (const invalid of [
        { DB_PORT: '0' },
        { DB_PORT: '65536' },
        { DB_POOL_SIZE: '101' },
        { DB_POOL_SIZE: 'NaN' },
    ]) {
        assert.throws(
            () =>
                databaseConfiguration({
                    DB_PASSWORD: 'fictional-example',
                    ...invalid,
                }),
            /^Error: database_configuration_invalid$/,
        );
    }

    assert.throws(
        () =>
            databaseConfiguration({
                DB_PASSWORD: 'fictional-example',
                DB_SSLMODE: 'require',
            }),
        /^Error: database_sslmode_invalid$/,
    );
    assert.throws(
        () => databaseConfiguration({}),
        /^Error: database_password_unavailable$/,
    );
});

test('reads a mounted database secret and fails closed on missing files', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'netkeep-db-config-'));

    try {
        const path = join(directory, 'example-password');
        await writeFile(path, 'fictional-mounted-password\n', { mode: 0o600 });
        assert.equal(
            databaseConfiguration({
                DB_PASSWORD_FILE: path,
                DB_PASSWORD: 'fictional-fallback',
            }).password,
            'fictional-mounted-password',
        );
        assert.throws(
            () =>
                databaseConfiguration({
                    DB_PASSWORD_FILE: join(directory, 'absent'),
                    DB_PASSWORD: 'fictional-fallback',
                }),
            /^Error: database_password_unavailable$/,
        );
    } finally {
        await rm(directory, { recursive: true, force: true });
    }
});

test('database errors preserve SQLSTATE without sensitive details or causes', () => {
    const error = new DatabaseError({
        code: '23505',
        message: 'fictional-private-value',
        detail: 'fictional-private-row',
    });
    assert.equal(error.code, '23505');
    assert.equal(error.message, 'database_operation_failed');
    assert.equal(error.cause, undefined);
    assert.ok(!JSON.stringify(error).includes('private'));
    assert.ok(!String(error.stack).includes('private'));
    assert.equal(
        new DatabaseError({ code: 'fictional-connection-details' }).code,
        'DB_FAILED',
    );
});
