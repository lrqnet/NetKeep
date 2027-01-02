import { timingSafeEqual } from 'node:crypto';
import type { WebAuthnCredential } from '@simplewebauthn/server';

export function decodePasskeyBytes(
    value: unknown,
    maximum: number,
): Buffer<ArrayBuffer> {
    if (
        typeof value !== 'string' ||
        !/^[A-Za-z0-9_-]+$/.test(value) ||
        value.length > Math.ceil((maximum * 4) / 3)
    ) {
        throw new Error('passkey_record_invalid');
    }

    const bytes = Buffer.from(value, 'base64url');

    if (
        !bytes.length ||
        bytes.length > maximum ||
        bytes.toString('base64url') !== value
    ) {
        throw new Error('passkey_record_invalid');
    }

    return bytes;
}

export class PasskeyCredential {
    readonly credential: WebAuthnCredential;
    readonly userHandle: Buffer<ArrayBuffer>;
    readonly backupEligible: boolean | null;
    constructor(
        readonly record: Record<string, unknown>,
        expectedId: string,
    ) {
        const id = decodePasskeyBytes(record.publicKeyCredentialId, 1024);
        const expected = decodePasskeyBytes(expectedId, 1024);

        if (
            id.length !== expected.length ||
            !timingSafeEqual(id, expected) ||
            record.type !== 'public-key' ||
            !Number.isInteger(record.counter) ||
            Number(record.counter) < 0 ||
            Number(record.counter) > 4294967295
        ) {
            throw new Error('passkey_record_invalid');
        }

        if (
            record.transports !== undefined &&
            (!Array.isArray(record.transports) ||
                !record.transports.every((value) => typeof value === 'string'))
        ) {
            throw new Error('passkey_record_invalid');
        }

        if (
            record.backupEligible !== undefined &&
            record.backupEligible !== null &&
            typeof record.backupEligible !== 'boolean'
        ) {
            throw new Error('passkey_record_invalid');
        }

        this.userHandle = decodePasskeyBytes(record.userHandle, 64);
        this.backupEligible =
            typeof record.backupEligible === 'boolean'
                ? record.backupEligible
                : null;
        this.credential = {
            id: expectedId,
            publicKey: decodePasskeyBytes(record.credentialPublicKey, 8192),
            counter: Number(record.counter),
            transports: record.transports as string[] | undefined,
        };
    }

    matchesUserHandle(candidate: unknown): boolean {
        if (candidate === undefined || candidate === null || candidate === '') {
            return true;
        }

        const bytes = decodePasskeyBytes(candidate, 64);

        return (
            bytes.length === this.userHandle.length &&
            timingSafeEqual(bytes, this.userHandle)
        );
    }
}
