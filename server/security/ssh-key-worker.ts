import { createPrivateKey, randomBytes } from 'node:crypto';
import { parentPort, workerData } from 'node:worker_threads';
import ssh2 from 'ssh2';
import type { ParsedKey } from 'ssh2';

function field(value: Buffer | string): Buffer {
    const bytes = Buffer.isBuffer(value) ? value : Buffer.from(value);
    const length = Buffer.alloc(4);
    length.writeUInt32BE(bytes.length);

    return Buffer.concat([length, bytes]);
}

function openSshEd25519(key: ParsedKey): string {
    const jwk = createPrivateKey(key.getPrivatePEM()).export({ format: 'jwk' });

    if (!jwk.d || !jwk.x || jwk.crv !== 'Ed25519') {
        throw new Error('invalid_private_key');
    }

    const publicKey = Buffer.from(jwk.x, 'base64url');
    const privateKey = Buffer.concat([
        Buffer.from(jwk.d, 'base64url'),
        publicKey,
    ]);
    const check = randomBytes(4);
    const payload = Buffer.concat([
        check,
        check,
        field('ssh-ed25519'),
        field(publicKey),
        field(privateKey),
        field(key.comment ?? ''),
    ]);
    const padding = Buffer.from(
        Array.from(
            { length: (8 - (payload.length % 8)) % 8 },
            (_, index) => index + 1,
        ),
    );
    const count = Buffer.alloc(4);
    count.writeUInt32BE(1);
    const content = Buffer.concat([
        Buffer.from('openssh-key-v1\0'),
        field('none'),
        field('none'),
        field(''),
        count,
        field(key.getPublicSSH()),
        field(Buffer.concat([payload, padding])),
    ]).toString('base64');

    return `-----BEGIN OPENSSH PRIVATE KEY-----\n${content.match(/.{1,70}/gu)!.join('\n')}\n-----END OPENSSH PRIVATE KEY-----\n`;
}

try {
    const input = workerData as { key: string; passphrase: string | null };
    const parsed: ParsedKey | ParsedKey[] | Error = ssh2.utils.parseKey(
        input.key,
        input.passphrase || undefined,
    );

    if (
        parsed instanceof Error ||
        (Array.isArray(parsed) && parsed.length !== 1)
    ) {
        throw new Error('invalid_private_key');
    }

    const key = Array.isArray(parsed) ? parsed[0]! : parsed;

    if (!key.isPrivateKey()) {
        throw new Error('invalid_private_key');
    }

    parentPort?.postMessage(
        key.type === 'ssh-ed25519'
            ? openSshEd25519(key)
            : `${key.getPrivatePEM().trimEnd()}\n`,
    );
} catch {
    parentPort?.postMessage(null);
}
