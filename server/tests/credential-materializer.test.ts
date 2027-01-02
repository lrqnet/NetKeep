import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtemp, readFile, readdir, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { promisify } from 'node:util';
import { CredentialMaterializer } from '../integrations/credential-materializer.js';

const execute = promisify(execFile);

for (const type of ['ed25519', 'ecdsa', 'rsa']) {
    test(`materializes encrypted ${type} keys accepted by OpenSSH without changing identity`, async () => {
        const directory = await mkdtemp(join(tmpdir(), 'netkeep-key-test-'));
        const materializer = new CredentialMaterializer(directory, {
            uid: process.getuid!(),
            gid: process.getgid!(),
        });

        try {
            const source = join(directory, 'source');
            await execute('ssh-keygen', [
                '-q',
                '-t',
                type,
                '-N',
                'fictional-test-passphrase',
                '-a',
                '1',
                '-f',
                source,
            ]);
            const original = await readFile(source, 'utf8');
            const expected = (await readFile(`${source}.pub`, 'utf8'))
                .split(' ')
                .slice(0, 2)
                .join(' ');
            await materializer.sync(
                '12',
                original,
                'fictional-test-passphrase',
            );
            const target = join(directory, '.ssh', 'profile-12');
            const publicKey = await execute('ssh-keygen', [
                '-y',
                '-P',
                '',
                '-f',
                target,
            ]);
            assert.equal(
                publicKey.stdout.trim().split(' ').slice(0, 2).join(' '),
                expected,
            );
            assert.equal((await stat(target)).mode & 0o777, 0o600);
            assert.equal(
                (await stat(join(directory, '.ssh'))).mode & 0o777,
                0o700,
            );
            const previous = await readFile(target, 'utf8');
            await assert.rejects(
                materializer.sync('12', original, 'fictional-wrong-passphrase'),
                { message: 'credential_materialization_failed' },
            );
            assert.equal(await readFile(target, 'utf8'), previous);
            await materializer.sync('12', previous, null);
            await assert.rejects(
                materializer.sync('../escape', previous, null),
                { message: 'credential_materialization_failed' },
            );
            await assert.rejects(
                materializer.sync('12', 'fictional-invalid-key', null),
                { message: 'credential_materialization_failed' },
            );
            assert.deepEqual(await readdir(join(directory, '.ssh')), [
                'profile-12',
            ]);
            await materializer.sync('12', null, null);
            await materializer.remove('12');
            assert.deepEqual(await readdir(join(directory, '.ssh')), []);
        } finally {
            await rm(directory, { recursive: true, force: true });
        }
    });
}
