import { randomUUID } from 'node:crypto';
import type { SqlExecutor } from '../database/database.js';

export type CollectionTrigger =
    'manual' | 'scheduled' | 'retry' | 'model_test' | 'diagnostic';
export type RequestedCollection = {
    id: string;
    uuid: string;
    device_id: string;
    trigger: CollectionTrigger;
    status: string;
    attempt: number;
    priority: number;
    scheduled_for: Date;
};
const fields =
    "id,uuid,device_id,trigger,status,attempt,priority,scheduled_for AT TIME ZONE 'UTC' AS scheduled_for";

export class CollectionRequestsModel {
    constructor(private readonly database: SqlExecutor) {}

    async pending(deviceId: string): Promise<RequestedCollection | null> {
        return (
            (
                await this.database.query<RequestedCollection>(
                    `SELECT ${fields} FROM collection_runs WHERE device_id=$1 AND status IN ('queued','dispatched','running','cooldown') ORDER BY id DESC LIMIT 1 FOR UPDATE`,
                    [deviceId],
                )
            ).rows[0] ?? null
        );
    }

    async parent(id: string, deviceId: string) {
        return (
            (
                await this.database.query<{
                    id: string;
                    uuid: string;
                    attempt: number;
                }>(
                    'SELECT id,uuid,attempt FROM collection_runs WHERE id=$1 AND device_id=$2 FOR UPDATE',
                    [id, deviceId],
                )
            ).rows[0] ?? null
        );
    }

    async cooldown(deviceId: string): Promise<Date | null> {
        return (
            (
                await this.database.query<{ until: Date }>(
                    "SELECT manual_cooldown_until AT TIME ZONE 'UTC' AS until FROM devices WHERE id=$1 AND manual_cooldown_until > clock_timestamp() AT TIME ZONE 'UTC'",
                    [deviceId],
                )
            ).rows[0]?.until ?? null
        );
    }

    async create(
        deviceId: string,
        trigger: CollectionTrigger,
        requester: string | null,
        attempt: number,
        parent: string | null,
        scheduled: Date | null,
    ): Promise<RequestedCollection> {
        const result = await this.database.query<RequestedCollection>(
            `WITH timing AS (SELECT clock_timestamp() AT TIME ZONE 'UTC' AS now), schedule AS (SELECT now,COALESCE($7::timestamptz AT TIME ZONE 'UTC',now) AS due FROM timing)
            INSERT INTO collection_runs (uuid,device_id,requested_by,parent_id,trigger,status,attempt,priority,scheduled_for,cooldown_until,created_at,updated_at)
            SELECT $1::uuid,$2,$3,$4,$5::varchar(24),CASE WHEN due>now THEN 'cooldown' ELSE 'queued' END,$6,CASE WHEN $5::varchar(24)='diagnostic' THEN 200 WHEN $5::varchar(24)='manual' THEN 100 ELSE 0 END,due,CASE WHEN due>now THEN due ELSE NULL END,now,now FROM schedule RETURNING ${fields}`,
            [
                randomUUID(),
                deviceId,
                requester,
                parent,
                trigger,
                attempt,
                scheduled?.toISOString() ?? null,
            ],
        );

        return result.rows[0]!;
    }

    async setCooldown(deviceId: string, seconds: number): Promise<void> {
        await this.database.query(
            "UPDATE devices SET manual_cooldown_until=(clock_timestamp() AT TIME ZONE 'UTC') + ($2 * interval '1 second'),updated_at=clock_timestamp() AT TIME ZONE 'UTC' WHERE id=$1",
            [deviceId, seconds],
        );
    }
}
