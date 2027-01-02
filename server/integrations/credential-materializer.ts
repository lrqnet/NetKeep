import { randomBytes } from 'node:crypto';
import { chmod, chown, mkdir, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { Worker } from 'node:worker_threads';

export class CredentialMaterializer {
    constructor(
        private readonly configPath: string,
        private readonly owner = { uid: 30000, gid: 30000 },
    ) {}

    async sync(
        id: string,
        key: string | null,
        passphrase: string | null,
    ): Promise<void> {
        const target = this.target(id);

        if (!key?.trim()) {
            await this.remove(id);

            return;
        }

        const content = await this.decode(key, passphrase);
        const temporary = `${target}.${randomBytes(8).toString('hex')}.tmp`;

        try {
            await mkdir(join(this.configPath, '.ssh'), {
                recursive: true,
                mode: 0o700,
            });
            await writeFile(temporary, content, { mode: 0o600, flag: 'wx' });
            await chown(temporary, this.owner.uid, this.owner.gid).catch(
                (error: NodeJS.ErrnoException) => {
                    if (error.code !== 'EPERM') {
                        throw error;
                    }
                },
            );
            await chmod(temporary, 0o600);
            await rename(temporary, target);
        } catch {
            throw new Error('credential_materialization_failed');
        } finally {
            await rm(temporary, { force: true }).catch(() => undefined);
        }
    }

    async remove(id: string): Promise<void> {
        const target = this.target(id);

        try {
            await rm(target, { force: true });
        } catch {
            throw new Error('credential_materialization_failed');
        }
    }

    private target(id: string): string {
        if (!/^[1-9][0-9]*$/u.test(id)) {
            throw new Error('credential_materialization_failed');
        }

        return join(this.configPath, '.ssh', `profile-${id}`);
    }

    private async decode(
        key: string,
        passphrase: string | null,
    ): Promise<string> {
        const worker = new Worker(
            new URL('../security/ssh-key-worker.js', import.meta.url),
            { workerData: { key, passphrase } },
        );

        try {
            return await new Promise<string>((resolve, reject) => {
                const failed = () =>
                    reject(new Error('credential_materialization_failed'));
                const timer = setTimeout(failed, 15000);
                worker.once('message', (value: unknown) => {
                    clearTimeout(timer);

                    if (typeof value === 'string') {
                        resolve(value);
                    } else {
                        failed();
                    }
                });
                worker.once('error', () => {
                    clearTimeout(timer);
                    failed();
                });
                worker.once('exit', () => {
                    clearTimeout(timer);
                    failed();
                });
            });
        } finally {
            await worker.terminate();
        }
    }
}
