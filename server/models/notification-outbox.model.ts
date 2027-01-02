import type { SqlExecutor } from '../database/database.js';

export class NotificationOutboxModel {
    constructor(private readonly database: SqlExecutor) {}

    async backupAlert(
        event: 'recovery' | 'change' | 'failure',
        deviceId: string,
        device: string,
        commit?: string,
    ): Promise<void> {
        await this.database.query(
            `INSERT INTO jobs (queue,payload,attempts,reserved_at,available_at,created_at)
             VALUES ('netkeep.alerts',$1,0,NULL,floor(extract(epoch FROM clock_timestamp()))::integer,floor(extract(epoch FROM clock_timestamp()))::integer)`,
            [
                JSON.stringify({
                    version: 1,
                    type: 'notification',
                    event,
                    messageKey:
                        event === 'recovery'
                            ? 'netkeep.alerts.device_recovered'
                            : event === 'failure'
                              ? 'netkeep.alerts.device_failed'
                              : 'netkeep.alerts.device_changed',
                    context: {
                        device_id: deviceId,
                        device,
                        ...(commit ? { git_commit: commit } : {}),
                    },
                }),
            ],
        );
    }
}
