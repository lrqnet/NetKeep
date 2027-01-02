import assert from 'node:assert/strict';
import { mkdtemp, readFile, readdir, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { KnownHostsWriter } from '../integrations/known-hosts-writer.js';
import type { ApprovedSshHost } from '../models/ssh-hosts.model.js';

test('known hosts includes approved addresses and atomically clears revoked entries', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'netkeep-hosts-'));
    let devices: ApprovedSshHost[] = [
        {
            hostname: 'router.example.test',
            ip_address: '192.0.2.1',
            port: 2222,
            approved_resolved_addresses: [
                '192.0.2.1',
                '192.0.2.1',
                '2001:db8::1',
            ],
            ssh_host_key: 'example ssh-ed25519 ZmljdGlvbmFs\ninvalid',
        },
    ];
    const writer = new KnownHostsWriter(
        { approved: async () => devices },
        directory,
    );

    try {
        await writer.write();
        const target = join(directory, '.ssh', 'known_hosts');
        assert.equal(
            await readFile(target, 'utf8'),
            '[router.example.test]:2222 ssh-ed25519 ZmljdGlvbmFs\n[192.0.2.1]:2222 ssh-ed25519 ZmljdGlvbmFs\n[2001:db8::1]:2222 ssh-ed25519 ZmljdGlvbmFs\n',
        );
        assert.equal((await stat(target)).mode & 0o777, 0o640);
        devices = [{ ...devices[0]!, hostname: 'bad\nhost' }];
        await assert.rejects(writer.write(), {
            message: 'known_hosts_invalid_host',
        });
        assert.match(await readFile(target, 'utf8'), /router.example.test/u);
        devices = [];
        await writer.write();
        assert.equal(await readFile(target, 'utf8'), '');
        assert.deepEqual(await readdir(join(directory, '.ssh')), [
            'known_hosts',
        ]);
    } finally {
        await rm(directory, { recursive: true, force: true });
    }
});
