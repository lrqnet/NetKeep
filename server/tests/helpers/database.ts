import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { Database } from '../../database/database.js';
const connectionString = process.env.NETKEEP_TEST_DATABASE_URL;

export async function isolatedDatabase(
    operation: (database: Database) => Promise<void>,
): Promise<void> {
    assert.ok(connectionString);
    const databaseName = new URL(connectionString).pathname.slice(1);
    assert.match(databaseName, /_test$/);
    const schema = `test_${randomBytes(12).toString('hex')}`;
    const admin = new Database({ connectionString });
    await admin.query(`CREATE SCHEMA ${schema}`);
    const database = new Database({
        connectionString,
        options: `-c search_path=${schema}`,
    });

    try {
        await operation(database);
    } finally {
        await database.close();
        await admin.query(`DROP SCHEMA ${schema} CASCADE`);
        await admin.close();
    }
}
