import { createHash, randomBytes } from 'node:crypto';
import type { Database } from '../database/database.js';
import { PasskeyChallengesModel } from '../models/passkey-challenges.model.js';
import type {
    PasskeyChallenge,
    PasskeyPurpose,
} from '../models/passkey-challenges.model.js';

type ChallengeIdentity =
    | { purpose: 'login'; userId?: never; authenticationVersion?: never }
    | {
          purpose: 'registration' | 'confirmation';
          userId: string;
          authenticationVersion: string;
      };

export class PasskeyChallengesService {
    private readonly model: PasskeyChallengesModel;
    constructor(database: Database) {
        this.model = new PasskeyChallengesModel(database);
    }

    async issue(
        sessionId: string,
        canonicalOrigin: string,
        identity: ChallengeIdentity,
    ): Promise<PasskeyChallenge> {
        let canonical: URL;

        try {
            canonical = new URL(canonicalOrigin);
        } catch {
            throw new Error('passkey_origin_invalid');
        }

        if (
            canonical.protocol !== 'https:' ||
            canonical.username ||
            canonical.password ||
            canonical.pathname !== '/' ||
            canonical.search ||
            canonical.hash
        ) {
            throw new Error('passkey_origin_invalid');
        }

        if (
            identity.purpose !== 'login' &&
            (!/^[1-9]\d*$/.test(identity.userId) ||
                !/^[a-f0-9]{64}$/.test(identity.authenticationVersion))
        ) {
            throw new Error('passkey_identity_invalid');
        }

        const challenge = {
            challenge: randomBytes(32).toString('base64url'),
            origin: canonical.origin,
            rp_id: canonical.hostname,
            user_id: identity.userId ?? null,
            authentication_version: identity.authenticationVersion ?? null,
        };
        await this.model.replace(
            this.sessionKey(sessionId),
            identity.purpose,
            challenge,
        );

        return challenge;
    }

    async consume(
        sessionId: string,
        purpose: PasskeyPurpose,
    ): Promise<PasskeyChallenge | null> {
        return this.model.consume(this.sessionKey(sessionId), purpose);
    }

    private sessionKey(sessionId: string): string {
        if (!sessionId) {
            throw new Error('passkey_session_invalid');
        }

        return createHash('sha256').update(sessionId).digest('hex');
    }
}
