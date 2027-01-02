import type { SqlExecutor } from '../database/database.js';

export class OrganizationsModel {
    constructor(private readonly database: SqlExecutor) {}

    async disableDangerousFeatures(): Promise<void> {
        await this.database.query(
            "UPDATE organizations SET settings = (COALESCE(settings::jsonb, '{}'::jsonb) || jsonb_build_object('dangerous_features', '[]'::jsonb))::json, updated_at = CURRENT_TIMESTAMP WHERE id = (SELECT id FROM organizations ORDER BY id LIMIT 1)",
        );
    }

    async setupComplete(): Promise<boolean> {
        return (
            (
                await this.database.query<{ complete: boolean }>(
                    'SELECT EXISTS(SELECT 1 FROM organizations WHERE setup_completed_at IS NOT NULL) AS complete',
                )
            ).rows[0]?.complete === true
        );
    }
}
