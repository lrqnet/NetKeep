import { randomUUID } from 'node:crypto';
import type { SqlExecutor } from '../database/database.js';
import { CollectionEventsModel } from '../models/collection-events.model.js';
import type { StoredCollectionEvent } from '../models/collection-events.model.js';
import { TechnicalSanitizer } from './technical-sanitizer.js';

export class CollectionEventsService {
    private readonly model: CollectionEventsModel;
    private readonly sanitizer = new TechnicalSanitizer();
    constructor(database: SqlExecutor) {
        this.model = new CollectionEventsModel(database);
    }

    async record(
        runId: string,
        code: string,
        options: {
            source?: string;
            level?: string;
            message?: string | null;
            context?: unknown;
            eventId?: string;
            occurredAt?: Date;
        } = {},
    ): Promise<StoredCollectionEvent> {
        const eventId = options.eventId ?? randomUUID();

        if (
            !/^[1-9]\d{0,18}$/u.test(runId) ||
            BigInt(runId) > 9223372036854775807n ||
            !/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/iu.test(
                eventId,
            )
        ) {
            throw new Error('collection_event_invalid');
        }

        const existing = await this.model.find(eventId);

        if (existing) {
            return this.sameRun(existing, runId);
        }

        const source = options.source ?? 'application';
        const level = options.level ?? 'info';
        const occurredAt = options.occurredAt ?? new Date();

        if (
            !/^[a-zA-Z0-9_.:-]{1,64}$/u.test(code) ||
            !/^[a-zA-Z0-9_.:-]{1,32}$/u.test(source) ||
            !/^[a-zA-Z0-9_.:-]{1,16}$/u.test(level) ||
            !Number.isFinite(occurredAt.getTime())
        ) {
            throw new Error('collection_event_invalid');
        }

        await this.model.insert({
            event_id: eventId,
            collection_run_id: runId,
            occurred_at: occurredAt,
            source,
            level,
            code,
            technical_message: this.sanitizer.message(options.message ?? null),
            context: this.sanitizer.context(options.context),
        });
        const stored = await this.model.find(eventId);

        if (!stored) {
            throw new Error('collection_event_unavailable');
        }

        return this.sameRun(stored, runId);
    }

    private sameRun(
        event: StoredCollectionEvent,
        runId: string,
    ): StoredCollectionEvent {
        if (event.collection_run_id !== runId) {
            throw new Error('event_id_replayed');
        }

        return event;
    }
}
