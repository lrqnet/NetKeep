import type { SqlExecutor } from '../database/database.js';
import type { GitVersion } from '../backups/git-history.js';

export class BackupReconciliationModel {
    constructor(private readonly database: SqlExecutor) {}

    async running(after: string): Promise<{ id: string; uuid: string }[]> {
        return (
            await this.database.query<{ id: string; uuid: string }>(
                "SELECT r.id,d.uuid FROM collection_runs r JOIN devices d ON d.id=r.device_id WHERE r.id>$1 AND r.status='running' AND r.trigger<>'diagnostic' AND d.enabled=true AND d.approval_status='approved' AND d.deleted_at IS NULL ORDER BY r.id LIMIT 100",
                [after],
            )
        ).rows;
    }

    async pendingStored(after: string): Promise<{ id: string; ended: Date }[]> {
        return (
            await this.database.query<{ id: string; ended: Date }>(
                `SELECT r.id,max(e.occurred_at) AT TIME ZONE 'UTC' AS ended
             FROM collection_runs r JOIN collection_run_events e ON e.collection_run_id=r.id
             JOIN devices d ON d.id=r.device_id
             WHERE r.id>$1 AND r.status='running' AND r.trigger<>'diagnostic'
                AND d.enabled=true AND d.approval_status='approved' AND d.deleted_at IS NULL
                AND e.code='configuration_stored'
             GROUP BY r.id ORDER BY r.id LIMIT 100`,
                [after],
            )
        ).rows;
    }

    async context(id: string) {
        return (
            (
                await this.database.query<{
                    device_id: string;
                    uuid: string;
                    device_group_id: string | null;
                    name: string;
                    status: string;
                    enabled: boolean;
                    approval_status: string;
                    started_at: Date | null;
                }>(
                    "SELECT r.device_id,d.uuid,d.device_group_id,d.name,d.status,d.enabled,d.approval_status,r.started_at AT TIME ZONE 'UTC' AS started_at FROM collection_runs r JOIN devices d ON d.id=r.device_id WHERE r.id=$1 AND d.deleted_at IS NULL",
                    [id],
                )
            ).rows[0] ?? null
        );
    }

    async recorded(id: string): Promise<boolean> {
        return (
            await this.database.query<{ found: boolean }>(
                'SELECT EXISTS(SELECT 1 FROM backup_runs WHERE collection_run_id=$1 AND git_commit IS NOT NULL) AS found',
                [id],
            )
        ).rows[0]!.found;
    }

    async previous(
        deviceId: string,
        hash: string,
    ): Promise<{ any: boolean; same: boolean }> {
        return (
            await this.database.query<{ any: boolean; same: boolean }>(
                'SELECT EXISTS(SELECT 1 FROM backup_runs WHERE device_id=$1 AND git_commit IS NOT NULL) AS any,EXISTS(SELECT 1 FROM backup_runs WHERE device_id=$1 AND git_commit=$2) AS same',
                [deviceId, hash],
            )
        ).rows[0]!;
    }

    async record(
        id: string,
        deviceId: string,
        started: Date,
        ended: Date,
        version: GitVersion,
        changed: boolean,
        metadata: Record<string, unknown>,
    ): Promise<void> {
        await this.database.query(
            `INSERT INTO backup_runs (collection_run_id,device_id,status,started_at,finished_at,git_commit,changed,metadata,created_at,updated_at)
             VALUES ($1,$2,'completed',$3::timestamptz AT TIME ZONE 'UTC',$4::timestamptz AT TIME ZONE 'UTC',$5,$6,$7,clock_timestamp() AT TIME ZONE 'UTC',clock_timestamp() AT TIME ZONE 'UTC')
             ON CONFLICT (collection_run_id) DO UPDATE SET status='completed',started_at=EXCLUDED.started_at,finished_at=EXCLUDED.finished_at,git_commit=EXCLUDED.git_commit,changed=EXCLUDED.changed,metadata=EXCLUDED.metadata,error=NULL,updated_at=EXCLUDED.updated_at`,
            [
                id,
                deviceId,
                started.toISOString(),
                ended.toISOString(),
                version.hash,
                changed,
                JSON.stringify(metadata),
            ],
        );
        await this.database.query(
            "UPDATE devices SET last_backup_at=$2::timestamptz AT TIME ZONE 'UTC',last_success_at=$2::timestamptz AT TIME ZONE 'UTC',overdue_alerted_at=NULL,updated_at=clock_timestamp() AT TIME ZONE 'UTC' WHERE id=$1",
            [deviceId, ended.toISOString()],
        );
    }
}
