import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { promisify } from 'node:util';
import ssh2 from 'ssh2';
import { SshHostKeyScanner } from '../integrations/ssh-host-key-scanner.js';

const execute = promisify(execFile);
const allow = { assertAllowedAddress: async () => undefined };

async function withKey(
    operation: (path: string, publicKey: string) => Promise<void>,
): Promise<void> {
    const directory = await mkdtemp(join(tmpdir(), 'netkeep-host-key-test-'));

    try {
        const path = join(directory, 'example');
        await execute('ssh-keygen', [
            '-q',
            '-t',
            'ed25519',
            '-N',
            '',
            '-C',
            'example',
            '-f',
            path,
        ]);
        const publicKey = (await readFile(path + '.pub', 'utf8'))
            .trim()
            .split(/\s+/u)
            .slice(0, 2)
            .join(' ');
        await operation(path, publicKey);
    } finally {
        await rm(directory, { recursive: true, force: true });
    }
}

test('SSH scan pins the supplied address and produces OpenSSH-compatible fingerprints', async () => {
    await withKey(async (path, publicKey) => {
        const scanner = new SshHostKeyScanner(allow, async (address, port) => {
            assert.equal(address, '192.0.2.10');
            assert.equal(port, 2222);

            return `# Example banner\n192.0.2.10 ${publicKey}\n192.0.2.10 ${publicKey}\n`;
        });
        const result = await scanner.scan('192.0.2.10', 2222);
        assert.equal(result.keys, `[192.0.2.10]:2222 ${publicKey}`);
        const expected = (
            await execute('ssh-keygen', ['-lf', path + '.pub', '-E', 'sha256'])
        ).stdout
            .trim()
            .split(/\s+/u)[1];
        assert.equal(result.fingerprint, expected);
    });
});

test('SSH scan refuses names, invalid ports, blocked targets and malformed or oversized output', async () => {
    let calls = 0;
    const scanner = new SshHostKeyScanner(allow, async () => {
        calls++;

        return '';
    });

    for (const [address, port] of [
        ['router.example', 22],
        ['-option', 22],
        ['192.0.2.10', 0],
        ['192.0.2.10', 65536],
        ['2001:db8::1%zone', 22],
    ] as const) {
        await assert.rejects(scanner.scan(address, port), {
            message: 'ssh_host_key_invalid',
        });
    }

    assert.equal(calls, 0);
    await assert.rejects(
        new SshHostKeyScanner(
            {
                assertAllowedAddress: async () => {
                    throw new Error('target_blocked');
                },
            },
            async () => {
                calls++;

                return '';
            },
        ).scan('192.0.2.10', 22),
        { message: 'target_blocked' },
    );
    assert.equal(calls, 0);

    for (const output of [
        'host ssh-ed25519 invalid',
        'host ssh-ed25519 ZmljdGlvbmFs',
        'host bad data extra',
        'x'.repeat(65537),
    ]) {
        await assert.rejects(
            new SshHostKeyScanner(allow, async () => output).scan(
                '192.0.2.10',
                22,
            ),
            { message: 'ssh_host_key_invalid' },
        );
    }

    await assert.rejects(scanner.scan('192.0.2.10', 22), {
        message: 'ssh_host_key_unavailable',
    });
    await assert.rejects(
        new SshHostKeyScanner(allow, async () => {
            throw new Error('fictional-sensitive-output');
        }).scan('192.0.2.10', 22),
        { message: 'ssh_host_key_unavailable' },
    );
});

test('SSH scan reads the host key from a local test server without authentication', async () => {
    await withKey(async (path, publicKey) => {
        let authentications = 0;
        const server = new ssh2.Server(
            { hostKeys: [await readFile(path)] },
            (client) => {
                client.on('error', () => undefined);
                client.on('authentication', (context) => {
                    authentications++;
                    context.reject();
                });
            },
        );
        await new Promise<void>((resolve) =>
            server.listen(0, '127.0.0.1', resolve),
        );

        try {
            const address = server.address();
            assert.ok(address && typeof address !== 'string');
            const scanner = new SshHostKeyScanner(allow);
            const result = await scanner.scan('127.0.0.1', address.port);
            assert.equal(
                result.keys,
                `[127.0.0.1]:${address.port} ${publicKey}`,
            );
            assert.equal(authentications, 0);
        } finally {
            await new Promise<void>((resolve) => server.close(() => resolve()));
        }
    });
});
