import type { SqlExecutor } from '../database/database.js';

export type AuditContext = { ip: string | null; userAgent: string };

export class AuditModel {
    constructor(private readonly database: SqlExecutor) {}

    async devicesImported(
        actorId: string,
        count: number,
        imported: number,
        invalidRows: number,
        context: AuditContext,
    ): Promise<void> {
        await this.database.query(
            "INSERT INTO audit_events (user_id,action,ip_address,user_agent,metadata) VALUES ($1,'devices.imported',$2,$3,$4)",
            [
                actorId,
                context.ip,
                context.userAgent.slice(0, 1000),
                JSON.stringify({
                    format: 'csv',
                    count,
                    imported,
                    invalid_rows: invalidRows,
                    enabled: false,
                }),
            ],
        );
    }

    async devicesExported(
        actorId: string,
        context: AuditContext,
    ): Promise<void> {
        await this.database.query(
            "INSERT INTO audit_events (user_id,action,ip_address,user_agent,metadata) VALUES ($1,'devices.exported',$2,$3,$4)",
            [
                actorId,
                context.ip,
                context.userAgent.slice(0, 1000),
                JSON.stringify({ format: 'csv' }),
            ],
        );
    }

    async deviceSafetyInvalidated(
        actorId: string | null,
        deviceId: string,
        reason:
            | 'device_safety_changed'
            | 'target_validation_failed'
            | 'ssh_host_key_changed',
        context: AuditContext,
    ): Promise<void> {
        await this.database.query(
            "INSERT INTO audit_events (user_id,action,subject_type,subject_id,ip_address,user_agent,metadata) VALUES ($1,'device.approval_invalidated',$2,$3,$4,$5,$6)",
            [
                actorId,
                'App\\Models\\Device',
                deviceId,
                context.ip,
                context.userAgent.slice(0, 1000),
                JSON.stringify({ reason }),
            ],
        );
    }

    async deviceApprovalResult(
        actorId: string,
        deviceId: string,
        action: 'device.approved' | 'device.approval_failed',
        metadata: {
            transport: string;
            port: number;
            driver?: string;
            ssh_fingerprint?: string | null;
            reason?:
                | 'ssh_host_key_unavailable'
                | 'target_blocked'
                | 'approval_engine_failed';
        },
        context: AuditContext,
    ): Promise<void> {
        await this.database.query(
            'INSERT INTO audit_events (user_id,action,subject_type,subject_id,ip_address,user_agent,metadata) VALUES ($1,$2,$3,$4,$5,$6,$7)',
            [
                actorId,
                action,
                'App\\Models\\Device',
                deviceId,
                context.ip,
                context.userAgent.slice(0, 1000),
                JSON.stringify(metadata),
            ],
        );
    }

    async deviceApprovalRevoked(
        actorId: string,
        deviceId: string,
        context: AuditContext,
    ): Promise<void> {
        await this.database.query(
            "INSERT INTO audit_events (user_id,action,subject_type,subject_id,ip_address,user_agent,metadata) VALUES ($1,'device.approval_revoked',$2,$3,$4,$5,$6)",
            [
                actorId,
                'App\\Models\\Device',
                deviceId,
                context.ip,
                context.userAgent.slice(0, 1000),
                '{}',
            ],
        );
    }

    async deviceDeleted(
        actorId: string,
        deviceId: string,
        context: AuditContext,
    ): Promise<void> {
        await this.database.query(
            "INSERT INTO audit_events (user_id,action,subject_type,subject_id,ip_address,user_agent,metadata) VALUES ($1,'device.deleted',$2,$3,$4,$5,$6)",
            [
                actorId,
                'App\\Models\\Device',
                deviceId,
                context.ip,
                context.userAgent.slice(0, 1000),
                JSON.stringify({ history_preserved: true }),
            ],
        );
    }

    async deviceUpdated(
        actorId: string,
        deviceId: string,
        fields: string[],
        invalidated: boolean,
        context: AuditContext,
    ): Promise<void> {
        await this.database.query(
            "INSERT INTO audit_events (user_id,action,subject_type,subject_id,ip_address,user_agent,metadata) VALUES ($1,'device.updated',$2,$3,$4,$5,$6)",
            [
                actorId,
                'App\\Models\\Device',
                deviceId,
                context.ip,
                context.userAgent.slice(0, 1000),
                JSON.stringify({ fields }),
            ],
        );

        if (invalidated) {
            await this.database.query(
                "INSERT INTO audit_events (user_id,action,subject_type,subject_id,ip_address,user_agent,metadata) VALUES ($1,'device.approval_invalidated',$2,$3,$4,$5,$6)",
                [
                    actorId,
                    'App\\Models\\Device',
                    deviceId,
                    context.ip,
                    context.userAgent.slice(0, 1000),
                    JSON.stringify({ reason: 'sensitive_fields_changed' }),
                ],
            );
        }
    }

    async deviceCreated(
        actorId: string,
        deviceId: string,
        name: string,
        address: string,
        context: AuditContext,
    ): Promise<void> {
        await this.database.query(
            "INSERT INTO audit_events (user_id,action,subject_type,subject_id,ip_address,user_agent,metadata) VALUES ($1,'device.created',$2,$3,$4,$5,$6)",
            [
                actorId,
                'App\\Models\\Device',
                deviceId,
                context.ip,
                context.userAgent.slice(0, 1000),
                JSON.stringify({ name, ip_address: address }),
            ],
        );
    }

    async credentialDeleted(
        actorId: string,
        profileId: string,
        name: string,
        context: AuditContext,
    ): Promise<void> {
        await this.database.query(
            "INSERT INTO audit_events (user_id,action,subject_type,subject_id,ip_address,user_agent,metadata) VALUES ($1,'credential.deleted',$2,$3,$4,$5,$6)",
            [
                actorId,
                'App\\Models\\CredentialProfile',
                profileId,
                context.ip,
                context.userAgent.slice(0, 1000),
                JSON.stringify({ name }),
            ],
        );
    }

    async credentialUpdated(
        actorId: string,
        profileId: string,
        fields: string[],
        invalidated: number,
        context: AuditContext,
    ): Promise<void> {
        await this.database.query(
            "INSERT INTO audit_events (user_id,action,subject_type,subject_id,ip_address,user_agent,metadata) VALUES ($1,'credential.updated',$2,$3,$4,$5,$6)",
            [
                actorId,
                'App\\Models\\CredentialProfile',
                profileId,
                context.ip,
                context.userAgent.slice(0, 1000),
                JSON.stringify({ fields, invalidated_devices: invalidated }),
            ],
        );
    }

    async credentialCreated(
        actorId: string,
        profileId: string,
        fields: string[],
        context: AuditContext,
    ): Promise<void> {
        await this.database.query(
            "INSERT INTO audit_events (user_id,action,subject_type,subject_id,ip_address,user_agent,metadata) VALUES ($1,'credential.created',$2,$3,$4,$5,$6)",
            [
                actorId,
                'App\\Models\\CredentialProfile',
                profileId,
                context.ip,
                context.userAgent.slice(0, 1000),
                JSON.stringify({ fields }),
            ],
        );
    }

    async userUpdated(
        actorId: string,
        userId: string,
        role: string,
        active: boolean,
        emailChanged: boolean,
        context: AuditContext,
    ): Promise<void> {
        await this.database.query(
            "INSERT INTO audit_events (user_id,action,subject_type,subject_id,ip_address,user_agent,metadata) VALUES ($1,'user.updated',$2,$3,$4,$5,$6)",
            [
                actorId,
                'App\\Models\\User',
                userId,
                context.ip,
                context.userAgent.slice(0, 1000),
                JSON.stringify({
                    role,
                    is_active: active,
                    email_changed: emailChanged,
                }),
            ],
        );
    }

    async ownershipTransferred(
        actorId: string,
        userId: string,
        context: AuditContext,
    ): Promise<void> {
        await this.database.query(
            "INSERT INTO audit_events (user_id,action,subject_type,subject_id,ip_address,user_agent,metadata) VALUES ($1,'ownership.transferred',$2,$3,$4,$5,$6)",
            [
                actorId,
                'App\\Models\\User',
                userId,
                context.ip,
                context.userAgent.slice(0, 1000),
                JSON.stringify({ previous_owner_id: actorId }),
            ],
        );
    }

    async userInvited(
        actorId: string,
        userId: string,
        role: string,
        context: AuditContext,
    ): Promise<void> {
        await this.database.query(
            "INSERT INTO audit_events (user_id,action,subject_type,subject_id,ip_address,user_agent,metadata) VALUES ($1,'user.invited',$2,$3,$4,$5,$6)",
            [
                actorId,
                'App\\Models\\User',
                userId,
                context.ip,
                context.userAgent.slice(0, 1000),
                JSON.stringify({ role, mail_status: 'pending' }),
            ],
        );
    }

    async invitationDelivery(userId: string, sent: boolean): Promise<void> {
        await this.database.query(
            "UPDATE audit_events SET metadata = (metadata::jsonb || jsonb_build_object('mail_status', $2::text))::json WHERE action = 'user.invited' AND subject_id = $1",
            [userId, sent ? 'passwords.sent' : 'delivery_failed'],
        );
    }

    async count(action: string): Promise<number> {
        return (
            await this.database.query<{ count: number }>(
                "SELECT COUNT(*)::integer AS count FROM audit_events WHERE ($1 = '' OR action LIKE $1 || '%')",
                [action],
            )
        ).rows[0]!.count;
    }

    async page(action: string, offset: number) {
        return (
            await this.database.query(
                "SELECT a.id, a.action, a.subject_type, a.subject_id, a.ip_address, a.metadata, a.created_at AT TIME ZONE 'UTC' AS created_at, CASE WHEN u.id IS NULL THEN NULL ELSE json_build_object('id', u.id, 'name', u.name, 'email', u.email) END AS \"user\" FROM audit_events a LEFT JOIN users u ON u.id = a.user_id WHERE ($1 = '' OR a.action LIKE $1 || '%') ORDER BY a.created_at DESC, a.id DESC LIMIT 50 OFFSET $2",
                [action, offset],
            )
        ).rows;
    }

    async catalogCreated(
        userId: string,
        kind: string,
        id: string,
        name: string,
        context: AuditContext,
    ): Promise<void> {
        const types: Record<string, string> = {
            site: 'Site',
            group: 'DeviceGroup',
            tag: 'Tag',
            manufacturer: 'Manufacturer',
            hardware_model: 'HardwareModel',
        };
        await this.database.query(
            "INSERT INTO audit_events (user_id, action, subject_type, subject_id, ip_address, user_agent, metadata) VALUES ($1, 'catalog.created', $2, $3, $4, $5, $6)",
            [
                userId,
                'App\\Models\\' + types[kind],
                id,
                context.ip,
                context.userAgent.slice(0, 1000),
                JSON.stringify({ kind, name }),
            ],
        );
    }

    async catalogDeleted(
        userId: string,
        kind: string,
        name: string,
        context: AuditContext,
    ): Promise<void> {
        await this.database.query(
            "INSERT INTO audit_events (user_id, action, ip_address, user_agent, metadata) VALUES ($1, 'catalog.deleted', $2, $3, $4)",
            [
                userId,
                context.ip,
                context.userAgent.slice(0, 1000),
                JSON.stringify({ kind, name }),
            ],
        );
    }

    async passkeyVerified(
        userId: string,
        passkeyId: string,
        purpose: 'login' | 'confirmation',
        context: AuditContext,
    ): Promise<void> {
        await this.database.query(
            "INSERT INTO audit_events (user_id, action, subject_type, subject_id, ip_address, user_agent, metadata) VALUES ($1, 'auth.passkey_verified', $2, $3, $4, $5, $6)",
            [
                userId,
                'Laravel\\Passkeys\\Passkey',
                passkeyId,
                context.ip,
                context.userAgent.slice(0, 1000),
                JSON.stringify({ purpose }),
            ],
        );
    }

    async passkeyRegistered(
        userId: string,
        passkeyId: string,
        context: AuditContext,
    ): Promise<void> {
        await this.database.query(
            "INSERT INTO audit_events (user_id, action, subject_type, subject_id, ip_address, user_agent, metadata) VALUES ($1, 'auth.passkey_registered', $2, $3, $4, $5, '{}')",
            [
                userId,
                'Laravel\\Passkeys\\Passkey',
                passkeyId,
                context.ip,
                context.userAgent.slice(0, 1000),
            ],
        );
    }

    async passkeyDeleted(
        userId: string,
        passkeyId: string,
        context: AuditContext,
    ): Promise<void> {
        await this.database.query(
            "INSERT INTO audit_events (user_id, action, subject_type, subject_id, ip_address, user_agent, metadata) VALUES ($1, 'auth.passkey_deleted', $2, $3, $4, $5, '{}')",
            [
                userId,
                'Laravel\\Passkeys\\Passkey',
                passkeyId,
                context.ip,
                context.userAgent.slice(0, 1000),
            ],
        );
    }

    async twoFactorChanged(
        userId: string,
        action: 'enable' | 'disable' | 'recovery' | 'confirm',
        context: AuditContext,
    ): Promise<void> {
        await this.database.query(
            "INSERT INTO audit_events (user_id, action, subject_type, subject_id, ip_address, user_agent, metadata) VALUES ($1, $2, $3, $1, $4, $5, '{}')",
            [
                userId,
                `auth.two_factor_${action}`,
                'App\\Models\\User',
                context.ip,
                context.userAgent.slice(0, 1000),
            ],
        );
    }

    async passwordChanged(
        userId: string,
        context: AuditContext,
    ): Promise<void> {
        await this.database.query(
            "INSERT INTO audit_events (user_id, action, subject_type, subject_id, ip_address, user_agent, metadata) VALUES ($1, 'auth.password_updated', $2, $1, $3, $4, '{}')",
            [
                userId,
                'App\\Models\\User',
                context.ip,
                context.userAgent.slice(0, 1000),
            ],
        );
    }
}
