import type { SqlExecutor } from '../database/database.js';
import type { UserRole } from '../security/authorization.js';

export type AuthUser = {
    id: string;
    name: string;
    email: string;
    password: string;
    role: UserRole;
    locale: string;
    is_active: boolean;
    two_factor_secret: string | null;
    two_factor_recovery_codes: string | null;
    two_factor_confirmed_at: Date | null;
    email_verified_at: Date | null;
    created_at: Date | null;
    updated_at: Date | null;
};

const columns = `id, name, email, password, role, locale, is_active,
    two_factor_secret, two_factor_recovery_codes,
    two_factor_confirmed_at AT TIME ZONE 'UTC' AS two_factor_confirmed_at,
    email_verified_at AT TIME ZONE 'UTC' AS email_verified_at,
    created_at AT TIME ZONE 'UTC' AS created_at, updated_at AT TIME ZONE 'UTC' AS updated_at`;

export class UsersModel {
    constructor(private readonly database: SqlExecutor) {}

    async updateAdministrative(
        id: string,
        input: {
            name: string;
            email: string;
            role: UserRole;
            locale: string;
            is_active: boolean;
        },
    ): Promise<void> {
        await this.database.query(
            'UPDATE users SET name=$2, email=$3, role=$4, locale=$5, is_active=$6, updated_at=CURRENT_TIMESTAMP WHERE id=$1',
            [
                id,
                input.name,
                input.email,
                input.role,
                input.locale,
                input.is_active,
            ],
        );
    }

    async changeRole(id: string, role: UserRole): Promise<void> {
        await this.database.query(
            'UPDATE users SET role = $2, updated_at = CURRENT_TIMESTAMP WHERE id = $1',
            [id, role],
        );
    }

    async createInvited(
        input: { name: string; email: string; role: string; locale: string },
        password: string,
    ): Promise<string | null> {
        return (
            (
                await this.database.query<{ id: string }>(
                    'INSERT INTO users (name,email,role,locale,password,is_active,email_verified_at,created_at,updated_at) VALUES ($1,$2,$3,$4,$5,true,CURRENT_TIMESTAMP,CURRENT_TIMESTAMP,CURRENT_TIMESTAMP) ON CONFLICT DO NOTHING RETURNING id',
                    [
                        input.name,
                        input.email,
                        input.role,
                        input.locale,
                        password,
                    ],
                )
            ).rows[0]?.id ?? null
        );
    }

    async listForAdministration() {
        return (
            await this.database.query(
                "SELECT id, name, email, role, locale, is_active, last_login_at AT TIME ZONE 'UTC' AS last_login_at, created_at AT TIME ZONE 'UTC' AS created_at FROM users ORDER BY name, id",
            )
        ).rows;
    }

    async installed(): Promise<boolean> {
        return (
            (
                await this.database.query<{ installed: boolean }>(
                    'SELECT EXISTS(SELECT 1 FROM users) AS installed',
                )
            ).rows[0]?.installed === true
        );
    }

    async lockRegistration(): Promise<void> {
        await this.database.query(
            'LOCK TABLE users IN SHARE ROW EXCLUSIVE MODE',
        );
    }

    async createOwner(input: {
        name: string;
        email: string;
        password: string;
        locale: string;
    }): Promise<AuthUser> {
        const result = await this.database.query<{ id: string }>(
            `INSERT INTO users (name, email, password, role, locale, is_active, email_verified_at, created_at, updated_at)
             VALUES ($1, $2, $3, 'owner', $4, true, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP) RETURNING id`,
            [
                input.name,
                input.email.toLowerCase(),
                input.password,
                input.locale,
            ],
        );
        const user = await this.findById(result.rows[0]!.id);

        if (!user) {
            throw new Error('owner_creation_failed');
        }

        return user;
    }

    async findByEmail(email: string): Promise<AuthUser | null> {
        return (
            (
                await this.database.query<AuthUser>(
                    `SELECT ${columns} FROM users WHERE lower(email) = $1 LIMIT 1`,
                    [email.toLowerCase()],
                )
            ).rows[0] ?? null
        );
    }

    async findById(id: string, lock = false): Promise<AuthUser | null> {
        return (
            (
                await this.database.query<AuthUser>(
                    `SELECT ${columns} FROM users WHERE id = $1${lock ? ' FOR UPDATE' : ''}`,
                    [id],
                )
            ).rows[0] ?? null
        );
    }

    publicUser(user: AuthUser): Record<string, unknown> {
        return {
            id: Number(user.id),
            name: user.name,
            email: user.email,
            role: user.role,
            locale: user.locale,
            is_active: user.is_active,
            email_verified_at: user.email_verified_at?.toISOString() ?? null,
            two_factor_enabled: user.two_factor_confirmed_at !== null,
            created_at: user.created_at?.toISOString() ?? null,
            updated_at: user.updated_at?.toISOString() ?? null,
        };
    }

    async updateLocale(id: string, locale: string): Promise<void> {
        await this.database.query(
            'UPDATE users SET locale = $2, updated_at = CURRENT_TIMESTAMP WHERE id = $1',
            [id, locale],
        );
    }

    async updateName(id: string, name: string): Promise<void> {
        await this.database.query(
            'UPDATE users SET name = $2, updated_at = CURRENT_TIMESTAMP WHERE id = $1',
            [id, name],
        );
    }

    async updatePassword(
        id: string,
        password: string,
    ): Promise<AuthUser | null> {
        await this.database.query(
            'UPDATE users SET password = $2, remember_token = NULL, updated_at = CURRENT_TIMESTAMP WHERE id = $1',
            [id, password],
        );

        return this.findById(id);
    }
}
