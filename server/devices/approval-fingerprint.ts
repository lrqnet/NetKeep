import { createHash, timingSafeEqual } from 'node:crypto';
import type { CredentialCipher } from '../security/credential-cipher.js';

export type ApprovalIdentity = {
    hostname: string | null;
    ip_address: string;
    port: number;
    transport: string;
    credential_profile_id: string | null;
    username_override: string | null;
    password_override: string | null;
    enable_secret_override: string | null;
    oxidized_model: string;
    custom_model_id: string | null;
};

function encode(value: string | null): string {
    if (value === null) {
        return 'null';
    }

    if (Buffer.from(value, 'utf8').toString('utf8') !== value) {
        throw new Error('approval_identity_invalid');
    }

    return JSON.stringify(value)
        .replace(/\//gu, '\\/')
        .replace(/[\u0080-\u{10ffff}]/gu, (character) =>
            character
                .split('')
                .map(
                    (unit) =>
                        '\\u' +
                        unit.charCodeAt(0).toString(16).padStart(4, '0'),
                )
                .join(''),
        );
}

function identifier(value: string | null): string {
    if (value === null) {
        return 'null';
    }

    if (
        !/^[1-9]\d{0,18}$/u.test(value) ||
        BigInt(value) > 9223372036854775807n
    ) {
        throw new Error('approval_identity_invalid');
    }

    return value;
}

export class ApprovalFingerprint {
    constructor(private readonly cipher: Pick<CredentialCipher, 'decrypt'>) {}

    private filled(encrypted: string | null): boolean {
        return (
            encrypted !== null &&
            [...this.cipher.decrypt(encrypted)].some(
                (character) =>
                    ![0, 9, 10, 11, 13, 32].includes(character.charCodeAt(0)),
            )
        );
    }

    calculate(device: ApprovalIdentity): string {
        if (
            !Number.isInteger(device.port) ||
            device.port < 1 ||
            device.port > 65535
        ) {
            throw new Error('approval_identity_invalid');
        }

        const fields = [
            ['hostname', encode(device.hostname)],
            ['ip_address', encode(device.ip_address)],
            ['port', String(device.port)],
            ['transport', encode(device.transport)],
            ['credential_profile_id', identifier(device.credential_profile_id)],
            ['username_override', encode(device.username_override)],
            [
                'password_override_set',
                String(this.filled(device.password_override)),
            ],
            [
                'enable_secret_override_set',
                String(this.filled(device.enable_secret_override)),
            ],
            ['oxidized_model', encode(device.oxidized_model)],
            ['custom_model_id', identifier(device.custom_model_id)],
        ];
        const serialized =
            '{' +
            fields
                .map(([key, value]) => `${JSON.stringify(key)}:${value}`)
                .join(',') +
            '}';

        return createHash('sha256').update(serialized).digest('hex');
    }

    isCurrent(device: ApprovalIdentity, fingerprint: string | null): boolean {
        if (fingerprint === null || !/^[a-f0-9]{64}$/u.test(fingerprint)) {
            return false;
        }

        return timingSafeEqual(
            Buffer.from(fingerprint, 'hex'),
            Buffer.from(this.calculate(device), 'hex'),
        );
    }
}
