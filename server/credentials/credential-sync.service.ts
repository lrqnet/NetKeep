import { join } from 'node:path';
import type { Database } from '../database/database.js';
import { CredentialProfilesModel } from '../models/credential-profiles.model.js';
import { SshHostsModel } from '../models/ssh-hosts.model.js';
import type { CredentialCipher } from '../security/credential-cipher.js';
import { CredentialMaterializer } from '../integrations/credential-materializer.js';
import { KnownHostsWriter } from '../integrations/known-hosts-writer.js';
import { OxidizedClient } from '../integrations/oxidized-client.js';

export class CredentialSyncService {
    constructor(
        private readonly database: Database,
        private readonly cipher: CredentialCipher,
        private readonly configPath = process.env.OXIDIZED_CONFIG_PATH ||
            join(process.cwd(), 'storage/app/oxidized'),
        private readonly materializer: Pick<
            CredentialMaterializer,
            'sync' | 'remove'
        > = new CredentialMaterializer(configPath),
        private readonly collector: Pick<
            OxidizedClient,
            'reload'
        > = new OxidizedClient(),
    ) {}

    async synchronize(id: string): Promise<boolean> {
        return this.synchronizeState(id);
    }

    async refreshHosts(): Promise<boolean> {
        return this.synchronizeState();
    }

    private async synchronizeState(id?: string): Promise<boolean> {
        try {
            return await this.database.transaction(async (client) => {
                await client.query(
                    "SELECT pg_advisory_xact_lock(hashtext('netkeep.credentials.sync'))",
                );

                if (id !== undefined) {
                    const profile = await new CredentialProfilesModel(
                        client,
                    ).findForUpdate(id);

                    if (profile) {
                        await this.materializer.sync(
                            id,
                            profile.private_key
                                ? this.cipher.decrypt(profile.private_key)
                                : null,
                            profile.private_key_passphrase
                                ? this.cipher.decrypt(
                                      profile.private_key_passphrase,
                                  )
                                : null,
                        );
                    } else {
                        await this.materializer.remove(id);
                    }
                }

                await new KnownHostsWriter(
                    new SshHostsModel(client),
                    this.configPath,
                ).write();

                return this.collector.reload();
            });
        } catch {
            return false;
        }
    }
}
