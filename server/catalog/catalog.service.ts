import type { CatalogKind } from '../models/catalog.model.js';
import type { AuthUser } from '../models/users.model.js';
import { UsersModel } from '../models/users.model.js';
import { AuditModel } from '../models/audit.model.js';
import type { AuditContext } from '../models/audit.model.js';
import { isAuthorized } from '../security/authorization.js';
import { authenticationVersion } from '../auth/authentication.service.js';
import type { Database } from '../database/database.js';
import { CatalogModel } from '../models/catalog.model.js';
import type { CatalogInput } from './catalog-input.js';

export class CatalogService {
    private readonly model: CatalogModel;
    constructor(private readonly database: Database) {
        this.model = new CatalogModel(database);
    }

    async create(
        user: AuthUser,
        kind: CatalogKind,
        input: CatalogInput,
        context: AuditContext,
    ): Promise<'created' | 'duplicate' | 'manufacturer' | 'forbidden'> {
        return this.database.transaction(async (client) => {
            const current = await new UsersModel(client).findById(
                user.id,
                true,
            );

            if (
                !current ||
                !isAuthorized(current, 'system') ||
                authenticationVersion(current) !== authenticationVersion(user)
            ) {
                return 'forbidden';
            }

            const model = new CatalogModel(client);

            if (
                kind === 'hardware_model' &&
                input.manufacturer_id &&
                !(await model.manufacturerExists(String(input.manufacturer_id)))
            ) {
                return 'manufacturer';
            }

            const created = await model.create(kind, input);

            if (!created) {
                return 'duplicate';
            }

            await new AuditModel(client).catalogCreated(
                user.id,
                kind,
                created.id,
                created.name,
                context,
            );

            return 'created';
        });
    }

    async remove(
        user: AuthUser,
        kind: CatalogKind,
        id: string,
        context: AuditContext,
    ): Promise<'deleted' | 'missing' | 'forbidden'> {
        return this.database.transaction(async (client) => {
            const current = await new UsersModel(client).findById(
                user.id,
                true,
            );

            if (
                !current ||
                !isAuthorized(current, 'system') ||
                authenticationVersion(current) !== authenticationVersion(user)
            ) {
                return 'forbidden';
            }

            const removed = await new CatalogModel(client).remove(kind, id);

            if (!removed) {
                return 'missing';
            }

            await new AuditModel(client).catalogDeleted(
                user.id,
                kind,
                removed.name,
                context,
            );

            return 'deleted';
        });
    }

    async data() {
        const [sites, groups, tags, manufacturers, hardwareModels] =
            await Promise.all([
                this.model.sites(),
                this.model.groups(),
                this.model.tags(),
                this.model.manufacturers(),
                this.model.hardwareModels(),
            ]);

        return { sites, groups, tags, manufacturers, hardwareModels };
    }
}
