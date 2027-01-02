import { createHash, createHmac } from 'node:crypto';
import { generateRegistrationOptions } from '@simplewebauthn/server';
import type { RegistrationResponseJSON } from '@simplewebauthn/server';
import type { Database } from '../database/database.js';
import { UsersModel } from '../models/users.model.js';
import type { AuthUser } from '../models/users.model.js';
import { PasskeysModel } from '../models/passkeys.model.js';
import { AuditModel } from '../models/audit.model.js';
import type { AuditContext } from '../models/audit.model.js';
import { authenticationVersion } from './authentication.service.js';
import { PasskeyChallengesService } from './passkey-challenges.service.js';
import { WebAuthnService } from './webauthn.service.js';

export class PasskeyRegistrationService {
    private readonly challenges: PasskeyChallengesService;
    constructor(
        private readonly database: Database,
        private readonly secret: string,
    ) {
        this.challenges = new PasskeyChallengesService(database);
    }

    private handle(user: AuthUser): Buffer {
        return createHmac('sha256', this.secret)
            .update(`users|${user.id}`)
            .digest();
    }

    private version(user: AuthUser): string {
        return createHash('sha256')
            .update(
                JSON.stringify([
                    authenticationVersion(user),
                    this.handle(user).toString('base64url'),
                ]),
            )
            .digest('hex');
    }

    async options(sessionId: string, origin: string, user: AuthUser) {
        const issued = await this.challenges.issue(sessionId, origin, {
            purpose: 'registration',
            userId: user.id,
            authenticationVersion: this.version(user),
        });
        const ids = await new PasskeysModel(this.database).credentialIds(
            user.id,
        );

        return generateRegistrationOptions({
            rpName: 'NetKeep',
            rpID: issued.rp_id,
            userName: user.email,
            userDisplayName: user.name,
            userID: new Uint8Array(this.handle(user)),
            challenge: Buffer.from(issued.challenge, 'base64url'),
            timeout: 60000,
            attestationType: 'none',
            authenticatorSelection: {
                residentKey: 'required',
                userVerification: 'required',
            },
            supportedAlgorithmIDs: [-7, -257],
            excludeCredentials: ids.map((id) => ({ id })),
        });
    }

    async register(
        sessionId: string,
        origin: string,
        user: AuthUser,
        name: unknown,
        credential: unknown,
        context: AuditContext,
    ) {
        const challenge = await this.challenges.consume(
            sessionId,
            'registration',
        );

        if (
            !challenge ||
            challenge.origin !== origin ||
            challenge.user_id !== user.id ||
            typeof name !== 'string' ||
            !name.trim() ||
            [...name].length > 255 ||
            !credential ||
            typeof credential !== 'object'
        ) {
            return null;
        }

        return this.database.transaction(async (client) => {
            const current = await new UsersModel(client).findById(
                user.id,
                true,
            );

            if (
                !current?.is_active ||
                this.version(current) !== challenge.authentication_version ||
                authenticationVersion(current) !== authenticationVersion(user)
            ) {
                return null;
            }

            let stored: Record<string, unknown>;

            try {
                stored = await new WebAuthnService().register(
                    credential as RegistrationResponseJSON,
                    this.handle(current).toString('base64url'),
                    {
                        challenge: challenge.challenge,
                        origin: challenge.origin,
                        rpId: challenge.rp_id,
                    },
                );
            } catch {
                return null;
            }

            const created = await new PasskeysModel(client).create(
                user.id,
                name.trim(),
                stored,
            );

            if (!created) {
                return null;
            }

            await new AuditModel(client).passkeyRegistered(
                user.id,
                created.id,
                context,
            );

            return created;
        });
    }
}
