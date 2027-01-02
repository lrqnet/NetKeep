import type { Database } from '../database/database.js';
import type { CredentialSyncService } from '../credentials/credential-sync.service.js';
import { OxidizedEventsModel } from '../models/oxidized-events.model.js';
import { CollectionEventsService } from '../collections/collection-events.service.js';
import type { CollectionFailureService } from '../collections/collection-failure.service.js';
import { classifyCollectionError } from '../collections/error-classifier.js';
import type { OxidizedEventInput } from './oxidized-event-input.js';

type EventResult =
    | { status: 202; accepted: boolean; invalidated?: boolean }
    | { status: 404 | 409 | 422 };

export class OxidizedEventsService {
    constructor(
        private readonly database: Database,
        private readonly failures: CollectionFailureService,
        private readonly synchronization: Pick<
            CredentialSyncService,
            'refreshHosts'
        >,
    ) {}

    async receive(input: OxidizedEventInput): Promise<EventResult> {
        const result = await this.database.transaction<EventResult>(
            async (client) => {
                await client.query(
                    "SELECT pg_advisory_xact_lock(hashtext('netkeep.credentials.sync'))",
                );
                const model = new OxidizedEventsModel(client);
                const existing = await model.existingNode(input.event_id);

                if (existing) {
                    return existing === input.node_name
                        ? { status: 202, accepted: true }
                        : { status: 409 };
                }

                if (!(await model.timely(input.occurred_at))) {
                    return { status: 422 };
                }

                const deviceId = await model.device(input.node_name);

                if (!deviceId) {
                    return { status: 404 };
                }

                const failed = input.event === 'node_fail';
                const run = await model.run(deviceId, failed);

                if (!run) {
                    return { status: 202, accepted: false };
                }

                const errorCode = failed
                    ? classifyCollectionError(
                          input.error_type ?? null,
                          input.error_reason ?? null,
                      )
                    : null;
                const context = Object.fromEntries(
                    Object.entries({
                        job_status: input.job_status,
                        job_time: input.job_time,
                        model: input.node_model,
                        group: input.node_group,
                        error_code: errorCode,
                    }).filter(
                        ([, value]) =>
                            value !== undefined &&
                            value !== null &&
                            value !== '',
                    ),
                );
                await new CollectionEventsService(client).record(
                    run.id,
                    failed
                        ? 'failure'
                        : input.event === 'post_store'
                          ? 'configuration_stored'
                          : 'engine_succeeded',
                    {
                        source:
                            run.trigger === 'diagnostic'
                                ? 'sandbox'
                                : 'oxidized',
                        level: failed ? 'error' : 'info',
                        message: failed
                            ? `${input.error_type ?? ''} ${input.error_reason ?? ''}`.trim()
                            : null,
                        context,
                        eventId: input.event_id,
                        occurredAt: input.occurred_at,
                    },
                );
                const failure = errorCode
                    ? await this.failures.failInTransaction(
                          client,
                          run.id,
                          errorCode,
                          { recordEvent: false },
                      )
                    : null;

                return {
                    status: 202,
                    accepted: true,
                    invalidated: failure?.invalidated ?? false,
                };
            },
        );

        if (result.status === 202 && result.invalidated) {
            await this.synchronization.refreshHosts();
        }

        return result;
    }
}
