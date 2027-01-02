import { randomUUID } from 'node:crypto';
import type { ApprovalIdentity } from '../devices/approval-fingerprint.js';
import type { CustomDriver } from '../security/device-safety-policy.js';
import type { SqlExecutor } from '../database/database.js';

export class DeviceApprovalsModel {
    constructor(private readonly database: SqlExecutor) {}

    async lock(deviceId: string) {
        return (
            (
                await this.database.query<
                    ApprovalIdentity & {
                        backup_interval: number;
                        uuid: string;
                        ssh_host_key_fingerprint: string | null;
                        enabled: boolean;
                        approval_status: string;
                        approval_fingerprint: string | null;
                        approved_resolved_addresses: string[] | null;
                    }
                >(
                    'SELECT uuid,ssh_host_key_fingerprint,hostname,ip_address,port,transport,credential_profile_id,username_override,password_override,enable_secret_override,oxidized_model,custom_model_id,backup_interval,enabled,approval_status,approval_fingerprint,approved_resolved_addresses FROM devices WHERE id=$1 AND deleted_at IS NULL FOR UPDATE',
                    [deviceId],
                )
            ).rows[0] ?? null
        );
    }

    async policy(driver: string) {
        const organization = await this.database.query<{ settings: unknown }>(
            'SELECT settings FROM organizations ORDER BY id LIMIT 1 FOR SHARE',
        );
        const custom = await this.database.query<CustomDriver & { id: string }>(
            'SELECT id,status,source FROM custom_models WHERE slug=$1 FOR SHARE',
            [driver],
        );

        return {
            settings: organization.rows[0]?.settings,
            custom: custom.rows[0] ?? null,
        };
    }

    async approve(
        id: string,
        actorId: string,
        fingerprint: string,
        customModel: string | null,
        addresses: string[],
        keys: string | null,
        sshFingerprint: string | null,
        delay: number,
    ): Promise<string> {
        const version = randomUUID();
        const result = await this.database.query<{ version: string }>(
            "UPDATE devices SET enabled=true,status='pending',approval_status='approved',approval_fingerprint=$3,approved_by=$2,approved_at=CURRENT_TIMESTAMP,approved_resolved_addresses=$4,ssh_host_key=$5,ssh_host_key_fingerprint=$6,next_collection_at=CURRENT_TIMESTAMP + ($7 * interval '1 second'),consecutive_failures=0,custom_model_id=$8,approval_attempt=$9,updated_at=CURRENT_TIMESTAMP WHERE id=$1 AND deleted_at IS NULL RETURNING approval_attempt::text AS version",
            [
                id,
                actorId,
                fingerprint,
                JSON.stringify(addresses),
                keys,
                sshFingerprint,
                delay,
                customModel,
                version,
            ],
        );

        return result.rows[0]!.version;
    }

    async revokeVersion(deviceId: string, version: string): Promise<boolean> {
        const result = await this.database.query(
            "UPDATE devices SET enabled=false,status='pending',approval_status='revoked',approval_fingerprint=NULL,approved_by=NULL,approved_at=NULL,approved_resolved_addresses=NULL,next_collection_at=NULL,updated_at=CURRENT_TIMESTAMP WHERE id=$1 AND approval_attempt=$2::uuid AND approval_status='approved' AND enabled=true AND deleted_at IS NULL",
            [deviceId, version],
        );

        return result.rowCount === 1;
    }

    async invalidate(
        deviceId: string,
        status: 'pending' | 'host_key_changed' = 'pending',
    ): Promise<void> {
        await this.database.query(
            "UPDATE devices SET enabled=false,status='pending',approval_status=$2,approval_fingerprint=NULL,approved_by=NULL,approved_at=NULL,approved_resolved_addresses=NULL,next_collection_at=NULL,updated_at=CURRENT_TIMESTAMP WHERE id=$1 AND deleted_at IS NULL",
            [deviceId, status],
        );
    }

    async revoke(deviceId: string): Promise<void> {
        await this.database.query(
            "UPDATE devices SET enabled=false, status='pending', approval_status='revoked', approval_fingerprint=NULL, approved_by=NULL, approved_at=NULL, approved_resolved_addresses=NULL, next_collection_at=NULL, updated_at=CURRENT_TIMESTAMP WHERE id=$1 AND deleted_at IS NULL",
            [deviceId],
        );
    }

    async invalidateProfile(profileId: string): Promise<number> {
        const result = await this.database.query(
            "UPDATE devices SET enabled=false, status='pending', approval_status='pending', approval_fingerprint=NULL, approved_by=NULL, approved_at=NULL, approved_resolved_addresses=NULL, next_collection_at=NULL, updated_at=CURRENT_TIMESTAMP WHERE credential_profile_id=$1 AND deleted_at IS NULL",
            [profileId],
        );

        return result.rowCount ?? 0;
    }
}
