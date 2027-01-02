import type { Database } from '../database/database.js';
import { CollectionQueueModel } from '../models/collection-queue.model.js';
import type { ClaimedCollection } from '../models/collection-queue.model.js';
import { CollectionEventsService } from './collection-events.service.js';

export class CollectionQueueService {
    private readonly globalLimit: number;
    private readonly siteLimit: number;

    constructor(
        private readonly database: Database,
        concurrency = Number(process.env.NETKEEP_COLLECTION_CONCURRENCY ?? 5),
        siteConcurrency = Number(
            process.env.NETKEEP_SITE_COLLECTION_CONCURRENCY ?? 2,
        ),
    ) {
        if (
            !Number.isSafeInteger(concurrency) ||
            !Number.isSafeInteger(siteConcurrency)
        ) {
            throw new Error('collection_concurrency_invalid');
        }

        this.globalLimit = Math.max(1, Math.min(20, concurrency));
        this.siteLimit = Math.max(1, Math.min(2, siteConcurrency));
    }

    async claim(): Promise<ClaimedCollection[]> {
        return this.database.transaction(async (client) => {
            await client.query(
                "SELECT pg_advisory_xact_lock(hashtext('netkeep.credentials.sync'))",
            );
            const model = new CollectionQueueModel(client);
            const configured = await model.configuredConcurrency();
            const limit =
                typeof configured === 'number' &&
                Number.isSafeInteger(configured)
                    ? Math.max(1, Math.min(20, configured))
                    : this.globalLimit;
            const available = Math.max(0, limit - (await model.activeCount()));

            if (!available) {
                return [];
            }

            const runs = await model.eligible(available, this.siteLimit);
            const events = new CollectionEventsService(client);

            for (const run of runs) {
                await model.dispatch(run.id);
                await events.record(run.id, 'dispatched');
            }

            return runs;
        });
    }
}
