import { randomInt } from 'node:crypto';
import type { Database } from '../database/database.js';
import { authenticationVersion } from '../auth/authentication.service.js';
import { UsersModel } from '../models/users.model.js';
import type { AuthUser } from '../models/users.model.js';
import { AuditModel } from '../models/audit.model.js';
import type { AuditContext } from '../models/audit.model.js';
import { DeviceApprovalsModel } from '../models/device-approvals.model.js';
import type { DeviceSafetyFailure } from '../security/device-safety-policy.js';
import { DeviceSafetyPolicy } from '../security/device-safety-policy.js';
import type { CredentialCipher } from '../security/credential-cipher.js';
import { isAuthorized } from '../security/authorization.js';
import { NetworkTargetGuard } from '../security/network-target-guard.js';
import { SshHostKeyScanner } from '../integrations/ssh-host-key-scanner.js';
import type { CredentialSyncService } from '../credentials/credential-sync.service.js';
import { ApprovalFingerprint } from './approval-fingerprint.js';

export type ApprovalResult =
    | { approved: true }
    | {
          error:
              | DeviceSafetyFailure
              | 'missing'
              | 'target_blocked'
              | 'ssh_host_key_unavailable'
              | 'approval_engine_failed';
      };

export class DeviceApprovalService {
    constructor(
        private readonly database: Database,
        private readonly cipher: CredentialCipher,
        private readonly synchronization: Pick<
            CredentialSyncService,
            'refreshHosts'
        >,
        private readonly targets: Pick<
            NetworkTargetGuard,
            'resolve' | 'assertApprovedResolution'
        > = new NetworkTargetGuard(),
        private readonly scanner: Pick<
            SshHostKeyScanner,
            'scan'
        > = new SshHostKeyScanner(),
    ) {}

    async approve(
        actor: AuthUser,
        id: string,
        context: AuditContext,
    ): Promise<ApprovalResult> {
        const prepared = await this.database.transaction<
            | Extract<ApprovalResult, { error: unknown }>
            | { version: string; transport: string; port: number }
        >(async (client) => {
            await client.query(
                "SELECT pg_advisory_xact_lock(hashtext('netkeep.credentials.sync'))",
            );
            const current = await new UsersModel(client).findById(
                actor.id,
                true,
            );

            if (
                !current ||
                !isAuthorized(current, 'system') ||
                authenticationVersion(current) !== authenticationVersion(actor)
            ) {
                return { error: 'forbidden' as const };
            }

            const model = new DeviceApprovalsModel(client);
            const device = await model.lock(id);

            if (!device) {
                return { error: 'missing' as const };
            }

            const policy = await model.policy(device.oxidized_model);
            const failure = new DeviceSafetyPolicy(
                policy.settings,
            ).approvalFailure(current, device, policy.custom);

            if (failure) {
                return { error: failure };
            }

            const target = device.hostname || device.ip_address;
            let addresses: string[];
            const audit = new AuditModel(client);
            const failed = async (
                reason: 'target_blocked' | 'ssh_host_key_unavailable',
            ) => {
                await audit.deviceApprovalResult(
                    actor.id,
                    id,
                    'device.approval_failed',
                    { reason, transport: device.transport, port: device.port },
                    context,
                );

                return { error: reason };
            };

            try {
                addresses = await this.targets.resolve(target);
            } catch {
                return failed('target_blocked');
            }

            if (!addresses.length || addresses.length > 16) {
                return failed('target_blocked');
            }

            let keys: string | null = null;
            let sshFingerprint: string | null = null;

            if (device.transport === 'ssh') {
                try {
                    const scans = await Promise.all(
                        addresses.map((address) =>
                            this.scanner.scan(address, device.port),
                        ),
                    );
                    keys = [
                        ...new Set(
                            scans.flatMap((scan) => scan.keys.split('\n')),
                        ),
                    ]
                        .sort()
                        .join('\n');
                    sshFingerprint = [
                        ...new Set(
                            scans.flatMap((scan) =>
                                scan.fingerprint.split(', '),
                            ),
                        ),
                    ]
                        .sort()
                        .join(', ');
                } catch {
                    return failed('ssh_host_key_unavailable');
                }
            }

            try {
                await this.targets.assertApprovedResolution(target, addresses);
            } catch {
                return failed('target_blocked');
            }

            device.custom_model_id = policy.custom?.id ?? null;
            const fingerprint = new ApprovalFingerprint(this.cipher).calculate(
                device,
            );
            const delay = randomInt(
                0,
                Math.max(1, Math.floor(device.backup_interval * 0.1)) + 1,
            );
            const version = await model.approve(
                id,
                actor.id,
                fingerprint,
                device.custom_model_id,
                addresses,
                keys,
                sshFingerprint,
                delay,
            );
            await audit.deviceApprovalResult(
                actor.id,
                id,
                'device.approved',
                {
                    transport: device.transport,
                    port: device.port,
                    driver: device.oxidized_model,
                    ssh_fingerprint: sshFingerprint,
                },
                context,
            );

            return { version, transport: device.transport, port: device.port };
        });

        if ('error' in prepared) {
            return prepared;
        }

        if (await this.synchronization.refreshHosts()) {
            return { approved: true as const };
        }

        try {
            await this.database.transaction(async (client) => {
                await client.query(
                    "SELECT pg_advisory_xact_lock(hashtext('netkeep.credentials.sync'))",
                );
                const revoked = await new DeviceApprovalsModel(
                    client,
                ).revokeVersion(id, prepared.version);

                if (revoked) {
                    await new AuditModel(client).deviceApprovalResult(
                        actor.id,
                        id,
                        'device.approval_failed',
                        {
                            transport: prepared.transport,
                            port: prepared.port,
                            reason: 'approval_engine_failed',
                        },
                        context,
                    );
                }
            });
        } catch (error) {
            await this.database.transaction(async (client) => {
                await client.query(
                    "SELECT pg_advisory_xact_lock(hashtext('netkeep.credentials.sync'))",
                );
                await new DeviceApprovalsModel(client).revokeVersion(
                    id,
                    prepared.version,
                );
            });
            await this.synchronization.refreshHosts();

            throw error;
        }

        await this.synchronization.refreshHosts();

        return { error: 'approval_engine_failed' as const };
    }
}
