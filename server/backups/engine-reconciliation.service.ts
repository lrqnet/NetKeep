import type { Database } from '../database/database.js';
import type { CredentialSyncService } from '../credentials/credential-sync.service.js';
import type { CollectionFailureService } from '../collections/collection-failure.service.js';
import { CollectionStateModel } from '../models/collection-state.model.js';
import { BackupReconciliationModel } from '../models/backup-reconciliation.model.js';
import { NotificationOutboxModel } from '../models/notification-outbox.model.js';
import { OxidizedClient } from '../integrations/oxidized-client.js';
import type { OxidizedState } from '../integrations/oxidized-state.js';
import type { BackupReconciliationService } from './backup-reconciliation.service.js';

export class EngineReconciliationService {
    constructor(
        private readonly database: Database,
        private readonly backups: BackupReconciliationService,
        private readonly failures: CollectionFailureService,
        private readonly synchronization: Pick<
            CredentialSyncService,
            'refreshHosts'
        >,
        private readonly collector: Pick<
            OxidizedClient,
            'collectionStates'
        > = new OxidizedClient(),
    ) {}

    async reconcile(): Promise<{
        available: boolean;
        created: number;
        failed: number;
        recovered: number;
    }> {
        const states = await this.collector.collectionStates();
        const counts = {
            available: states !== null,
            created: 0,
            failed: 0,
            recovered: 0,
        };

        if (states === null) {
            return counts;
        }

        const snapshots = new Map(states.map((state) => [state.uuid, state]));
        const model = new BackupReconciliationModel(this.database);
        let after = '0';

        for (;;) {
            const runs = await model.running(after);

            if (!runs.length) {
                return counts;
            }

            for (const run of runs) {
                after = run.id;
                const snapshot = snapshots.get(run.uuid);

                if (!snapshot) {
                    continue;
                }

                if (
                    ['error', 'failed', 'no_connection'].includes(
                        snapshot.status,
                    )
                ) {
                    if (await this.fail(run.id, snapshot)) {
                        counts.failed++;
                    }
                } else {
                    const result = await this.backups.reconcile(
                        run.id,
                        snapshot.ended,
                    );
                    counts.created += result.created;
                    counts.failed += result.failed;
                    counts.recovered += result.recovered;
                }
            }
        }
    }

    private async fail(id: string, snapshot: OxidizedState): Promise<boolean> {
        const result = await this.database.transaction(async (client) => {
            await client.query(
                "SELECT pg_advisory_xact_lock(hashtext('netkeep.credentials.sync'))",
            );
            const run = await new CollectionStateModel(client).lock(id);

            if (
                !run ||
                run.status !== 'running' ||
                run.trigger === 'diagnostic'
            ) {
                return { changed: false, invalidated: false };
            }

            const device = await new BackupReconciliationModel(client).context(
                id,
            );

            if (
                !device ||
                device.uuid !== snapshot.uuid ||
                !device.enabled ||
                device.approval_status !== 'approved' ||
                !device.started_at ||
                snapshot.ended < device.started_at
            ) {
                return { changed: false, invalidated: false };
            }

            const result = await this.failures.failInTransaction(
                client,
                id,
                'engine_failure',
            );

            if (result.changed && device.status !== 'failing') {
                await new NotificationOutboxModel(client).backupAlert(
                    'failure',
                    device.device_id,
                    device.name,
                );
            }

            return result;
        });

        if (result.invalidated) {
            await this.synchronization.refreshHosts();
        }

        return result.changed;
    }
}
