import type { AuthenticationResponseJSON } from '@simplewebauthn/server';
import type { Database } from '../database/database.js';
import type { AuthUser } from '../models/users.model.js';
import { UsersModel } from '../models/users.model.js';
import { PasskeysModel } from '../models/passkeys.model.js';
import { AuditModel } from '../models/audit.model.js';
import type { AuditContext } from '../models/audit.model.js';
import { PasskeyChallengesService } from './passkey-challenges.service.js';
import { WebAuthnService } from './webauthn.service.js';
import { authenticationVersion } from './authentication.service.js';

export class PasskeyAuthenticationService {
    private readonly challenges: PasskeyChallengesService;
    private readonly webauthn = new WebAuthnService();
    constructor(private readonly database: Database) {
        this.challenges = new PasskeyChallengesService(database);
    }

    async authenticate(
        sessionId: string,
        purpose: 'login' | 'confirmation',
        response: unknown,
        canonicalOrigin: string,
        user: AuthUser | null,
        context: AuditContext,
    ): Promise<AuthUser | null> {
        const challenge = await this.challenges.consume(sessionId, purpose);

        if (!challenge) {
            return null;
        }

        if (
            canonicalOrigin !== challenge.origin ||
            (purpose === 'confirmation' &&
                (!user || challenge.user_id !== user.id)) ||
            (purpose === 'login' && user)
        ) {
            return null;
        }

        if (
            !response ||
            typeof response !== 'object' ||
            !('id' in response) ||
            typeof response.id !== 'string' ||
            !/^[A-Za-z0-9_-]{1,255}$/.test(response.id)
        ) {
            return null;
        }

        const credentialId = response.id;
        const candidate = await new PasskeysModel(this.database).findCredential(
            credentialId,
        );

        if (!candidate) {
            return null;
        }

        return this.database.transaction(async (client) => {
            const current = await new UsersModel(client).findById(
                candidate.user_id,
                true,
            );

            if (
                !current?.is_active ||
                (purpose === 'confirmation' &&
                    (current.id !== challenge.user_id ||
                        authenticationVersion(current) !==
                            challenge.authentication_version))
            ) {
                return null;
            }

            const model = new PasskeysModel(client);
            const stored = await model.findCredential(credentialId, true);

            if (!stored || stored.user_id !== current.id) {
                return null;
            }

            let updated: Record<string, unknown>;

            try {
                updated = await this.webauthn.authenticate(
                    response as AuthenticationResponseJSON,
                    stored.credential,
                    credentialId,
                    {
                        challenge: challenge.challenge,
                        origin: challenge.origin,
                        rpId: challenge.rp_id,
                    },
                );
            } catch {
                return null;
            }

            await model.recordUse(stored.id, updated);
            await new AuditModel(client).passkeyVerified(
                current.id,
                stored.id,
                purpose,
                context,
            );

            return current;
        });
    }
}
