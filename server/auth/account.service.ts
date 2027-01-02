import type { Database } from '../database/database.js';
import { UsersModel } from '../models/users.model.js';
import type { AuthUser } from '../models/users.model.js';
import { SessionsModel } from '../models/sessions.model.js';
import { AuditModel } from '../models/audit.model.js';
import type { AuditContext } from '../models/audit.model.js';
import { hashPassword, verifyPassword } from './passwords.js';
import { authenticationVersion } from './authentication.service.js';

export class AccountService {
    constructor(private readonly database: Database) {}

    async rename(userId: string, name: string): Promise<void> {
        await new UsersModel(this.database).updateName(userId, name);
    }

    async changePassword(
        user: AuthUser,
        currentPassword: string,
        password: string,
        sessionId: string,
        context: AuditContext,
    ): Promise<AuthUser | null> {
        if (!(await verifyPassword(currentPassword, user.password))) {
            return null;
        }

        const encoded = await hashPassword(password);

        return this.database.transaction(async (client) => {
            const users = new UsersModel(client);
            const locked = await users.findById(user.id, true);

            if (
                !locked?.is_active ||
                authenticationVersion(locked) !== authenticationVersion(user)
            ) {
                return null;
            }

            const updated = await users.updatePassword(user.id, encoded);
            await new SessionsModel(client).revokeOthers(user.id, sessionId);
            await new AuditModel(client).passwordChanged(user.id, context);

            return updated;
        });
    }
}
