import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { InstallationClaimService } from '../auth/installation-claim.service.js';

test('validates legacy claim formats, closes initial setup and invalidates stored tokens', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'netkeep-claim-test-'));
    const path = join(directory, 'claim');
    let installed = false;
    const service = new InstallationClaimService(
        { installed: async () => installed },
        path,
    );
    const token = 'fictional-installation-token-for-tests';

    try {
        assert.equal(await service.validate(token), false);

        for (const prefix of ['', 'initial:', 'recovery:']) {
            await writeFile(path, `${prefix}${token}\n`);
            assert.equal(await service.validate(` ${token} `), true);
            assert.equal(await service.validate('incorrect'), false);
            assert.equal(await service.validate(undefined), false);
        }

        installed = true;
        await writeFile(path, `initial:${token}`);
        assert.equal(await service.validate(token), false);
        await writeFile(path, `recovery:${token}`);
        assert.equal(await service.validate(token), true);
        await service.invalidate();
        assert.equal(await readFile(path, 'utf8'), 'invalidated\n');
        assert.equal(await service.validate('invalidated'), false);
        await rm(path);
        await assert.rejects(service.invalidate(), {
            message: 'installation_token_invalidation_failed',
        });
    } finally {
        await rm(directory, { recursive: true, force: true });
    }
});
