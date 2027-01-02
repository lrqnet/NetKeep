import { timingSafeEqual } from 'node:crypto';
import { open, readFile } from 'node:fs/promises';
import type { UsersModel } from '../models/users.model.js';

export class InstallationClaimService {
    constructor(
        private readonly users: Pick<UsersModel, 'installed'>,
        private readonly path = process.env.NETKEEP_INSTALLATION_CLAIM_PATH ??
            '/run/netkeep-claim/installation_claim_token',
    ) {}

    async validate(candidate: unknown): Promise<boolean> {
        if (typeof candidate !== 'string' || candidate.length > 128) {
            return false;
        }

        const stored = await readFile(this.path, 'utf8').catch(() => '');
        const value = stored.trim();

        if (!value || value === 'invalidated') {
            return false;
        }

        const recovery = value.startsWith('recovery:');

        if (!recovery && (await this.users.installed())) {
            return false;
        }

        const expected = Buffer.from(
            recovery || value.startsWith('initial:')
                ? value.slice(value.indexOf(':') + 1)
                : value,
        );
        const supplied = Buffer.from(candidate.trim());

        return (
            expected.length > 0 &&
            supplied.length === expected.length &&
            timingSafeEqual(expected, supplied)
        );
    }

    async invalidate(): Promise<void> {
        try {
            const file = await open(this.path, 'r+');

            try {
                await file.truncate(0);
                await file.writeFile('invalidated\n');
            } finally {
                await file.close();
            }
        } catch {
            throw new Error('installation_token_invalidation_failed');
        }
    }
}
