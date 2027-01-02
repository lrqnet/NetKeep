import type { SqlExecutor } from '../database/database.js';

export class PasswordResetTokensModel {
    constructor(private readonly database: SqlExecutor) {}

    async find(
        email: string,
    ): Promise<{ token: string; valid: boolean; recent: boolean } | null> {
        return (
            (
                await this.database.query<{
                    token: string;
                    valid: boolean;
                    recent: boolean;
                }>(
                    "SELECT token, created_at > (CURRENT_TIMESTAMP AT TIME ZONE 'UTC') - INTERVAL '60 minutes' AS valid, created_at > (CURRENT_TIMESTAMP AT TIME ZONE 'UTC') - INTERVAL '60 seconds' AS recent FROM password_reset_tokens WHERE email = $1 FOR UPDATE",
                    [email],
                )
            ).rows[0] ?? null
        );
    }

    async replace(email: string, token: string): Promise<void> {
        await this.database.query(
            "INSERT INTO password_reset_tokens (email, token, created_at) VALUES ($1, $2, CURRENT_TIMESTAMP AT TIME ZONE 'UTC') ON CONFLICT (email) DO UPDATE SET token = EXCLUDED.token, created_at = EXCLUDED.created_at",
            [email, token],
        );
    }

    async remove(email: string): Promise<void> {
        await this.database.query(
            'DELETE FROM password_reset_tokens WHERE email = $1',
            [email],
        );
    }
}
