import { randomBytes } from 'node:crypto';
import { mkdir, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { SshHostsModel } from '../models/ssh-hosts.model.js';

export class KnownHostsWriter {
    constructor(
        private readonly hosts: Pick<SshHostsModel, 'approved'>,
        private readonly configPath: string,
    ) {}

    async write(): Promise<void> {
        const lines: string[] = [];

        for (const device of await this.hosts.approved()) {
            if (
                !Number.isInteger(device.port) ||
                device.port < 1 ||
                device.port > 65535
            ) {
                throw new Error('known_hosts_invalid_port');
            }

            const hosts = new Set([
                device.hostname || device.ip_address,
                ...(device.approved_resolved_addresses ?? []),
            ]);

            for (const host of hosts) {
                if (!host) {
                    continue;
                }

                if (!/^[a-zA-Z0-9._:%-]+$/u.test(host)) {
                    throw new Error('known_hosts_invalid_host');
                }

                const prefix =
                    device.port === 22 ? host : `[${host}]:${device.port}`;

                for (const key of device.ssh_host_key.split('\n')) {
                    const parts = key.trim().split(/\s+/u);

                    if (parts.length >= 3) {
                        lines.push(`${prefix} ${parts[1]} ${parts[2]}`);
                    }
                }
            }
        }

        const directory = join(this.configPath, '.ssh');
        const target = join(directory, 'known_hosts');
        const temporary = `${target}.${randomBytes(8).toString('hex')}.tmp`;

        try {
            await mkdir(directory, { recursive: true, mode: 0o700 });
            await writeFile(
                temporary,
                lines.length ? `${lines.join('\n')}\n` : '',
                { mode: 0o640, flag: 'wx' },
            );
            await rename(temporary, target);
        } catch {
            throw new Error('known_hosts_write_failed');
        } finally {
            await rm(temporary, { force: true }).catch(() => undefined);
        }
    }
}
