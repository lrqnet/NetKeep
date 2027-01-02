import type { SqlExecutor } from '../database/database.js';

type RecoveryKind = 'requeue' | 'timeout' | null;

export class CollectionRecoveryModel {
    constructor(private readonly database: SqlExecutor) {}

    async candidates(after: string): Promise<string[]> {
        return (
            await this.database.query<{ id: string }>(
                `SELECT r.id FROM collection_runs r JOIN devices d ON d.id=r.device_id
             WHERE r.id>$1 AND (
                (r.status='dispatched' AND r.dispatched_at <= (clock_timestamp() AT TIME ZONE 'UTC') - interval '2 minutes')
                OR (r.status='running' AND r.started_at <= (clock_timestamp() AT TIME ZONE 'UTC') - (greatest(d.timeout+60,60)*interval '1 second'))
             ) ORDER BY r.id LIMIT 100`,
                [after],
            )
        ).rows.map((row) => row.id);
    }

    async kind(id: string): Promise<RecoveryKind> {
        return (
            (
                await this.database.query<{ kind: RecoveryKind }>(
                    `SELECT CASE
                WHEN r.status='dispatched' AND r.dispatched_at <= (clock_timestamp() AT TIME ZONE 'UTC') - interval '2 minutes' THEN 'requeue'
                WHEN r.status='running' AND r.started_at <= (clock_timestamp() AT TIME ZONE 'UTC') - (greatest(d.timeout+60,60)*interval '1 second') THEN 'timeout'
                ELSE NULL END AS kind
             FROM collection_runs r JOIN devices d ON d.id=r.device_id WHERE r.id=$1`,
                    [id],
                )
            ).rows[0]?.kind ?? null
        );
    }

    async requeue(id: string): Promise<void> {
        await this.database.query(
            "UPDATE collection_runs SET status='queued',dispatched_at=NULL,updated_at=clock_timestamp() AT TIME ZONE 'UTC' WHERE id=$1",
            [id],
        );
    }
}
