import type { SqlExecutor } from '../database/database.js';

type Stats = {
    total: number;
    healthy: number;
    failing: number;
    overdue: number;
};

export class DashboardModel {
    constructor(private readonly database: SqlExecutor) {}

    async stats(): Promise<Stats> {
        return (
            await this.database.query<Stats>(
                "SELECT COUNT(*) FILTER (WHERE enabled)::integer AS total, COUNT(*) FILTER (WHERE status = 'healthy')::integer AS healthy, COUNT(*) FILTER (WHERE status = 'failing')::integer AS failing, COUNT(*) FILTER (WHERE enabled AND (last_backup_at IS NULL OR last_backup_at + backup_interval * INTERVAL '1 second' < CURRENT_TIMESTAMP AT TIME ZONE 'UTC'))::integer AS overdue FROM devices WHERE deleted_at IS NULL",
            )
        ).rows[0]!;
    }

    async recentDevices() {
        return (
            await this.database.query(
                "SELECT d.id, d.name, d.ip_address, d.status, d.last_backup_at AT TIME ZONE 'UTC' AS last_backup_at, d.device_group_id, d.site_id, CASE WHEN g.id IS NULL THEN NULL ELSE json_build_object('id', g.id, 'name', g.name) END AS \"group\", CASE WHEN s.id IS NULL THEN NULL ELSE json_build_object('id', s.id, 'name', s.name) END AS site FROM devices d LEFT JOIN device_groups g ON g.id = d.device_group_id LEFT JOIN sites s ON s.id = d.site_id WHERE d.deleted_at IS NULL ORDER BY d.updated_at DESC NULLS LAST, d.id DESC LIMIT 8",
            )
        ).rows;
    }

    async recentChanges() {
        return (
            await this.database.query(
                "SELECT b.id, b.finished_at AT TIME ZONE 'UTC' AS finished_at, json_build_object('id', d.id, 'name', d.name) AS device FROM backup_runs b JOIN devices d ON d.id = b.device_id AND d.deleted_at IS NULL WHERE b.changed = true ORDER BY b.finished_at DESC NULLS LAST, b.id DESC LIMIT 8",
            )
        ).rows;
    }
}
