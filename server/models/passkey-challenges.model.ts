import type { SqlExecutor } from '../database/database.js';

export type PasskeyPurpose = 'login' | 'registration' | 'confirmation';
export type PasskeyChallenge = {
    challenge: string;
    origin: string;
    rp_id: string;
    user_id: string | null;
    authentication_version: string | null;
};

export class PasskeyChallengesModel {
    constructor(private readonly database: SqlExecutor) {}

    async replace(
        sessionKey: string,
        purpose: PasskeyPurpose,
        challenge: PasskeyChallenge,
    ): Promise<void> {
        await this.database.query(
            `INSERT INTO passkey_challenges (session_key, purpose, challenge, origin, rp_id, user_id, authentication_version, expires_at)
            VALUES ($1, $2, $3, $4, $5, $6, $7, CURRENT_TIMESTAMP + INTERVAL '5 minutes')
            ON CONFLICT (session_key, purpose) DO UPDATE SET challenge = EXCLUDED.challenge, origin = EXCLUDED.origin, rp_id = EXCLUDED.rp_id, user_id = EXCLUDED.user_id, authentication_version = EXCLUDED.authentication_version, expires_at = EXCLUDED.expires_at`,
            [
                sessionKey,
                purpose,
                challenge.challenge,
                challenge.origin,
                challenge.rp_id,
                challenge.user_id,
                challenge.authentication_version,
            ],
        );
    }

    async consume(
        sessionKey: string,
        purpose: PasskeyPurpose,
    ): Promise<PasskeyChallenge | null> {
        return (
            (
                await this.database.query<PasskeyChallenge>(
                    `WITH consumed AS (DELETE FROM passkey_challenges WHERE session_key = $1 AND purpose = $2 RETURNING *)
            SELECT challenge, origin, rp_id, user_id, authentication_version FROM consumed WHERE expires_at > CURRENT_TIMESTAMP`,
                    [sessionKey, purpose],
                )
            ).rows[0] ?? null
        );
    }
}
