import type { SqlExecutor } from '../database/database.js';

export class TwoFactorModel {
    constructor(private readonly database: SqlExecutor) {}

    async enable(userId: string, secret: string, codes: string): Promise<void> {
        await this.database.query(
            'UPDATE users SET two_factor_secret = $2, two_factor_recovery_codes = $3, two_factor_confirmed_at = NULL, updated_at = CURRENT_TIMESTAMP WHERE id = $1',
            [userId, secret, codes],
        );
        await this.database.query(
            'DELETE FROM auth_totp_uses WHERE user_id = $1',
            [userId],
        );
    }

    async disable(userId: string): Promise<void> {
        await this.database.query(
            'UPDATE users SET two_factor_secret = NULL, two_factor_recovery_codes = NULL, two_factor_confirmed_at = NULL, updated_at = CURRENT_TIMESTAMP WHERE id = $1',
            [userId],
        );
    }

    async confirm(userId: string, step: number): Promise<boolean> {
        const result = await this.database.query(
            'INSERT INTO auth_totp_uses (user_id, step) VALUES ($1, $2) ON CONFLICT DO NOTHING',
            [userId, step],
        );

        if (result.rowCount !== 1) {
            return false;
        }

        await this.database.query(
            'UPDATE users SET two_factor_confirmed_at = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP WHERE id = $1',
            [userId],
        );

        return true;
    }

    async replaceRecoveryCodes(userId: string, codes: string): Promise<void> {
        await this.database.query(
            'UPDATE users SET two_factor_recovery_codes = $2, updated_at = CURRENT_TIMESTAMP WHERE id = $1',
            [userId, codes],
        );
    }
}
