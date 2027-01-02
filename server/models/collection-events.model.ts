import type { SqlExecutor } from '../database/database.js';
import type { SafeContext } from '../collections/technical-sanitizer.js';

export type StoredCollectionEvent = {
    id: string;
    event_id: string;
    collection_run_id: string;
    occurred_at: Date;
    source: string;
    level: string;
    code: string;
    technical_message: string | null;
    context: SafeContext | null;
};

export class CollectionEventsModel {
    constructor(private readonly database: SqlExecutor) {}

    async find(eventId: string): Promise<StoredCollectionEvent | null> {
        return (
            (
                await this.database.query<StoredCollectionEvent>(
                    "SELECT id,event_id,collection_run_id,occurred_at AT TIME ZONE 'UTC' AS occurred_at,source,level,code,technical_message,context FROM collection_run_events WHERE event_id=$1::uuid",
                    [eventId],
                )
            ).rows[0] ?? null
        );
    }

    async insert(event: Omit<StoredCollectionEvent, 'id'>): Promise<void> {
        await this.database.query(
            "INSERT INTO collection_run_events (event_id,collection_run_id,occurred_at,source,level,code,technical_message,context,created_at,updated_at) VALUES ($1::uuid,$2,$3::timestamptz AT TIME ZONE 'UTC',$4,$5,$6,$7,$8,CURRENT_TIMESTAMP AT TIME ZONE 'UTC',CURRENT_TIMESTAMP AT TIME ZONE 'UTC') ON CONFLICT (event_id) DO NOTHING",
            [
                event.event_id,
                event.collection_run_id,
                event.occurred_at.toISOString(),
                event.source,
                event.level,
                event.code,
                event.technical_message,
                event.context === null ? null : JSON.stringify(event.context),
            ],
        );
    }
}
