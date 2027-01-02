import {
    createHash,
    generateKeyPairSync,
    randomBytes,
    sign,
} from 'node:crypto';
import { isoCBOR } from '@simplewebauthn/server/helpers';
import type {
    AuthenticationResponseJSON,
    RegistrationResponseJSON,
} from '@simplewebauthn/server';
export function passkeyFixture(algorithm: 'ES256' | 'RS256') {
    const keys =
        algorithm === 'ES256'
            ? generateKeyPairSync('ec', { namedCurve: 'prime256v1' })
            : generateKeyPairSync('rsa', { modulusLength: 2048 });
    const jwk = keys.publicKey.export({ format: 'jwk' });
    const publicKey = isoCBOR.encode(
        algorithm === 'ES256'
            ? new Map<number, number | Uint8Array>([
                  [1, 2],
                  [3, -7],
                  [-1, 1],
                  [-2, Buffer.from(jwk.x!, 'base64url')],
                  [-3, Buffer.from(jwk.y!, 'base64url')],
              ])
            : new Map<number, number | Uint8Array>([
                  [1, 3],
                  [3, -257],
                  [-1, Buffer.from(jwk.n!, 'base64url')],
                  [-2, Buffer.from(jwk.e!, 'base64url')],
              ]),
    );
    const credentialId = randomBytes(32).toString('base64url');
    const userHandle = randomBytes(32).toString('base64url');
    const expected = {
        challenge: randomBytes(32).toString('base64url'),
        origin: 'https://example.test',
        rpId: 'example.test',
    };
    const stored = {
        publicKeyCredentialId: credentialId,
        type: 'public-key',
        transports: ['internal'],
        attestationType: 'none',
        trustPath: { type: 'Webauthn\\TrustPath\\EmptyTrustPath' },
        aaguid: '00000000-0000-0000-0000-000000000000',
        credentialPublicKey: Buffer.from(publicKey).toString('base64url'),
        userHandle,
        counter: 0,
        backupEligible: false,
        backupStatus: false,
        uvInitialized: true,
    };
    const response = (flags = 5, counter = 1): AuthenticationResponseJSON => {
        const clientData = Buffer.from(
            JSON.stringify({
                type: 'webauthn.get',
                challenge: expected.challenge,
                origin: expected.origin,
                crossOrigin: false,
            }),
        );
        const authData = Buffer.alloc(37);
        createHash('sha256').update(expected.rpId).digest().copy(authData);
        authData[32] = flags;
        authData.writeUInt32BE(counter, 33);
        const signed = Buffer.concat([
            authData,
            createHash('sha256').update(clientData).digest(),
        ]);

        return {
            id: credentialId,
            rawId: credentialId,
            type: 'public-key',
            clientExtensionResults: {},
            response: {
                clientDataJSON: clientData.toString('base64url'),
                authenticatorData: authData.toString('base64url'),
                signature: sign('sha256', signed, keys.privateKey).toString(
                    'base64url',
                ),
                userHandle,
            },
        };
    };

    const registration = (flags = 69): RegistrationResponseJSON => {
        const id = Buffer.from(credentialId, 'base64url');
        const header = Buffer.alloc(55);
        createHash('sha256').update(expected.rpId).digest().copy(header);
        header[32] = flags;
        header.writeUInt16BE(id.length, 53);
        const attestation = isoCBOR.encode(
            new Map<string, string | Uint8Array | Map<string, string>>([
                ['fmt', 'none'],
                ['attStmt', new Map()],
                ['authData', Buffer.concat([header, id, publicKey])],
            ]),
        );

        return {
            id: credentialId,
            rawId: credentialId,
            type: 'public-key',
            clientExtensionResults: {},
            response: {
                clientDataJSON: Buffer.from(
                    JSON.stringify({
                        type: 'webauthn.create',
                        challenge: expected.challenge,
                        origin: expected.origin,
                        crossOrigin: false,
                    }),
                ).toString('base64url'),
                attestationObject:
                    Buffer.from(attestation).toString('base64url'),
                transports: ['internal'],
            },
        };
    };

    return { stored, expected, credentialId, response, registration };
}
