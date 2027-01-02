import { readFileSync } from 'node:fs';
import type { PoolConfig } from 'pg';

export function databaseConfiguration(
    environment: NodeJS.ProcessEnv = process.env,
): PoolConfig {
    const port = Number(environment.DB_PORT ?? 5432);
    const max = Number(environment.DB_POOL_SIZE ?? 10);

    if (
        !Number.isInteger(port) ||
        port < 1 ||
        port > 65535 ||
        !Number.isInteger(max) ||
        max < 1 ||
        max > 100
    ) {
        throw new Error('database_configuration_invalid');
    }

    const sslMode = environment.DB_SSLMODE ?? 'disable';

    if (!['disable', 'verify-full'].includes(sslMode)) {
        throw new Error('database_sslmode_invalid');
    }

    let password = environment.DB_PASSWORD;

    if (environment.DB_PASSWORD_FILE) {
        try {
            password = readFileSync(
                environment.DB_PASSWORD_FILE,
                'utf8',
            ).trimEnd();
        } catch {
            throw new Error('database_password_unavailable');
        }
    }

    if (!password) {
        throw new Error('database_password_unavailable');
    }

    return {
        host: environment.DB_HOST ?? '127.0.0.1',
        port,
        database: environment.DB_DATABASE ?? 'netkeep',
        user: environment.DB_USERNAME ?? 'netkeep',
        password,
        max,
        ssl: sslMode === 'verify-full' ? { rejectUnauthorized: true } : false,
    };
}
