import type { Database } from '../database/database.js';
import type { CredentialSyncService } from '../credentials/credential-sync.service.js';
import { CollectionRecoveryModel } from '../models/collection-recovery.model.js';
import { CollectionStateModel } from '../models/collection-state.model.js';
import { CollectionEventsService } from './collection-events.service.js';
import type { CollectionFailureService } from './collection-failure.service.js';

export class CollectionRecoveryService {
    constructor(
        private readonly database: Database,
        private readonly failures: CollectionFailureService,
        private readonly synchronization: Pick<
            CredentialSyncService,
            'refreshHosts'
        >,
    ) {}

    async recover(): Promise<{ requeued: number; failed: number }> {
        const counts = { requeued: 0, failed: 0 };
        let after = '0';
        const model = new CollectionRecoveryModel(this.database);

        for (;;) {
            const ids = await model.candidates(after);

            if (!ids.length) {
                return counts;
            }

            for (const id of ids) {
                const result = await this.database.transaction(
                    async (client) => {
                        await client.query(
                            "SELECT pg_advisory_xact_lock(hashtext('netkeep.credentials.sync'))",
                        );
                        const state = new CollectionStateModel(client);

                        if (!(await state.lock(id))) {
                            return { kind: null, invalidated: false };
                        }

                        const recovery = new CollectionRecoveryModel(client);
                        const kind = await recovery.kind(id);

                        if (kind === 'requeue') {
                            await recovery.requeue(id);
                            await new CollectionEventsService(client).record(
                                id,
                                'queued',
                                {
                                    source: 'scheduler',
                                    level: 'warning',
                                    context: { reason: 'dispatch_timeout' },
                                },
                            );
                        }

                        if (kind === 'timeout') {
                            const failed =
                                await this.failures.failInTransaction(
                                    client,
                                    id,
                                    'collection_timelimit',
                                );

                            return {
                                kind: failed.changed ? kind : null,
                                invalidated: failed.invalidated,
                            };
                        }

                        return { kind, invalidated: false };
                    },
                );

                if (result.invalidated) {
                    await this.synchronization.refreshHosts();
                }

                if (result.kind === 'requeue') {
                    counts.requeued++;
                }

                if (result.kind === 'timeout') {
                    counts.failed++;
                }

                after = id;
            }
        }
    }
}
