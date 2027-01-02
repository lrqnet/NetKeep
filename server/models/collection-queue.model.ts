import type { SqlExecutor } from '../database/database.js';
import type { CollectionTrigger } from './collection-requests.model.js';

export type ClaimedCollection = { id: string; trigger: CollectionTrigger };

export class CollectionQueueModel {
    constructor(private readonly database: SqlExecutor) {}

    async configuredConcurrency(): Promise<unknown> {
        return (
            await this.database.query<{ concurrency: unknown }>(
                "SELECT settings::jsonb->'collection_concurrency' AS concurrency FROM organizations ORDER BY id LIMIT 1",
            )
        ).rows[0]?.concurrency;
    }

    async activeCount(): Promise<number> {
        return Number(
            (
                await this.database.query<{ count: string }>(
                    "SELECT count(*) FROM collection_runs WHERE status IN ('dispatched','running')",
                )
            ).rows[0]!.count,
        );
    }

    async eligible(
        available: number,
        siteLimit: number,
    ): Promise<ClaimedCollection[]> {
        return (
            await this.database.query<ClaimedCollection>(
                `WITH active AS (
                SELECT coalesce('site-' || d.site_id::text,'device-' || d.id::text) AS site_key,count(*) AS count
                FROM collection_runs r JOIN devices d ON d.id=r.device_id
                WHERE r.status IN ('dispatched','running') GROUP BY site_key
            ), ranked AS (
                SELECT r.id,r.priority,r.scheduled_for,
                    row_number() OVER (PARTITION BY coalesce('site-' || d.site_id::text,'device-' || d.id::text)
                        ORDER BY r.priority DESC,r.scheduled_for,r.id) AS site_position,
                    coalesce(a.count,0) AS active_count
                FROM collection_runs r JOIN devices d ON d.id=r.device_id
                LEFT JOIN active a ON a.site_key=coalesce('site-' || d.site_id::text,'device-' || d.id::text)
                WHERE r.status IN ('queued','cooldown') AND r.scheduled_for <= clock_timestamp() AT TIME ZONE 'UTC'
            )
            SELECT r.id,r.trigger FROM ranked q JOIN collection_runs r ON r.id=q.id
            WHERE q.site_position+q.active_count <= $2
            ORDER BY q.priority DESC,q.scheduled_for,q.id LIMIT $1 FOR UPDATE OF r`,
                [available, siteLimit],
            )
        ).rows;
    }

    async dispatch(id: string): Promise<void> {
        await this.database.query(
            "UPDATE collection_runs SET status='dispatched',dispatched_at=clock_timestamp() AT TIME ZONE 'UTC',cooldown_until=NULL,updated_at=clock_timestamp() AT TIME ZONE 'UTC' WHERE id=$1",
            [id],
        );
    }
}
