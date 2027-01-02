import { Pool } from 'pg';
import type { PoolClient, PoolConfig, QueryResult, QueryResultRow } from 'pg';

export class DatabaseError extends Error {
    readonly code: string;

    constructor(error: unknown) {
        super('database_operation_failed');
        this.code =
            typeof error === 'object' &&
            error !== null &&
            'code' in error &&
            typeof error.code === 'string' &&
            /^[A-Z0-9]{5}$/.test(error.code)
                ? error.code
                : 'DB_FAILED';
    }
}

export interface SqlExecutor {
    query<Row extends QueryResultRow = QueryResultRow>(
        text: string,
        values?: unknown[],
    ): Promise<QueryResult<Row>>;
}

export class Database implements SqlExecutor {
    readonly #pool: Pool;
    #closing?: Promise<void>;

    constructor(configuration: PoolConfig) {
        this.#pool = new Pool({
            max: 10,
            connectionTimeoutMillis: 5000,
            idleTimeoutMillis: 30000,
            statement_timeout: 30000,
            application_name: 'netkeep',
            ...configuration,
        });
        this.#pool.on('error', () => {
            process.stderr.write('database_pool_error\n');
        });
    }

    async query<Row extends QueryResultRow = QueryResultRow>(
        text: string,
        values: unknown[] = [],
    ): Promise<QueryResult<Row>> {
        try {
            return await this.#pool.query<Row>(text, values);
        } catch (error) {
            throw new DatabaseError(error);
        }
    }

    async transaction<Result>(
        operation: (client: PoolClient) => Promise<Result>,
    ): Promise<Result> {
        const client = await this.#pool.connect().catch((error: unknown) => {
            throw new DatabaseError(error);
        });
        let failed = false;

        try {
            await client.query('BEGIN');
            const result = await operation(client);
            await client.query('COMMIT');

            return result;
        } catch (error) {
            try {
                await client.query('ROLLBACK');
            } catch {
                failed = true;
            }

            if (
                error instanceof Error &&
                error.message.startsWith('database_migration_')
            ) {
                throw error;
            }

            throw new DatabaseError(error);
        } finally {
            client.release(failed);
        }
    }

    async close(): Promise<void> {
        this.#closing ??= this.#pool.end();
        await this.#closing;
    }

    async onModuleDestroy(): Promise<void> {
        await this.close();
    }
}
