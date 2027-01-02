import {
    verifyAuthenticationResponse,
    verifyRegistrationResponse,
} from '@simplewebauthn/server';
import type {
    AuthenticationResponseJSON,
    RegistrationResponseJSON,
} from '@simplewebauthn/server';
import { PasskeyCredential } from './passkey-credential.js';

export type PasskeyExpectation = {
    challenge: string;
    origin: string;
    rpId: string;
};

export class WebAuthnService {
    async register(
        response: RegistrationResponseJSON,
        userHandle: string,
        expected: PasskeyExpectation,
    ): Promise<Record<string, unknown>> {
        try {
            const result = await verifyRegistrationResponse({
                response,
                expectedChallenge: expected.challenge,
                expectedOrigin: expected.origin,
                expectedRPID: expected.rpId,
                requireUserPresence: true,
                requireUserVerification: true,
                supportedAlgorithmIDs: [-7, -257],
            });

            if (!result.verified || result.registrationInfo.fmt !== 'none') {
                throw new Error('passkey_verification_failed');
            }

            const info = result.registrationInfo;

            if (
                response.id !== info.credential.id ||
                response.rawId !== info.credential.id ||
                response.id.length > 255
            ) {
                throw new Error('passkey_verification_failed');
            }

            const stored = {
                publicKeyCredentialId: info.credential.id,
                type: info.credentialType,
                transports: info.credential.transports ?? [],
                attestationType: info.fmt,
                trustPath: [],
                aaguid: info.aaguid,
                credentialPublicKey: Buffer.from(
                    info.credential.publicKey,
                ).toString('base64url'),
                userHandle,
                counter: info.credential.counter,
                backupEligible: info.credentialDeviceType === 'multiDevice',
                backupStatus: info.credentialBackedUp,
                uvInitialized: info.userVerified,
            };
            new PasskeyCredential(stored, info.credential.id);

            return stored;
        } catch {
            throw new Error('passkey_verification_failed');
        }
    }

    async authenticate(
        response: AuthenticationResponseJSON,
        stored: Record<string, unknown>,
        credentialId: string,
        expected: PasskeyExpectation,
    ): Promise<Record<string, unknown>> {
        try {
            const source = new PasskeyCredential(stored, credentialId);

            if (
                response.id !== credentialId ||
                response.rawId !== credentialId ||
                !source.matchesUserHandle(response.response.userHandle)
            ) {
                throw new Error('passkey_verification_failed');
            }

            const result = await verifyAuthenticationResponse({
                response,
                credential: source.credential,
                expectedChallenge: expected.challenge,
                expectedOrigin: expected.origin,
                expectedRPID: expected.rpId,
                requireUserVerification: true,
            });

            if (!result.verified) {
                throw new Error('passkey_verification_failed');
            }

            const eligible =
                result.authenticationInfo.credentialDeviceType ===
                'multiDevice';

            if (
                source.backupEligible !== null &&
                source.backupEligible !== eligible
            ) {
                throw new Error('passkey_verification_failed');
            }

            return {
                ...stored,
                counter: result.authenticationInfo.newCounter,
                backupEligible: eligible,
                backupStatus: result.authenticationInfo.credentialBackedUp,
                uvInitialized: true,
            };
        } catch {
            throw new Error('passkey_verification_failed');
        }
    }
}
