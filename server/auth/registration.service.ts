import type { Database } from '../database/database.js';
import { UsersModel } from '../models/users.model.js';
import type { AuthUser } from '../models/users.model.js';
import { InstallationClaimService } from './installation-claim.service.js';
import { hashPassword } from './passwords.js';

export type RegistrationInput = {
    name: string;
    email: string;
    password: string;
    token: string;
    locale: string;
};

export class RegistrationService {
    constructor(
        private readonly database: Database,
        private readonly claimPath?: string,
    ) {}

    async register(
        input: RegistrationInput,
    ): Promise<{ error: 'owner' | 'token' } | { user: AuthUser }> {
        const users = new UsersModel(this.database);
        const claim = new InstallationClaimService(users, this.claimPath);

        if (await users.installed()) {
            return { error: 'owner' } as const;
        }

        if (!(await claim.validate(input.token))) {
            return { error: 'token' } as const;
        }

        const password = await hashPassword(input.password);
        const result = await this.database.transaction(async (client) => {
            const model = new UsersModel(client);
            await model.lockRegistration();

            if (await model.installed()) {
                return { error: 'owner' } as const;
            }

            if (
                !(await new InstallationClaimService(
                    model,
                    this.claimPath,
                ).validate(input.token))
            ) {
                return { error: 'token' } as const;
            }

            const user = await model.createOwner({ ...input, password });

            return { user } as const;
        });

        if ('user' in result) {
            await claim.invalidate();
        }

        return result;
    }
}
