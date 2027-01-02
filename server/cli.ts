import { EngineReconciliationService } from './backups/engine-reconciliation.service.js';
import { BackupReconciliationService } from './backups/backup-reconciliation.service.js';
import { CollectionRequestService } from './collections/collection-request.service.js';
import { CollectionFailureService } from './collections/collection-failure.service.js';
import { webConfiguration } from './auth/configuration.js';
import { CredentialSyncService } from './credentials/credential-sync.service.js';
import { databaseConfiguration } from './database/configuration.js';
import { Database } from './database/database.js';
import { Migrator } from './database/migrator.js';
import { CredentialCipher } from './security/credential-cipher.js';

const command = process.argv[2];
const profileId = process.argv[3];
const synchronize =
    command === 'credentials:sync' &&
    typeof profileId === 'string' &&
    /^[1-9]\d{0,18}$/u.test(profileId) &&
    BigInt(profileId) <= 9223372036854775807n;

const refreshHosts = command === 'devices:sync';
const reconcileBackups =
    command === 'backups:reconcile' || command === 'backups:poll';

if (
    command !== 'migrate' &&
    !synchronize &&
    !refreshHosts &&
    !reconcileBackups
) {
    process.stderr.write(
        'Usage: netkeep migrate | credentials:sync <profile-id> | devices:sync | backups:reconcile | backups:poll\n',
    );
    process.exitCode = 1;
} else {
    let database: Database | undefined;

    try {
        database = new Database(databaseConfiguration());

        if (reconcileBackups) {
            const configuration = webConfiguration();
            const cipher = new CredentialCipher(
                configuration.appKey,
                configuration.previousAppKeys,
            );
            const synchronization = new CredentialSyncService(database, cipher);
            const requests = new CollectionRequestService(
                database,
                cipher,
                synchronization,
            );
            const failures = new CollectionFailureService(
                database,
                requests,
                synchronization,
            );
            const backups = new BackupReconciliationService(
                database,
                failures,
                synchronization,
            );
            const result =
                command === 'backups:poll'
                    ? await new EngineReconciliationService(
                          database,
                          backups,
                          failures,
                          synchronization,
                      ).reconcile()
                    : await backups.reconcileStored();
            process.stdout.write(JSON.stringify(result) + '\n');
        } else if (synchronize || refreshHosts) {
            const configuration = webConfiguration();
            const service = new CredentialSyncService(
                database,
                new CredentialCipher(
                    configuration.appKey,
                    configuration.previousAppKeys,
                ),
            );
            const result = refreshHosts
                ? await service.refreshHosts()
                : await service.synchronize(profileId!);

            if (!result) {
                throw new Error('credential_sync_failed');
            }

            process.stdout.write('Collector synchronization completed.\n');
        } else {
            const executed = await new Migrator(database).run();
            process.stdout.write(`Applied ${executed.length} migrations.\n`);
        }
    } catch {
        process.stderr.write(
            reconcileBackups
                ? 'backup_reconciliation_failed\n'
                : synchronize || refreshHosts
                  ? 'credential_sync_failed\n'
                  : 'database_migration_failed\n',
        );
        process.exitCode = 1;
    } finally {
        await database?.close();
    }
}
