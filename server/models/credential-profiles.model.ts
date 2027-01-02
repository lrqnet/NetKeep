import type { CredentialInput } from '../credentials/credential-input.js';
import type { SqlExecutor } from '../database/database.js';

export type CredentialProfileRow = {
    id: string;
    name: string;
    username: string | null;
    notes: string | null;
    devices_count: number;
    password: string | null;
    enable_secret: string | null;
    private_key: string | null;
    updated_at: Date | null;
};

export class CredentialProfilesModel {
    constructor(private readonly database: SqlExecutor) {}

    async inUse(id: string): Promise<boolean> {
        return Boolean(
            (
                await this.database.query(
                    'SELECT id FROM devices WHERE credential_profile_id=$1 AND deleted_at IS NULL LIMIT 1',
                    [id],
                )
            ).rowCount,
        );
    }

    async remove(id: string): Promise<void> {
        await this.database.query(
            'DELETE FROM credential_profiles WHERE id=$1',
            [id],
        );
    }

    async findForUpdate(id: string): Promise<CredentialInput | null> {
        return (
            (
                await this.database.query<CredentialInput>(
                    'SELECT name,username,password,enable_secret,private_key,private_key_passphrase,notes FROM credential_profiles WHERE id=$1 FOR UPDATE',
                    [id],
                )
            ).rows[0] ?? null
        );
    }

    async update(id: string, input: CredentialInput): Promise<void> {
        const fields = [
            'name',
            'username',
            'password',
            'enable_secret',
            'private_key',
            'private_key_passphrase',
            'notes',
        ].filter((field) => Object.hasOwn(input, field));
        await this.database.query(
            `UPDATE credential_profiles SET ${fields.map((field, index) => field + '=$' + (index + 2)).join(', ')}, updated_at=CURRENT_TIMESTAMP WHERE id=$1`,
            [
                id,
                ...fields.map((field) => input[field as keyof CredentialInput]),
            ],
        );
    }

    async create(
        input: CredentialInput,
        actorId: string,
    ): Promise<string | null> {
        return (
            (
                await this.database.query<{ id: string }>(
                    'INSERT INTO credential_profiles (name, username, password, enable_secret, private_key, private_key_passphrase, notes, created_by, created_at, updated_at) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,CURRENT_TIMESTAMP,CURRENT_TIMESTAMP) ON CONFLICT (name) DO NOTHING RETURNING id',
                    [
                        input.name,
                        input.username ?? null,
                        input.password ?? null,
                        input.enable_secret ?? null,
                        input.private_key ?? null,
                        input.private_key_passphrase ?? null,
                        input.notes ?? null,
                        actorId,
                    ],
                )
            ).rows[0]?.id ?? null
        );
    }

    async list(): Promise<CredentialProfileRow[]> {
        return (
            await this.database.query<CredentialProfileRow>(
                "SELECT p.id, p.name, p.username, p.notes, p.password, p.enable_secret, p.private_key, p.updated_at AT TIME ZONE 'UTC' AS updated_at, (SELECT COUNT(*)::integer FROM devices d WHERE d.credential_profile_id=p.id AND d.deleted_at IS NULL) AS devices_count FROM credential_profiles p ORDER BY p.name,p.id",
            )
        ).rows;
    }
}
