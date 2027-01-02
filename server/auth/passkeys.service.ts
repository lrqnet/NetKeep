import type { Database } from '../database/database.js';
import type { AuthUser } from '../models/users.model.js';
import { UsersModel } from '../models/users.model.js';
import { PasskeysModel } from '../models/passkeys.model.js';
import { AuditModel } from '../models/audit.model.js';
import type { AuditContext } from '../models/audit.model.js';
import { authenticationVersion } from './authentication.service.js';

export class PasskeysService {
    constructor(private readonly database: Database) {}

    async remove(
        user: AuthUser,
        id: string,
        context: AuditContext,
    ): Promise<'deleted' | 'missing' | 'forbidden' | 'stale'> {
        return this.database.transaction(async (client) => {
            const current = await new UsersModel(client).findById(
                user.id,
                true,
            );

            if (
                !current?.is_active ||
                authenticationVersion(current) !== authenticationVersion(user)
            ) {
                return 'stale';
            }

            const model = new PasskeysModel(client);
            const owner = await model.owner(id);

            if (!owner) {
                return 'missing';
            }

            if (owner !== user.id) {
                return 'forbidden';
            }

            await model.remove(id, user.id);
            await new AuditModel(client).passkeyDeleted(user.id, id, context);

            return 'deleted';
        });
    }
}
