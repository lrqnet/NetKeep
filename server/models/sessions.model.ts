import { createHash } from 'node:crypto';
import type { SqlExecutor } from '../database/database.js';

export class SessionsModel {
    constructor(private readonly database: SqlExecutor) {}

    async revokeAll(userId: string): Promise<void> {
        await this.database.query(
            "DELETE FROM web_sessions WHERE payload ->> 'userId' = $1 OR payload ->> 'pendingUserId' = $1",
            [userId],
        );
        await this.database.query('DELETE FROM sessions WHERE user_id = $1', [
            userId,
        ]);
    }

    async revokeOthers(
        userId: string,
        currentSessionId: string,
    ): Promise<void> {
        const key = createHash('sha256').update(currentSessionId).digest('hex');
        await this.database.query(
            "DELETE FROM web_sessions WHERE payload ->> 'userId' = $1 AND id <> $2",
            [userId, key],
        );
        await this.database.query('DELETE FROM sessions WHERE user_id = $1', [
            userId,
        ]);
    }
}
