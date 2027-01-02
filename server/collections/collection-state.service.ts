import type { Database } from '../database/database.js';
import { CollectionStateModel } from '../models/collection-state.model.js';
import { CollectionEventsService } from './collection-events.service.js';

export class CollectionStateService {
    constructor(private readonly database: Database) {}

    async succeed(id: string): Promise<boolean> {
        return this.finish(id, 'succeeded', null);
    }

    async cancel(id: string, errorCode: string): Promise<boolean> {
        if (!/^[a-z0-9_]{1,64}$/u.test(errorCode)) {
            throw new Error('collection_error_code_invalid');
        }

        return this.finish(id, 'cancelled', errorCode);
    }

    private async finish(
        id: string,
        status: 'succeeded' | 'cancelled',
        errorCode: string | null,
    ): Promise<boolean> {
        if (!/^[1-9]\d{0,18}$/u.test(id) || BigInt(id) > 9223372036854775807n) {
            throw new Error('collection_run_invalid');
        }

        return this.database.transaction(async (client) => {
            await client.query(
                "SELECT pg_advisory_xact_lock(hashtext('netkeep.credentials.sync'))",
            );
            const model = new CollectionStateModel(client);
            const run = await model.lock(id);

            if (
                !run ||
                !(
                    status === 'succeeded'
                        ? ['running']
                        : ['dispatched', 'running']
                ).includes(run.status)
            ) {
                return false;
            }

            await model.finish(id, status, errorCode);

            if (status === 'succeeded' && run.trigger !== 'diagnostic') {
                await model.markHealthy(run.device_id);
            }

            await new CollectionEventsService(client).record(
                id,
                status === 'succeeded' ? 'success' : 'cancelled',
                {
                    level: status === 'succeeded' ? 'info' : 'warning',
                    context: errorCode ? { error_code: errorCode } : null,
                },
            );

            return true;
        });
    }
}
