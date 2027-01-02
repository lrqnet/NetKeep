import type { PoolClient } from 'pg';
import type { Database } from '../database/database.js';
import { DeviceApprovalsModel } from '../models/device-approvals.model.js';
import { CollectionRequestsModel } from '../models/collection-requests.model.js';
import type {
    CollectionTrigger,
    RequestedCollection,
} from '../models/collection-requests.model.js';
import { UsersModel } from '../models/users.model.js';
import type { AuthUser } from '../models/users.model.js';
import { AuditModel } from '../models/audit.model.js';
import type { AuditContext } from '../models/audit.model.js';
import { authenticationVersion } from '../auth/authentication.service.js';
import { isAuthorized } from '../security/authorization.js';
import { DeviceSafetyPolicy } from '../security/device-safety-policy.js';
import { NetworkTargetGuard } from '../security/network-target-guard.js';
import type { CredentialCipher } from '../security/credential-cipher.js';
import type { CredentialSyncService } from '../credentials/credential-sync.service.js';
import { ApprovalFingerprint } from '../devices/approval-fingerprint.js';
import { CollectionEventsService } from './collection-events.service.js';

export type CollectionRequestOptions = {
    actor?: AuthUser;
    force?: boolean;
    attempt?: number;
    parentId?: string;
    scheduledFor?: Date;
    rejectActive?: boolean;
    audit?: AuditContext;
};
export type CollectionRequestResult =
    | { run: RequestedCollection; created: boolean }
    | {
          error:
              | 'forbidden'
              | 'missing'
              | 'collection_requires_approval'
              | 'collection_approval_invalidated'
              | 'target_validation_failed'
              | 'collection_active'
              | 'collection_cooldown'
              | 'parent_invalid';
          invalidated?: boolean;
          until?: string;
      };

export class CollectionRequestService {
    constructor(
        private readonly database: Database,
        private readonly cipher: CredentialCipher,
        private readonly synchronization: Pick<
            CredentialSyncService,
            'refreshHosts'
        >,
        private readonly targets: Pick<
            NetworkTargetGuard,
            'assertApprovedResolution'
        > = new NetworkTargetGuard(),
        private readonly manualCooldown = Number(
            process.env.NETKEEP_MANUAL_COLLECTION_COOLDOWN ?? 300,
        ),
    ) {
        if (
            !Number.isSafeInteger(manualCooldown) ||
            manualCooldown < 0 ||
            manualCooldown > 2147483647
        ) {
            throw new Error('collection_cooldown_invalid');
        }
    }

    async request(
        deviceId: string,
        trigger: CollectionTrigger,
        options: CollectionRequestOptions = {},
    ): Promise<CollectionRequestResult> {
        const result = await this.database.transaction((client) =>
            this.requestInTransaction(client, deviceId, trigger, options),
        );

        if ('invalidated' in result && result.invalidated) {
            await this.synchronization.refreshHosts();
        }

        return result;
    }

    async requestInTransaction(
        client: PoolClient,
        deviceId: string,
        trigger: CollectionTrigger,
        options: CollectionRequestOptions = {},
    ): Promise<CollectionRequestResult> {
        const validId = (id: string) =>
            /^[1-9]\d{0,18}$/u.test(id) && BigInt(id) <= 9223372036854775807n;
        const attempt = options.attempt ?? 1;

        if (
            !validId(deviceId) ||
            (options.parentId !== undefined && !validId(options.parentId)) ||
            ![
                'manual',
                'scheduled',
                'retry',
                'model_test',
                'diagnostic',
            ].includes(trigger) ||
            !Number.isInteger(attempt) ||
            attempt < 1 ||
            attempt > 32767 ||
            (options.scheduledFor &&
                !Number.isFinite(options.scheduledFor.getTime()))
        ) {
            throw new Error('collection_request_invalid');
        }

        await client.query(
            "SELECT pg_advisory_xact_lock(hashtext('netkeep.credentials.sync'))",
        );

        if (options.actor) {
            const current = await new UsersModel(client).findById(
                options.actor.id,
                true,
            );

            if (
                !current ||
                !isAuthorized(
                    current,
                    options.force || trigger === 'diagnostic'
                        ? 'system'
                        : 'inventory',
                ) ||
                authenticationVersion(current) !==
                    authenticationVersion(options.actor)
            ) {
                return { error: 'forbidden' };
            }
        } else if (
            trigger === 'manual' ||
            trigger === 'diagnostic' ||
            options.force
        ) {
            return { error: 'forbidden' };
        }

        const approvals = new DeviceApprovalsModel(client);
        const device = await approvals.lock(deviceId);

        if (!device) {
            return { error: 'missing' };
        }

        if (!device.enabled || device.approval_status !== 'approved') {
            return { error: 'collection_requires_approval' };
        }

        const policy = await approvals.policy(device.oxidized_model);
        const invalidate = async (
            reason: 'device_safety_changed' | 'target_validation_failed',
        ): Promise<CollectionRequestResult> => {
            await approvals.invalidate(deviceId);
            await new AuditModel(client).deviceSafetyInvalidated(
                options.actor?.id ?? null,
                deviceId,
                reason,
                options.audit ?? { ip: null, userAgent: '' },
            );

            return {
                error:
                    reason === 'device_safety_changed'
                        ? 'collection_approval_invalidated'
                        : 'target_validation_failed',
                invalidated: true,
            };
        };

        if (
            !new ApprovalFingerprint(this.cipher).isCurrent(
                device,
                device.approval_fingerprint,
            ) ||
            !new DeviceSafetyPolicy(policy.settings).allowsCollection(
                device,
                policy.custom,
            ) ||
            (policy.custom?.id ?? null) !== device.custom_model_id
        ) {
            return invalidate('device_safety_changed');
        }

        try {
            await this.targets.assertApprovedResolution(
                device.hostname || device.ip_address,
                device.approved_resolved_addresses ?? [],
            );
        } catch {
            return invalidate('target_validation_failed');
        }

        const model = new CollectionRequestsModel(client);
        const pending = await model.pending(deviceId);

        if (pending) {
            return options.rejectActive
                ? { error: 'collection_active' }
                : { run: pending, created: false };
        }

        if (trigger === 'manual' && !options.force) {
            const until = await model.cooldown(deviceId);

            if (until) {
                return {
                    error: 'collection_cooldown',
                    until: until.toISOString(),
                };
            }
        }

        const parent = options.parentId
            ? await model.parent(options.parentId, deviceId)
            : null;

        if (
            options.parentId &&
            (!parent || (trigger === 'retry' && attempt !== parent.attempt + 1))
        ) {
            return { error: 'parent_invalid' };
        }

        const run = await model.create(
            deviceId,
            trigger,
            options.actor?.id ?? null,
            attempt,
            parent?.id ?? null,
            options.scheduledFor ?? null,
        );

        if (trigger === 'manual') {
            await model.setCooldown(deviceId, this.manualCooldown);
        }

        const events = new CollectionEventsService(client);
        await events.record(run.id, 'queued', {
            context: {
                trigger,
                attempt,
                ...(parent ? { parent_uuid: parent.uuid } : {}),
                scheduled_for: run.scheduled_for.toISOString(),
            },
        });

        if (parent) {
            await events.record(parent.id, 'retry_scheduled', {
                level: 'warning',
                context: {
                    retry_uuid: run.uuid,
                    attempt,
                    scheduled_for: run.scheduled_for.toISOString(),
                },
            });
        }

        return { run, created: true };
    }
}
