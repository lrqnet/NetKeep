import type { Database } from '../database/database.js';
import type { CredentialSyncService } from '../credentials/credential-sync.service.js';
import type { CollectionFailureService } from '../collections/collection-failure.service.js';
import { CollectionStateModel } from '../models/collection-state.model.js';
import { BackupReconciliationModel } from '../models/backup-reconciliation.model.js';
import { NotificationOutboxModel } from '../models/notification-outbox.model.js';
import { CollectionEventsService } from '../collections/collection-events.service.js';
import { TechnicalSanitizer } from '../collections/technical-sanitizer.js';
import { GitHistory } from './git-history.js';
import type { GitVersion } from './git-history.js';

type ReconciliationResult = {
    created: number;
    failed: number;
    recovered: number;
};

export class BackupReconciliationService {
    constructor(
        private readonly database: Database,
        private readonly failures: CollectionFailureService,
        private readonly synchronization: Pick<
            CredentialSyncService,
            'refreshHosts'
        >,
        private readonly history: Pick<
            GitHistory,
            'versions'
        > = new GitHistory(),
    ) {}

    async reconcileStored(): Promise<ReconciliationResult> {
        let after = '0';
        const counts = { created: 0, failed: 0, recovered: 0 };
        const model = new BackupReconciliationModel(this.database);

        for (;;) {
            const pending = await model.pendingStored(after);

            if (!pending.length) {
                return counts;
            }

            for (const run of pending) {
                const result = await this.reconcile(run.id, run.ended, false);
                counts.created += result.created;
                counts.failed += result.failed;
                counts.recovered += result.recovered;
                after = run.id;
            }
        }
    }

    async reconcile(
        id: string,
        ended: Date,
        failWhenMissing = true,
    ): Promise<ReconciliationResult> {
        if (
            !/^[1-9]\d{0,18}$/u.test(id) ||
            BigInt(id) > 9223372036854775807n ||
            !Number.isFinite(ended.getTime())
        ) {
            throw new Error('backup_reconciliation_invalid');
        }

        const result = await this.database.transaction(async (client) => {
            const counts = { created: 0, failed: 0, recovered: 0 };
            await client.query(
                "SELECT pg_advisory_xact_lock(hashtext('netkeep.credentials.sync'))",
            );
            const state = new CollectionStateModel(client);
            const run = await state.lock(id);

            if (
                !run ||
                run.status !== 'running' ||
                run.trigger === 'diagnostic'
            ) {
                return { ...counts, invalidated: false };
            }

            const model = new BackupReconciliationModel(client);
            const device = await model.context(id);

            if (
                !device ||
                !device.enabled ||
                device.approval_status !== 'approved' ||
                !device.started_at ||
                ended < device.started_at
            ) {
                return { ...counts, invalidated: false };
            }

            const complete = async () => {
                await state.finish(id, 'succeeded', null);
                await state.markHealthy(device.device_id);
                await new CollectionEventsService(client).record(id, 'success');
            };

            if (await model.recorded(id)) {
                await complete();

                return { ...counts, invalidated: false };
            }

            let latest: GitVersion | undefined;
            let error: string | null = null;

            try {
                latest = (await this.history.versions(device, 1))[0];
            } catch {
                error = 'configuration_history_unavailable';
            }

            if (!latest) {
                if (!error && !failWhenMissing) {
                    return { ...counts, invalidated: false };
                }

                const failed = await this.failures.failInTransaction(
                    client,
                    id,
                    error ?? 'configuration_not_persisted',
                );

                return {
                    ...counts,
                    failed: failed.changed ? 1 : 0,
                    invalidated: failed.invalidated,
                };
            }

            const previous = await model.previous(
                device.device_id,
                latest.hash,
            );
            const belongs = new Date(latest.date) >= device.started_at;
            const changed = belongs && !previous.same && previous.any;
            const recovered = device.status === 'failing';
            const sanitizer = new TechnicalSanitizer();
            const metadata: Record<string, unknown> = {
                engine_status: 'success',
                configuration_changed: belongs && !previous.same,
                ...(belongs
                    ? {
                          subject: sanitizer.message(latest.subject),
                          author: sanitizer.message(latest.author),
                      }
                    : {}),
            };
            await model.record(
                id,
                device.device_id,
                device.started_at,
                ended,
                latest,
                changed,
                metadata,
            );
            await complete();
            const outbox = new NotificationOutboxModel(client);

            if (recovered) {
                await outbox.backupAlert(
                    'recovery',
                    device.device_id,
                    device.name,
                );
            }

            if (changed) {
                await outbox.backupAlert(
                    'change',
                    device.device_id,
                    device.name,
                    latest.hash,
                );
            }

            return {
                created: 1,
                failed: 0,
                recovered: recovered ? 1 : 0,
                invalidated: false,
            };
        });

        if (result.invalidated) {
            await this.synchronization.refreshHosts();
        }

        return {
            created: result.created,
            failed: result.failed,
            recovered: result.recovered,
        };
    }
}
