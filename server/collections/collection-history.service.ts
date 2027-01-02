import type { Database } from '../database/database.js';
import { CollectionRunsModel } from '../models/collection-runs.model.js';
import type { CollectionFilters } from '../models/collection-runs.model.js';
import { isAuthorized } from '../security/authorization.js';
import type { Principal } from '../security/authorization.js';

export class CollectionHistoryService {
    private readonly model: CollectionRunsModel;
    constructor(database: Database) {
        this.model = new CollectionRunsModel(database);
    }

    async page(deviceId: string, filters: CollectionFilters, actor: Principal) {
        if (!(await this.model.deviceExists(deviceId))) {
            return null;
        }

        const { data, total } = await this.model.page(
            deviceId,
            filters,
            isAuthorized(actor, 'system'),
        );

        return {
            data,
            meta: {
                current_page: filters.page,
                last_page: Math.max(1, Math.ceil(total / 25)),
                per_page: 25,
                total,
            },
        };
    }

    async events(uuid: string, after: string, actor: Principal) {
        const privileged = isAuthorized(actor, 'system');
        const run = await this.model.find(uuid, privileged);

        if (!run) {
            return null;
        }

        return {
            run: run.payload,
            events: await this.model.events(run.id, after, privileged),
        };
    }
}
