import {
    createCipheriv,
    createDecipheriv,
    createHmac,
    randomBytes,
    timingSafeEqual,
} from 'node:crypto';

type EncryptedPayload = {
    iv: string;
    value: string;
    mac: string;
    tag: string;
};

function decodeBase64(value: string): Buffer {
    const result = Buffer.from(value, 'base64');

    if (result.toString('base64') !== value) {
        throw new Error('invalid_base64');
    }

    return result;
}

export class CredentialCipher {
    readonly #keys: Buffer[];

    constructor(key: string, previousKeys: string[] = []) {
        this.#keys = [key, ...previousKeys].map((configured) => {
            let decoded: Buffer;

            try {
                decoded = configured.startsWith('base64:')
                    ? decodeBase64(configured.slice(7))
                    : Buffer.from(configured, 'utf8');
            } catch {
                throw new Error('app_key_invalid');
            }

            if (decoded.length !== 32) {
                throw new Error('app_key_invalid');
            }

            return decoded;
        });
    }

    encrypt(plaintext: string): string {
        const key = this.#keys[0]!;
        const iv = randomBytes(16);
        const cipher = createCipheriv('aes-256-cbc', key, iv);
        const value = Buffer.concat([
            cipher.update(plaintext, 'utf8'),
            cipher.final(),
        ]).toString('base64');
        const encodedIv = iv.toString('base64');
        const payload: EncryptedPayload = {
            iv: encodedIv,
            value,
            mac: createHmac('sha256', key)
                .update(encodedIv + value)
                .digest('hex'),
            tag: '',
        };

        return Buffer.from(JSON.stringify(payload)).toString('base64');
    }

    decrypt(encrypted: string): string {
        try {
            const payload: unknown = JSON.parse(
                decodeBase64(encrypted).toString('utf8'),
            );

            if (
                typeof payload !== 'object' ||
                payload === null ||
                !('iv' in payload) ||
                !('value' in payload) ||
                !('mac' in payload) ||
                typeof payload.iv !== 'string' ||
                typeof payload.value !== 'string' ||
                typeof payload.mac !== 'string' ||
                !/^[a-f0-9]{64}$/.test(payload.mac) ||
                ('tag' in payload && payload.tag !== '')
            ) {
                throw new Error('invalid_payload');
            }

            const iv = decodeBase64(payload.iv);
            const ciphertext = decodeBase64(payload.value);

            if (iv.length !== 16 || ciphertext.length === 0) {
                throw new Error('invalid_payload');
            }

            const mac = Buffer.from(payload.mac, 'hex');
            let matchedKey: Buffer | undefined;

            for (const key of this.#keys) {
                const expected = createHmac('sha256', key)
                    .update(payload.iv + payload.value)
                    .digest();

                if (timingSafeEqual(mac, expected)) {
                    matchedKey ??= key;
                }
            }

            if (!matchedKey) {
                throw new Error('invalid_mac');
            }

            const decipher = createDecipheriv('aes-256-cbc', matchedKey, iv);

            return Buffer.concat([
                decipher.update(ciphertext),
                decipher.final(),
            ]).toString('utf8');
        } catch {
            throw new Error('credential_decryption_failed');
        }
    }
}
