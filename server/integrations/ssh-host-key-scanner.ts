import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { isIP } from 'node:net';
import { promisify } from 'node:util';
import ssh2 from 'ssh2';
import { NetworkTargetGuard } from '../security/network-target-guard.js';

const execute = promisify(execFile);
type Scan = (address: string, port: number) => Promise<string>;

async function readHostKeys(address: string, port: number): Promise<string> {
    const result = await execute(
        'ssh-keyscan',
        ['-T', '8', '-p', String(port), address],
        {
            encoding: 'utf8',
            timeout: 12000,
            maxBuffer: 65536,
            killSignal: 'SIGKILL',
            windowsHide: true,
        },
    );

    return result.stdout;
}

export class SshHostKeyScanner {
    constructor(
        private readonly targets: Pick<
            NetworkTargetGuard,
            'assertAllowedAddress'
        > = new NetworkTargetGuard(),
        private readonly scanKeys: Scan = readHostKeys,
    ) {}

    async scan(
        address: string,
        port: number,
    ): Promise<{ keys: string; fingerprint: string }> {
        if (
            !isIP(address) ||
            address.includes('%') ||
            !Number.isInteger(port) ||
            port < 1 ||
            port > 65535
        ) {
            throw new Error('ssh_host_key_invalid');
        }

        await this.targets.assertAllowedAddress(address);
        let output: string;

        try {
            output = await this.scanKeys(address, port);
        } catch {
            throw new Error('ssh_host_key_unavailable');
        }

        if (Buffer.byteLength(output, 'utf8') > 65536) {
            throw new Error('ssh_host_key_invalid');
        }

        const keys = new Set<string>();
        const fingerprints = new Set<string>();
        const prefix = port === 22 ? address : `[${address}]:${port}`;

        for (const line of output.split('\n')) {
            const text = line.trim();

            if (!text || text.startsWith('#')) {
                continue;
            }

            const parts = text.split(/\s+/u);

            if (parts.length !== 3) {
                throw new Error('ssh_host_key_invalid');
            }

            const type = parts[1]!;
            const data = parts[2]!;

            if (Buffer.from(data, 'base64').toString('base64') !== data) {
                throw new Error('ssh_host_key_invalid');
            }

            let parsed: ReturnType<typeof ssh2.utils.parseKey>;

            try {
                parsed = ssh2.utils.parseKey(`${type} ${data}`);
            } catch {
                throw new Error('ssh_host_key_invalid');
            }

            if (
                parsed instanceof Error ||
                Array.isArray(parsed) ||
                parsed.isPrivateKey() ||
                parsed.type !== type
            ) {
                throw new Error('ssh_host_key_invalid');
            }

            keys.add(`${prefix} ${type} ${data}`);
            fingerprints.add(
                'SHA256:' +
                    createHash('sha256')
                        .update(parsed.getPublicSSH())
                        .digest('base64')
                        .replace(/=+$/u, ''),
            );
        }

        if (!keys.size) {
            throw new Error('ssh_host_key_unavailable');
        }

        return {
            keys: [...keys].sort().join('\n'),
            fingerprint: [...fingerprints].sort().join(', '),
        };
    }
}
