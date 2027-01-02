import type { SqlExecutor } from '../database/database.js';

export type PasskeySummary = {
    id: string;
    name: string;
    aaguid: string | null;
    created_at: Date;
    last_used_at: Date | null;
};

export type StoredPasskey = {
    id: string;
    user_id: string;
    credential_id: string;
    credential: Record<string, unknown>;
};

export class PasskeysModel {
    constructor(private readonly database: SqlExecutor) {}

    async create(
        userId: string,
        name: string,
        credential: Record<string, unknown>,
    ): Promise<{ id: string; name: string } | null> {
        return (
            (
                await this.database.query<{ id: string; name: string }>(
                    'INSERT INTO passkeys (user_id, name, credential_id, credential, created_at, updated_at) VALUES ($1, $2, $3, $4, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP) ON CONFLICT (credential_id) DO NOTHING RETURNING id, name',
                    [
                        userId,
                        name,
                        credential.publicKeyCredentialId,
                        JSON.stringify(credential),
                    ],
                )
            ).rows[0] ?? null
        );
    }

    async credentialIds(userId: string): Promise<string[]> {
        return (
            await this.database.query<{ credential_id: string }>(
                'SELECT credential_id FROM passkeys WHERE user_id = $1 ORDER BY id',
                [userId],
            )
        ).rows.map((row) => row.credential_id);
    }

    async findCredential(
        credentialId: string,
        lock = false,
    ): Promise<StoredPasskey | null> {
        return (
            (
                await this.database.query<StoredPasskey>(
                    `SELECT id, user_id, credential_id, credential FROM passkeys WHERE credential_id = $1${lock ? ' FOR UPDATE' : ''}`,
                    [credentialId],
                )
            ).rows[0] ?? null
        );
    }

    async recordUse(
        id: string,
        credential: Record<string, unknown>,
    ): Promise<void> {
        await this.database.query(
            'UPDATE passkeys SET credential = $2, last_used_at = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP WHERE id = $1',
            [id, JSON.stringify(credential)],
        );
    }

    async owner(id: string): Promise<string | null> {
        return (
            (
                await this.database.query<{ user_id: string }>(
                    'SELECT user_id FROM passkeys WHERE id = $1 FOR UPDATE',
                    [id],
                )
            ).rows[0]?.user_id ?? null
        );
    }

    async remove(id: string, userId: string): Promise<void> {
        await this.database.query(
            'DELETE FROM passkeys WHERE id = $1 AND user_id = $2',
            [id, userId],
        );
    }

    async listForUser(userId: string): Promise<PasskeySummary[]> {
        return (
            await this.database.query<PasskeySummary>(
                "SELECT id, name, credential ->> 'aaguid' AS aaguid, created_at AT TIME ZONE 'UTC' AS created_at, last_used_at AT TIME ZONE 'UTC' AS last_used_at FROM passkeys WHERE user_id = $1 ORDER BY created_at DESC, id DESC",
                [userId],
            )
        ).rows;
    }
}
