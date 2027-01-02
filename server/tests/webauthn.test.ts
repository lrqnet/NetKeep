import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { test } from 'node:test';
import { WebAuthnService } from '../auth/webauthn.service.js';
import { PasskeyCredential } from '../auth/passkey-credential.js';
import { passkeyFixture } from './helpers/passkey-fixture.js';

for (const algorithm of ['ES256', 'RS256'] as const) {
    test(`verifies ${algorithm} credentials in the previous storage format without PHP`, async () => {
        const input = passkeyFixture(algorithm);
        const service = new WebAuthnService();
        const response = input.response();
        const result = await service.authenticate(
            response,
            input.stored,
            input.credentialId,
            input.expected,
        );
        assert.equal(result.counter, 1);
        assert.equal(
            result.credentialPublicKey,
            input.stored.credentialPublicKey,
        );
        assert.equal(result.userHandle, input.stored.userHandle);
        await assert.rejects(
            service.authenticate(
                response,
                result,
                input.credentialId,
                input.expected,
            ),
            { message: 'passkey_verification_failed' },
        );
    });
}

test('rejects wrong origin, challenge, RP, user handle, verification flags and altered signatures uniformly', async () => {
    const input = passkeyFixture('ES256');
    const service = new WebAuthnService();

    for (const expected of [
        { ...input.expected, challenge: 'incorrect' },
        { ...input.expected, origin: 'https://other.example.test' },
        { ...input.expected, rpId: 'other.example.test' },
    ]) {
        await assert.rejects(
            service.authenticate(
                input.response(),
                input.stored,
                input.credentialId,
                expected,
            ),
            { message: 'passkey_verification_failed' },
        );
    }

    const wrongHandle = input.response();
    wrongHandle.response.userHandle = randomBytes(32).toString('base64url');
    const wrongSignature = input.response();
    const bytes = Buffer.from(wrongSignature.response.signature, 'base64url');
    bytes[bytes.length - 1] = bytes[bytes.length - 1]! ^ 1;
    wrongSignature.response.signature = bytes.toString('base64url');

    for (const response of [wrongHandle, wrongSignature, input.response(1)]) {
        await assert.rejects(
            service.authenticate(
                response,
                input.stored,
                input.credentialId,
                input.expected,
            ),
            { message: 'passkey_verification_failed' },
        );
    }

    await assert.rejects(
        service.authenticate(
            input.response(),
            { ...input.stored, backupEligible: true },
            input.credentialId,
            input.expected,
        ),
        { message: 'passkey_verification_failed' },
    );

    for (const stored of [
        { ...input.stored, counter: -1 },
        { ...input.stored, credentialPublicKey: 'invalid=' },
        { ...input.stored, userHandle: '' },
    ]) {
        assert.throws(() => new PasskeyCredential(stored, input.credentialId), {
            message: 'passkey_record_invalid',
        });
    }
});

for (const algorithm of ['ES256', 'RS256'] as const) {
    test(`registers ${algorithm} credentials and authenticates the resulting record`, async () => {
        const input = passkeyFixture(algorithm);
        const service = new WebAuthnService();
        const stored = await service.register(
            input.registration(),
            input.stored.userHandle,
            input.expected,
        );
        assert.deepEqual(stored.trustPath, []);
        assert.equal(
            stored.credentialPublicKey,
            input.stored.credentialPublicKey,
        );
        const authenticated = await service.authenticate(
            input.response(),
            stored,
            input.credentialId,
            input.expected,
        );
        assert.equal(authenticated.counter, 1);

        for (const expected of [
            { ...input.expected, challenge: 'incorrect' },
            { ...input.expected, origin: 'https://other.example.test' },
            { ...input.expected, rpId: 'other.example.test' },
        ]) {
            await assert.rejects(
                service.register(
                    input.registration(),
                    input.stored.userHandle,
                    expected,
                ),
                { message: 'passkey_verification_failed' },
            );
        }

        await assert.rejects(
            service.register(
                input.registration(65),
                input.stored.userHandle,
                input.expected,
            ),
            { message: 'passkey_verification_failed' },
        );
        const mismatched = input.registration();
        mismatched.rawId = randomBytes(32).toString('base64url');
        await assert.rejects(
            service.register(
                mismatched,
                input.stored.userHandle,
                input.expected,
            ),
            { message: 'passkey_verification_failed' },
        );
    });
}
