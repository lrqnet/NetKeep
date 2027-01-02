import type { SqlExecutor } from '../database/database.js';

export class OxidizedEventsModel {
    constructor(private readonly database: SqlExecutor) {}

    async existingNode(eventId: string): Promise<string | null> {
        return (
            (
                await this.database.query<{ uuid: string }>(
                    'SELECT d.uuid FROM collection_run_events e JOIN collection_runs r ON r.id=e.collection_run_id JOIN devices d ON d.id=r.device_id WHERE e.event_id=$1::uuid',
                    [eventId],
                )
            ).rows[0]?.uuid ?? null
        );
    }

    async timely(date: Date): Promise<boolean> {
        return (
            await this.database.query<{ valid: boolean }>(
                "SELECT $1::timestamptz BETWEEN clock_timestamp()-interval '5 minutes' AND clock_timestamp()+interval '1 minute' AS valid",
                [date.toISOString()],
            )
        ).rows[0]!.valid;
    }

    async device(uuid: string): Promise<string | null> {
        return (
            (
                await this.database.query<{ id: string }>(
                    'SELECT id FROM devices WHERE uuid=$1::uuid AND deleted_at IS NULL FOR UPDATE',
                    [uuid],
                )
            ).rows[0]?.id ?? null
        );
    }

    async run(deviceId: string, failure: boolean) {
        return (
            (
                await this.database.query<{ id: string; trigger: string }>(
                    "SELECT id,trigger FROM collection_runs WHERE device_id=$1 AND created_at>=(clock_timestamp() AT TIME ZONE 'UTC')-interval '10 minutes' AND (status IN ('dispatched','running') OR ($2=false AND status='succeeded')) ORDER BY id DESC LIMIT 1 FOR UPDATE",
                    [deviceId, failure],
                )
            ).rows[0] ?? null
        );
    }
}
