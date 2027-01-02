import type { Database } from '../database/database.js';
import { DashboardModel } from '../models/dashboard.model.js';
import type { OxidizedClient } from '../integrations/oxidized-client.js';

export class DashboardService {
    private readonly model: DashboardModel;
    constructor(
        database: Database,
        private readonly oxidized: OxidizedClient,
    ) {
        this.model = new DashboardModel(database);
    }

    async data() {
        const [stats, recentDevices, recentChanges, engine] = await Promise.all(
            [
                this.model.stats(),
                this.model.recentDevices(),
                this.model.recentChanges(),
                this.oxidized.health(),
            ],
        );

        return { stats, recentDevices, recentChanges, engine };
    }
}
