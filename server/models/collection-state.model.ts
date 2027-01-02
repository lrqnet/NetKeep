import type { SqlExecutor } from '../database/database.js';

export class CollectionStateModel {
    constructor(private readonly database: SqlExecutor) {}

    async lock(id: string) {
        const reference = (
            await this.database.query<{ device_id: string }>(
                'SELECT device_id FROM collection_runs WHERE id=$1',
                [id],
            )
        ).rows[0];

        if (!reference) {
            return null;
        }

        await this.database.query(
            'SELECT id FROM devices WHERE id=$1 FOR UPDATE',
            [reference.device_id],
        );

        return (
            (
                await this.database.query<{
                    id: string;
                    device_id: string;
                    status: string;
                    trigger: string;
                    attempt: number;
                }>(
                    'SELECT id,device_id,status,trigger,attempt FROM collection_runs WHERE id=$1 FOR UPDATE',
                    [id],
                )
            ).rows[0] ?? null
        );
    }

    async start(id: string, node: string): Promise<void> {
        await this.database.query(
            "UPDATE collection_runs SET status='running',started_at=clock_timestamp() AT TIME ZONE 'UTC',engine_reference=$2,updated_at=clock_timestamp() AT TIME ZONE 'UTC' WHERE id=$1",
            [id, node],
        );
    }

    async finish(
        id: string,
        status: 'succeeded' | 'cancelled' | 'failed',
        errorCode: string | null,
    ): Promise<void> {
        await this.database.query(
            "UPDATE collection_runs SET status=$2,finished_at=CURRENT_TIMESTAMP AT TIME ZONE 'UTC',error_code=$3,updated_at=CURRENT_TIMESTAMP AT TIME ZONE 'UTC' WHERE id=$1",
            [id, status, errorCode],
        );
    }

    async markFailing(id: string, message: string): Promise<boolean> {
        const result = await this.database.query(
            "UPDATE devices SET status='failing',consecutive_failures=consecutive_failures+1,last_error=$2,updated_at=clock_timestamp() AT TIME ZONE 'UTC' WHERE id=$1 AND deleted_at IS NULL AND enabled=true AND approval_status='approved'",
            [id, message],
        );

        return result.rowCount === 1;
    }

    async retryAt(seconds: number): Promise<Date> {
        return (
            await this.database.query<{ due: Date }>(
                "SELECT clock_timestamp() + ($1 * interval '1 second') AS due",
                [seconds],
            )
        ).rows[0]!.due;
    }

    async markHealthy(id: string): Promise<void> {
        await this.database.query(
            "UPDATE devices SET status='healthy',consecutive_failures=0,last_error=NULL,updated_at=CURRENT_TIMESTAMP AT TIME ZONE 'UTC' WHERE id=$1 AND deleted_at IS NULL AND enabled=true AND approval_status='approved'",
            [id],
        );
    }
}
