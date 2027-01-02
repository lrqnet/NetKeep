import { execFile } from 'node:child_process';
import { stat } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { promisify } from 'node:util';

const execute = promisify(execFile);
export type GitDevice = { uuid: string; device_group_id: string | null };
export type GitVersion = {
    hash: string;
    date: string;
    author: string;
    subject: string;
};

export class GitHistory {
    private readonly repository: string;

    constructor(
        repository = process.env.OXIDIZED_GIT_PATH ??
            resolve('storage/app/oxidized/repository'),
    ) {
        this.repository = resolve(repository);
    }

    private devicePath(device: GitDevice): string {
        if (
            !/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/iu.test(
                device.uuid,
            ) ||
            (device.device_group_id !== null &&
                (!/^[1-9]\d{0,18}$/u.test(device.device_group_id) ||
                    BigInt(device.device_group_id) > 9223372036854775807n))
        ) {
            throw new Error('git_device_invalid');
        }

        return `${device.device_group_id === null ? 'default' : `group-${device.device_group_id}`}/${device.uuid.toLowerCase()}`;
    }

    private revision(revision: string): void {
        if (!/^(?:HEAD|[a-f0-9]{7,40})$/u.test(revision)) {
            throw new Error('git_revision_invalid');
        }
    }

    private async run(args: string[]): Promise<string> {
        try {
            if (!(await stat(join(this.repository, '.git'))).isDirectory()) {
                throw new Error('git_repository_unavailable');
            }

            const result = await execute(
                'git',
                [
                    '--no-pager',
                    '--no-replace-objects',
                    '-c',
                    `safe.directory=${this.repository}`,
                    '-c',
                    'core.fsmonitor=false',
                    '-c',
                    'log.showSignature=false',
                    '-c',
                    'core.hooksPath=/dev/null',
                    '-c',
                    'protocol.allow=never',
                    '-C',
                    this.repository,
                    ...args,
                ],
                {
                    encoding: 'utf8',
                    timeout: 15000,
                    maxBuffer: 8 * 1024 * 1024,
                    killSignal: 'SIGKILL',
                    windowsHide: true,
                    env: {
                        PATH: process.env.PATH,
                        LANG: 'C',
                        LC_ALL: 'C',
                        GIT_CONFIG_NOSYSTEM: '1',
                        GIT_CONFIG_GLOBAL: '/dev/null',
                        GIT_TERMINAL_PROMPT: '0',
                        GIT_OPTIONAL_LOCKS: '0',
                        GIT_NO_LAZY_FETCH: '1',
                        GIT_ALLOW_PROTOCOL: '',
                    },
                },
            );

            return result.stdout;
        } catch {
            throw new Error('git_repository_unavailable');
        }
    }

    async versions(device: GitDevice, limit = 50): Promise<GitVersion[]> {
        if (!Number.isSafeInteger(limit) || limit < 1 || limit > 1000) {
            throw new Error('git_history_limit_invalid');
        }

        const path = this.devicePath(device);
        const output = await this.run([
            'log',
            '--follow',
            '--no-ext-diff',
            '--no-textconv',
            '--format=%H%x00%cI%x00%an%x00%s%x00',
            '-n',
            String(limit),
            '--',
            path,
        ]);
        const fields = output.split('\0');
        const versions: GitVersion[] = [];

        for (let index = 0; index + 3 < fields.length; index += 4) {
            const hash = fields[index]!.trim();
            const date = fields[index + 1]!;

            if (
                !/^[a-f0-9]{40}$/u.test(hash) ||
                !Number.isFinite(Date.parse(date))
            ) {
                throw new Error('git_repository_unavailable');
            }

            versions.push({
                hash,
                date,
                author: fields[index + 2]!,
                subject: fields[index + 3]!,
            });
        }

        if (fields.at(-1)?.trim()) {
            throw new Error('git_repository_unavailable');
        }

        return versions;
    }

    async content(device: GitDevice, revision = 'HEAD'): Promise<string> {
        this.revision(revision);

        return this.run([
            'show',
            '--no-ext-diff',
            '--no-textconv',
            `${revision}:${this.devicePath(device)}`,
        ]);
    }

    async diff(device: GitDevice, from: string, to: string): Promise<string> {
        this.revision(from);
        this.revision(to);

        return this.run([
            'diff',
            '--no-color',
            '--no-ext-diff',
            '--no-textconv',
            from,
            to,
            '--',
            this.devicePath(device),
        ]);
    }
}
