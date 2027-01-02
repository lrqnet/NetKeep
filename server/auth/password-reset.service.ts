import { randomBytes } from 'node:crypto';
import type { Database } from '../database/database.js';
import { UsersModel } from '../models/users.model.js';
import { PasswordResetTokensModel } from '../models/password-reset-tokens.model.js';
import { SessionsModel } from '../models/sessions.model.js';
import { AuditModel } from '../models/audit.model.js';
import type { AuditContext } from '../models/audit.model.js';
import { hashPassword, verifyPassword } from './passwords.js';

export class PasswordResetService {
    constructor(private readonly database: Database) {}

    async issue(
        email: string,
    ): Promise<{ email: string; token: string; locale: string } | null> {
        const found = await new UsersModel(this.database).findByEmail(email);

        if (!found?.is_active) {
            return null;
        }

        return this.database.transaction(async (client) => {
            const user = await new UsersModel(client).findById(found.id, true);

            if (!user?.is_active || user.email !== found.email) {
                return null;
            }

            const tokens = new PasswordResetTokensModel(client);

            if ((await tokens.find(user.email))?.recent) {
                return null;
            }

            const token = randomBytes(32).toString('hex');
            await tokens.replace(user.email, await hashPassword(token));

            return { email: user.email, token, locale: user.locale };
        });
    }

    async reset(
        email: string,
        token: string,
        password: string,
        context: AuditContext,
    ): Promise<boolean> {
        if (!/^[a-f0-9]{64}$/.test(token)) {
            return false;
        }

        const found = await new UsersModel(this.database).findByEmail(email);

        if (!found?.is_active) {
            return false;
        }

        return this.database.transaction(async (client) => {
            const users = new UsersModel(client);
            const user = await users.findById(found.id, true);

            if (!user?.is_active || user.email !== found.email) {
                return false;
            }

            const tokens = new PasswordResetTokensModel(client);
            const stored = await tokens.find(user.email);

            if (
                !stored?.valid ||
                !(await verifyPassword(token, stored.token))
            ) {
                return false;
            }

            await users.updatePassword(user.id, await hashPassword(password));
            await new SessionsModel(client).revokeAll(user.id);
            await tokens.remove(user.email);
            await new AuditModel(client).passwordChanged(user.id, context);

            return true;
        });
    }
}
