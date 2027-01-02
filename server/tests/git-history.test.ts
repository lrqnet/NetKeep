import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import {
    mkdtemp,
    mkdir,
    writeFile,
    rm,
    readFile,
    stat,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { test } from 'node:test';
import { GitHistory } from '../backups/git-history.js';

const execute = promisify(execFile);
async function fixture(
    operation: (
        root: string,
        git: (...args: string[]) => Promise<string>,
    ) => Promise<void>,
) {
    const root = await mkdtemp(join(tmpdir(), 'netkeep-git-test-'));
    const git = async (...args: string[]) =>
        (
            await execute('git', ['-C', root, ...args], {
                env: {
                    PATH: process.env.PATH,
                    GIT_CONFIG_NOSYSTEM: '1',
                    GIT_CONFIG_GLOBAL: '/dev/null',
                    GIT_AUTHOR_NAME: 'Example Tester',
                    GIT_AUTHOR_EMAIL: 'tester@example.test',
                    GIT_COMMITTER_NAME: 'Example Tester',
                    GIT_COMMITTER_EMAIL: 'tester@example.test',
                },
            })
        ).stdout.trim();

    try {
        await git('init', '--initial-branch=main');
        await operation(root, git);
    } finally {
        await rm(root, { recursive: true, force: true });
    }
}

test('Git history reads real versions, content and diffs with UUID and group paths', async () => {
    await fixture(async (root, git) => {
        const uuid = randomUUID();
        await mkdir(join(root, 'default'));
        const path = join(root, 'default', uuid);
        await writeFile(path, 'hostname example-router\n');
        await git('add', '.');
        await git('commit', '-m', 'Example first snapshot');
        const first = await git('rev-parse', 'HEAD');
        await writeFile(
            path,
            'hostname example-router\ninterface example-port\n',
        );
        await git('add', '.');
        await git('commit', '-m', 'Example\tsecond snapshot');
        const second = await git('rev-parse', 'HEAD');
        const history = new GitHistory(root);
        const device = { uuid, device_group_id: null };
        const versions = await history.versions(device);
        assert.deepEqual(
            versions.map((version) => version.hash),
            [second, first],
        );
        assert.equal(versions[0]!.subject, 'Example\tsecond snapshot');
        assert.equal(versions[0]!.author, 'Example Tester');
        assert.ok(Number.isFinite(Date.parse(versions[0]!.date)));
        assert.equal((await history.versions(device, 1)).length, 1);
        assert.equal(
            await history.content(device, first),
            'hostname example-router\n',
        );
        assert.equal(
            await history.content(device),
            await readFile(path, 'utf8'),
        );
        assert.match(
            await history.diff(device, first, second),
            /\+interface example-port/u,
        );
        assert.equal(await history.diff(device, second, second), '');
        await mkdir(join(root, 'group-7'));
        await git('mv', `default/${uuid}`, `group-7/${uuid}`);
        await git('commit', '-m', 'Example group move');
        assert.equal(
            (await history.versions({ uuid, device_group_id: '7' })).length,
            3,
        );
        assert.deepEqual(
            await history.versions({
                uuid: randomUUID(),
                device_group_id: null,
            }),
            [],
        );
    });
});

test('Git reads disable external diff and text conversion commands from repository config', async () => {
    await fixture(async (root, git) => {
        const device = { uuid: randomUUID(), device_group_id: null };
        await mkdir(join(root, 'default'));
        await writeFile(join(root, 'default', device.uuid), 'example one\n');
        await writeFile(
            join(root, '.gitattributes'),
            'default/* diff=example\n',
        );
        const marker = join(root, 'unexpected-command');
        const script = join(root, 'external-command.sh');
        await writeFile(
            script,
            `#!/bin/sh\nprintf unexpected > '${marker}'\n`,
            { mode: 0o700 },
        );
        await git('add', '.');
        await git('commit', '-m', 'Example baseline');
        const first = await git('rev-parse', 'HEAD');
        await writeFile(join(root, 'default', device.uuid), 'example two\n');
        await git('add', '.');
        await git('commit', '-m', 'Example change');
        await git('config', 'diff.external', script);
        await git('config', 'diff.example.textconv', script);
        await git('config', 'log.showSignature', 'true');
        await git('config', 'gpg.program', script);
        const commit = await git('cat-file', '-p', 'HEAD');
        const signed = commit.replace(
            '\n\n',
            '\ngpgsig -----BEGIN PGP SIGNATURE-----\n fictional-test-signature\n -----END PGP SIGNATURE-----\n\n',
        );
        const commitFile = join(root, '.git', 'example-signed-commit');
        await writeFile(commitFile, signed + '\n');
        const signedHash = await git(
            'hash-object',
            '-t',
            'commit',
            '-w',
            commitFile,
        );
        await git('update-ref', 'HEAD', signedHash);

        const history = new GitHistory(root);
        assert.equal(await history.content(device), 'example two\n');
        assert.match(
            await history.diff(device, first, 'HEAD'),
            /\+example two/u,
        );
        assert.equal((await history.versions(device)).length, 2);
        await assert.rejects(stat(marker), { code: 'ENOENT' });
    });
});

test('Git history rejects revision and path injection and sanitizes repository failures', async () => {
    await fixture(async (root, git) => {
        const history = new GitHistory(root);
        const device = { uuid: randomUUID(), device_group_id: null };

        for (const revision of [
            '--help',
            'HEAD~1',
            '../config',
            'main',
            'HEAD:other',
            'a'.repeat(41),
        ]) {
            await assert.rejects(
                history.content(device, revision),
                /git_revision_invalid/,
            );
            await assert.rejects(
                history.diff(device, 'HEAD', revision),
                /git_revision_invalid/,
            );
        }

        for (const invalid of [
            { ...device, uuid: '../outside' },
            { ...device, device_group_id: '../outside' },
            { ...device, device_group_id: '9223372036854775808' },
        ]) {
            await assert.rejects(
                history.versions(invalid),
                /git_device_invalid/,
            );
        }

        for (const limit of [0, -1, 1.5, 1001, NaN]) {
            await assert.rejects(
                history.versions(device, limit),
                /git_history_limit_invalid/,
            );
        }

        await assert.rejects(history.versions(device), {
            message: 'git_repository_unavailable',
        });
        await git('commit', '--allow-empty', '-m', 'Example empty commit');
        await assert.rejects(history.content(device), {
            message: 'git_repository_unavailable',
        });
        await assert.rejects(
            new GitHistory(join(root, 'fictional-missing-path')).versions(
                device,
            ),
            { message: 'git_repository_unavailable' },
        );
    });
});

test('Git content exceeding the output bound fails without exposing configuration', async () => {
    await fixture(async (root, git) => {
        const device = { uuid: randomUUID(), device_group_id: null };
        await mkdir(join(root, 'default'));
        await writeFile(
            join(root, 'default', device.uuid),
            'fictional-line\n'.repeat(700000),
        );
        await git('add', '.');
        await git('commit', '-m', 'Example oversized snapshot');
        await assert.rejects(new GitHistory(root).content(device), {
            message: 'git_repository_unavailable',
        });
    });
});
