import { compare, hash } from 'bcryptjs';
import { verify as verifyArgon2 } from '@node-rs/argon2';

export async function verifyPassword(
    password: string,
    encoded: string,
): Promise<boolean> {
    try {
        if (/^\$2[aby]\$/.test(encoded)) {
            return await compare(password, encoded.replace(/^\$2y\$/, '$2b$'));
        }

        if (/^\$argon2(id|i)\$/.test(encoded)) {
            return await verifyArgon2(encoded, password);
        }

        return false;
    } catch {
        return false;
    }
}

export async function hashPassword(password: string): Promise<string> {
    if (Buffer.byteLength(password) > 72) {
        const { hash: hashArgon2 } = await import('@node-rs/argon2');

        return hashArgon2(password);
    }

    return hash(password, 12);
}
