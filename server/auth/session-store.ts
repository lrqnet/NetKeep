import { createHash } from 'node:crypto';
import { Store } from 'express-session';
import type { SessionData } from 'express-session';
import type { Database } from '../database/database.js';

declare module 'express-session' {
    interface SessionData {
        userId?: string;
        pendingUserId?: string;
        pendingSince?: number;
        pendingRemember?: boolean;
        csrf?: string;
        confirmedAt?: number;
        intended?: string;
        errors?: Record<string, string>;
        locale?: string;
        twoFactorEmptyAt?: number;
        twoFactorConfirmingAt?: number;
        flash?: {
            toast: { type: 'success' | 'error' | 'warning'; message: string };
        };
    }
}

type Callback = (error?: Error | null) => void;

export class SessionStore extends Store {
    constructor(
        private readonly database: Database,
        private readonly lifetime: number,
    ) {
        super();
    }

    override get(
        id: string,
        callback: (error: Error | null, session?: SessionData | null) => void,
    ): void {
        void this.database
            .query<{ payload: SessionData }>(
                'SELECT payload FROM web_sessions WHERE id = $1 AND expires_at > CURRENT_TIMESTAMP',
                [this.key(id)],
            )
            .then(
                ({ rows }) => callback(null, rows[0]?.payload ?? null),
                () => callback(new Error('session_read_failed')),
            );
    }

    override set(id: string, session: SessionData, callback?: Callback): void {
        void this.database
            .query(
                'INSERT INTO web_sessions (id, payload, expires_at) VALUES ($1, $2, $3) ON CONFLICT (id) DO UPDATE SET payload = EXCLUDED.payload, expires_at = EXCLUDED.expires_at',
                [this.key(id), JSON.stringify(session), this.expiry(session)],
            )
            .then(
                () => callback?.(),
                () => callback?.(new Error('session_write_failed')),
            );
    }

    override destroy(id: string, callback?: Callback): void {
        void this.database
            .query('DELETE FROM web_sessions WHERE id = $1', [this.key(id)])
            .then(
                () => callback?.(),
                () => callback?.(new Error('session_delete_failed')),
            );
    }

    override touch(
        id: string,
        session: SessionData,
        callback?: Callback,
    ): void {
        void this.database
            .query(
                'UPDATE web_sessions SET expires_at = $2 WHERE id = $1 AND expires_at > CURRENT_TIMESTAMP',
                [this.key(id), this.expiry(session)],
            )
            .then(
                () => callback?.(),
                () => callback?.(new Error('session_write_failed')),
            );
    }

    private key(id: string): string {
        return createHash('sha256').update(id).digest('hex');
    }

    private expiry(session: SessionData): Date {
        return session.cookie.expires
            ? new Date(session.cookie.expires)
            : new Date(Date.now() + this.lifetime);
    }
}
