import type { PoolClient } from 'pg';
import type { Database } from '../database/database.js';
import type { CredentialSyncService } from '../credentials/credential-sync.service.js';
import { CollectionStateModel } from '../models/collection-state.model.js';
import type { CollectionRequestService } from './collection-request.service.js';
import { CollectionEventsService } from './collection-events.service.js';

type FailureOptions = {
    message?: string | null;
    recordEvent?: boolean;
    locale?: string;
};
const retryDelays = [60, 300, 900];
const messages = {
    en: 'The collection failed. Review the device status and protected logs.',
    pt_BR: 'A coleta falhou. Revise o estado do equipamento e os logs protegidos.',
    es: 'La recolección falló. Revisa el estado del equipo y los registros protegidos.',
};

export class CollectionFailureService {
    constructor(
        private readonly database: Database,
        private readonly requests: CollectionRequestService,
        private readonly synchronization: Pick<
            CredentialSyncService,
            'refreshHosts'
        >,
    ) {}

    async fail(
        id: string,
        errorCode: string,
        options: FailureOptions = {},
    ): Promise<boolean> {
        const result = await this.database.transaction((client) =>
            this.failInTransaction(client, id, errorCode, options),
        );

        if (result.invalidated) {
            await this.synchronization.refreshHosts();
        }

        return result.changed;
    }

    async failInTransaction(
        client: PoolClient,
        id: string,
        errorCode: string,
        options: FailureOptions = {},
    ): Promise<{ changed: boolean; invalidated: boolean }> {
        if (
            !/^[1-9]\d{0,18}$/u.test(id) ||
            BigInt(id) > 9223372036854775807n ||
            !/^[a-z0-9_]{1,64}$/u.test(errorCode)
        ) {
            throw new Error('collection_failure_invalid');
        }

        await client.query(
            "SELECT pg_advisory_xact_lock(hashtext('netkeep.credentials.sync'))",
        );
        const model = new CollectionStateModel(client);
        const run = await model.lock(id);

        if (!run || !['running', 'dispatched'].includes(run.status)) {
            return { changed: false, invalidated: false };
        }

        await model.finish(id, 'failed', errorCode);
        let invalidated = false;
        let retryError: string | undefined;

        if (run.trigger !== 'diagnostic') {
            const locale =
                options.locale === 'pt_BR' || options.locale === 'es'
                    ? options.locale
                    : 'en';
            const collectable = await model.markFailing(
                run.device_id,
                messages[locale],
            );
            const delay = retryDelays[run.attempt - 1];

            if (collectable && delay !== undefined) {
                const retry = await this.requests.requestInTransaction(
                    client,
                    run.device_id,
                    'retry',
                    {
                        parentId: run.id,
                        attempt: run.attempt + 1,
                        scheduledFor: await model.retryAt(delay),
                    },
                );

                if ('error' in retry) {
                    retryError = retry.error;
                    invalidated = retry.invalidated === true;
                }
            }
        }

        if (options.recordEvent !== false) {
            await new CollectionEventsService(client).record(id, 'failure', {
                level: 'error',
                message: options.message ?? null,
                context: {
                    error_code: errorCode,
                    ...(retryError ? { retry_error: retryError } : {}),
                },
            });
        }

        return { changed: true, invalidated };
    }
}
