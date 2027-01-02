import { randomInt } from 'node:crypto';
import type { Database } from '../database/database.js';
import type { CredentialSyncService } from '../credentials/credential-sync.service.js';
import { CollectionScheduleModel } from '../models/collection-schedule.model.js';
import type { CollectionRequestService } from './collection-request.service.js';

export class CollectionScheduleService {
    constructor(
        private readonly database: Database,
        private readonly requests: CollectionRequestService,
        private readonly synchronization: Pick<
            CredentialSyncService,
            'refreshHosts'
        >,
    ) {}

    async scheduleDue(): Promise<number> {
        let after = '0';
        let count = 0;
        const model = new CollectionScheduleModel(this.database);

        for (;;) {
            const ids = await model.due(after);

            if (!ids.length) {
                return count;
            }

            for (const id of ids) {
                const result = await this.database.transaction(
                    async (client) => {
                        await client.query(
                            "SELECT pg_advisory_xact_lock(hashtext('netkeep.credentials.sync'))",
                        );
                        const schedule = new CollectionScheduleModel(client);
                        const device = await schedule.lockDue(id);

                        if (!device) {
                            return { scheduled: false, invalidated: false };
                        }

                        const requested =
                            await this.requests.requestInTransaction(
                                client,
                                id,
                                'scheduled',
                            );

                        if ('error' in requested) {
                            return {
                                scheduled: false,
                                invalidated: requested.invalidated === true,
                            };
                        }

                        const jitter = randomInt(
                            0,
                            Math.max(
                                1,
                                Math.floor(device.backup_interval * 0.1),
                            ) + 1,
                        );
                        await schedule.advance(
                            id,
                            device.backup_interval + jitter,
                        );

                        return { scheduled: true, invalidated: false };
                    },
                );

                if (result.invalidated) {
                    await this.synchronization.refreshHosts();
                }

                if (result.scheduled) {
                    count++;
                }

                after = id;
            }
        }
    }
}
