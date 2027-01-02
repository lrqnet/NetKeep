import { timingSafeEqual } from 'node:crypto';
import type { PoolClient } from 'pg';
import type { Database } from '../database/database.js';
import type { CredentialCipher } from '../security/credential-cipher.js';
import { ApprovalFingerprint } from '../devices/approval-fingerprint.js';
import { DeviceSafetyPolicy } from '../security/device-safety-policy.js';
import { NetworkTargetGuard } from '../security/network-target-guard.js';
import { SshHostKeyScanner } from '../integrations/ssh-host-key-scanner.js';
import { OxidizedClient } from '../integrations/oxidized-client.js';
import type { CredentialSyncService } from '../credentials/credential-sync.service.js';
import { DeviceApprovalsModel } from '../models/device-approvals.model.js';
import { CollectionStateModel } from '../models/collection-state.model.js';
import { AuditModel } from '../models/audit.model.js';
import { CollectionEventsService } from './collection-events.service.js';
import type { CollectionFailureService } from './collection-failure.service.js';

type ApprovedDevice = NonNullable<
    Awaited<ReturnType<DeviceApprovalsModel['lock']>>
>;
type CancelReason =
    | 'device_not_collectable'
    | 'device_safety_changed'
    | 'target_validation_failed'
    | 'ssh_host_key_changed';

export class CollectionDispatchService {
    constructor(
        private readonly database: Database,
        private readonly cipher: CredentialCipher,
        private readonly failures: Pick<CollectionFailureService, 'fail'>,
        private readonly synchronization: Pick<
            CredentialSyncService,
            'refreshHosts'
        >,
        private readonly collector: Pick<
            OxidizedClient,
            'collect'
        > = new OxidizedClient(),
        private readonly targets: Pick<
            NetworkTargetGuard,
            'assertApprovedResolution'
        > = new NetworkTargetGuard(),
        private readonly scanner: Pick<
            SshHostKeyScanner,
            'scan'
        > = new SshHostKeyScanner(),
    ) {}

    private async safe(
        model: DeviceApprovalsModel,
        device: ApprovedDevice,
    ): Promise<boolean> {
        const policy = await model.policy(device.oxidized_model);

        return (
            new ApprovalFingerprint(this.cipher).isCurrent(
                device,
                device.approval_fingerprint,
            ) &&
            new DeviceSafetyPolicy(policy.settings).allowsCollection(
                device,
                policy.custom,
            ) &&
            (policy.custom?.id ?? null) === device.custom_model_id
        );
    }

    private async cancel(
        client: PoolClient,
        id: string,
        deviceId: string,
        reason: CancelReason,
    ): Promise<{ invalidated: boolean }> {
        const invalidated = reason !== 'device_not_collectable';

        if (invalidated) {
            await new DeviceApprovalsModel(client).invalidate(
                deviceId,
                reason === 'ssh_host_key_changed'
                    ? 'host_key_changed'
                    : 'pending',
            );
            await new AuditModel(client).deviceSafetyInvalidated(
                null,
                deviceId,
                reason,
                { ip: null, userAgent: '' },
            );
        }

        await new CollectionStateModel(client).finish(id, 'cancelled', reason);
        await new CollectionEventsService(client).record(id, 'cancelled', {
            level: 'warning',
            context: { error_code: reason },
        });

        return { invalidated };
    }

    async dispatch(id: string): Promise<boolean> {
        if (!/^[1-9]\d{0,18}$/u.test(id) || BigInt(id) > 9223372036854775807n) {
            throw new Error('collection_run_invalid');
        }

        const prepared = await this.database.transaction<
            { node: string } | { invalidated: boolean } | null
        >(async (client) => {
            await client.query(
                "SELECT pg_advisory_xact_lock(hashtext('netkeep.credentials.sync'))",
            );
            const model = new CollectionStateModel(client);
            const run = await model.lock(id);

            if (
                !run ||
                run.status !== 'dispatched' ||
                run.trigger === 'diagnostic'
            ) {
                return null;
            }

            const approvals = new DeviceApprovalsModel(client);
            const device = await approvals.lock(run.device_id);

            if (
                !device ||
                !device.enabled ||
                device.approval_status !== 'approved'
            ) {
                return this.cancel(
                    client,
                    id,
                    run.device_id,
                    'device_not_collectable',
                );
            }

            const events = new CollectionEventsService(client);
            await events.record(id, 'target_validation_started');

            if (!(await this.safe(approvals, device))) {
                return this.cancel(
                    client,
                    id,
                    run.device_id,
                    'device_safety_changed',
                );
            }

            const target = device.hostname || device.ip_address;
            let addresses: string[];

            try {
                addresses = await this.targets.assertApprovedResolution(
                    target,
                    device.approved_resolved_addresses ?? [],
                );
            } catch {
                return this.cancel(
                    client,
                    id,
                    run.device_id,
                    'target_validation_failed',
                );
            }

            if (!addresses.length || addresses.length > 16) {
                return this.cancel(
                    client,
                    id,
                    run.device_id,
                    'target_validation_failed',
                );
            }

            await events.record(id, 'target_validation_passed');

            if (device.transport === 'ssh') {
                let fingerprint: string;

                try {
                    const scans = await Promise.all(
                        addresses.map((address) =>
                            this.scanner.scan(address, device.port),
                        ),
                    );
                    fingerprint = [
                        ...new Set(
                            scans.flatMap((scan) =>
                                scan.fingerprint.split(', '),
                            ),
                        ),
                    ]
                        .sort()
                        .join(', ');
                } catch {
                    return this.cancel(
                        client,
                        id,
                        run.device_id,
                        'target_validation_failed',
                    );
                }

                const expected = Buffer.from(
                    device.ssh_host_key_fingerprint ?? '',
                );
                const actual = Buffer.from(fingerprint);

                if (
                    !expected.length ||
                    expected.length !== actual.length ||
                    !timingSafeEqual(expected, actual)
                ) {
                    return this.cancel(
                        client,
                        id,
                        run.device_id,
                        'ssh_host_key_changed',
                    );
                }

                await events.record(id, 'ssh_validation_passed', {
                    context: { fingerprint_verified: true },
                });
            }

            try {
                await this.targets.assertApprovedResolution(target, addresses);
            } catch {
                return this.cancel(
                    client,
                    id,
                    run.device_id,
                    'target_validation_failed',
                );
            }

            await model.start(id, device.uuid);
            await events.record(id, 'started');

            return { node: device.uuid };
        });

        if (!prepared) {
            return false;
        }

        if ('invalidated' in prepared) {
            if (prepared.invalidated) {
                await this.synchronization.refreshHosts();
            }

            return false;
        }

        const result = await this.database.transaction<{
            accepted: boolean;
            attempted?: boolean;
            invalidated?: boolean;
        }>(async (client) => {
            await client.query(
                "SELECT pg_advisory_xact_lock(hashtext('netkeep.credentials.sync'))",
            );
            const model = new CollectionStateModel(client);
            const run = await model.lock(id);

            if (!run || run.status !== 'running') {
                return { accepted: false };
            }

            const approvals = new DeviceApprovalsModel(client);
            const device = await approvals.lock(run.device_id);

            if (
                !device ||
                !device.enabled ||
                device.approval_status !== 'approved'
            ) {
                return {
                    accepted: false,
                    ...(await this.cancel(
                        client,
                        id,
                        run.device_id,
                        'device_not_collectable',
                    )),
                };
            }

            if (!(await this.safe(approvals, device))) {
                return {
                    accepted: false,
                    ...(await this.cancel(
                        client,
                        id,
                        run.device_id,
                        'device_safety_changed',
                    )),
                };
            }

            let accepted = false;

            try {
                accepted = await this.collector.collect(prepared.node);
            } catch {
                accepted = false;
            }

            if (accepted) {
                await new CollectionEventsService(client).record(
                    id,
                    'engine_accepted',
                );
            }

            return { accepted, attempted: true };
        });

        if (result.invalidated) {
            await this.synchronization.refreshHosts();
        }

        if (result.attempted && !result.accepted) {
            await this.failures.fail(id, 'engine_failure');
        }

        return result.accepted;
    }
}
