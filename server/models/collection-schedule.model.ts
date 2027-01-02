import type { SqlExecutor } from '../database/database.js';

export class CollectionScheduleModel {
    constructor(private readonly database: SqlExecutor) {}

    async due(after: string): Promise<string[]> {
        return (
            await this.database.query<{ id: string }>(
                "SELECT id FROM devices WHERE id>$1 AND deleted_at IS NULL AND enabled=true AND approval_status='approved' AND (next_collection_at IS NULL OR next_collection_at<=clock_timestamp() AT TIME ZONE 'UTC') ORDER BY id LIMIT 250",
                [after],
            )
        ).rows.map((row) => row.id);
    }

    async lockDue(id: string): Promise<{ backup_interval: number } | null> {
        return (
            (
                await this.database.query<{ backup_interval: number }>(
                    "SELECT backup_interval FROM devices WHERE id=$1 AND deleted_at IS NULL AND enabled=true AND approval_status='approved' AND (next_collection_at IS NULL OR next_collection_at<=clock_timestamp() AT TIME ZONE 'UTC') FOR UPDATE",
                    [id],
                )
            ).rows[0] ?? null
        );
    }

    async advance(id: string, seconds: number): Promise<void> {
        await this.database.query(
            "UPDATE devices SET next_collection_at=(clock_timestamp() AT TIME ZONE 'UTC')+($2 * interval '1 second'),updated_at=clock_timestamp() AT TIME ZONE 'UTC' WHERE id=$1",
            [id, seconds],
        );
    }
}
