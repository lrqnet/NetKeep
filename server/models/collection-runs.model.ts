import type { SqlExecutor } from '../database/database.js';

export type CollectionFilters = {
    status: string | null;
    origin: string | null;
    from: string | null;
    to: string | null;
    page: number;
};

function runSelection(privileged: boolean): string {
    return `SELECT r.id, jsonb_build_object(
        'uuid',r.uuid,'trigger',r.trigger,'status',r.status,'attempt',r.attempt,'priority',r.priority,
        'scheduled_for',to_char(r.scheduled_for,'YYYY-MM-DD"T"HH24:MI:SS"+00:00"'),
        'dispatched_at',to_char(r.dispatched_at,'YYYY-MM-DD"T"HH24:MI:SS"+00:00"'),
        'started_at',to_char(r.started_at,'YYYY-MM-DD"T"HH24:MI:SS"+00:00"'),
        'finished_at',to_char(r.finished_at,'YYYY-MM-DD"T"HH24:MI:SS"+00:00"'),
        'duration_seconds',extract(epoch FROM (r.finished_at-r.started_at)),
        'error_code',r.error_code,'requested_by',CASE WHEN u.id IS NULL THEN NULL ELSE jsonb_build_object('id',u.id,'name',u.name) END,
        'parent_uuid',p.uuid,
        'artifact',CASE WHEN a.uuid IS NULL THEN NULL ELSE jsonb_build_object(
            'uuid',a.uuid,'type',a.type,'size',a.size,'truncated',a.truncated,
            'expires_at',to_char(a.expires_at,'YYYY-MM-DD"T"HH24:MI:SS"+00:00"'),
            'purged_at',to_char(a.purged_at,'YYYY-MM-DD"T"HH24:MI:SS"+00:00"'),
            'available',a.purged_at IS NULL AND a.expires_at > CURRENT_TIMESTAMP AT TIME ZONE 'UTC'
        ) END
    ) ${privileged ? "|| jsonb_build_object('engine_reference',r.engine_reference)" : ''} AS payload
    FROM collection_runs r LEFT JOIN users u ON u.id=r.requested_by
    LEFT JOIN collection_runs p ON p.id=r.parent_id
    LEFT JOIN collection_run_artifacts a ON a.collection_run_id=r.id AND a.type='raw_trace'`;
}

export class CollectionRunsModel {
    constructor(private readonly database: SqlExecutor) {}

    async deviceExists(id: string): Promise<boolean> {
        return (
            (
                await this.database.query(
                    'SELECT id FROM devices WHERE id=$1 AND deleted_at IS NULL',
                    [id],
                )
            ).rowCount === 1
        );
    }

    async page(
        deviceId: string,
        filters: CollectionFilters,
        privileged: boolean,
    ) {
        const where = `WHERE r.device_id=$1 AND ($2::text IS NULL OR r.status=$2)
            AND ($3::text IS NULL OR r.trigger=$3)
            AND ($4::date IS NULL OR r.created_at::date >= $4::date)
            AND ($5::date IS NULL OR r.created_at::date <= $5::date)`;
        const values = [
            deviceId,
            filters.status,
            filters.origin,
            filters.from,
            filters.to,
        ];
        const count = await this.database.query<{ total: number }>(
            `SELECT count(*)::integer AS total FROM collection_runs r ${where}`,
            values,
        );
        const rows = await this.database.query<{
            payload: Record<string, unknown>;
        }>(
            `${runSelection(privileged)} ${where} ORDER BY r.id DESC LIMIT 25 OFFSET $6`,
            [...values, (filters.page - 1) * 25],
        );

        return {
            total: count.rows[0]!.total,
            data: rows.rows.map((row) => row.payload),
        };
    }

    async find(uuid: string, privileged: boolean) {
        return (
            (
                await this.database.query<{
                    id: string;
                    payload: Record<string, unknown>;
                }>(`${runSelection(privileged)} WHERE r.uuid=$1::uuid`, [uuid])
            ).rows[0] ?? null
        );
    }

    async events(runId: string, after: string, privileged: boolean) {
        const fields = privileged
            ? ", 'technical_message',technical_message,'context',context"
            : '';

        return (
            await this.database.query<{ payload: Record<string, unknown> }>(
                `SELECT jsonb_build_object('id',id,'event_id',event_id,'occurred_at',to_char(occurred_at,'YYYY-MM-DD"T"HH24:MI:SS"+00:00"'),'source',source,'level',level,'code',code ${fields}) AS payload FROM collection_run_events WHERE collection_run_id=$1 AND id>$2::bigint ORDER BY id LIMIT 200`,
                [runId, after],
            )
        ).rows.map((row) => row.payload);
    }
}
