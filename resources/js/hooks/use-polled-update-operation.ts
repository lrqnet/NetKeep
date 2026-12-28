import { useEffect, useState } from 'react';
import { updateOperationActive } from '@/types/updates';
import type { UpdateOperation } from '@/types/updates';

/**
 * Polls an active update operation and reports when the server stops answering,
 * which is expected while the containers restart.
 */
export function usePolledUpdateOperation(
    initial: UpdateOperation | null,
    intervalMs: number,
    enabled = true,
): { operation: UpdateOperation | null; reconnecting: boolean } {
    const [polled, setPolled] = useState<UpdateOperation | null>(null);
    const [reconnectingUuid, setReconnectingUuid] = useState<string | null>(
        null,
    );
    const operation = polled?.uuid === initial?.uuid ? polled : initial;
    const uuid = operation?.uuid;
    const active = operation ? updateOperationActive(operation) : false;

    useEffect(() => {
        if (!enabled || !uuid || !active) {
            return;
        }

        let cancelled = false;
        const refresh = async () => {
            try {
                const response = await fetch(`/updates/operations/${uuid}`, {
                    credentials: 'same-origin',
                    headers: { Accept: 'application/json' },
                    cache: 'no-store',
                });

                if (!response.ok) {
                    throw new Error('update_operation_unavailable');
                }

                const next = (await response.json()) as UpdateOperation;

                if (!cancelled) {
                    setPolled(next);
                    setReconnectingUuid(null);
                }
            } catch {
                if (!cancelled) {
                    setReconnectingUuid(uuid);
                }
            }
        };
        const interval = window.setInterval(() => void refresh(), intervalMs);
        void refresh();

        return () => {
            cancelled = true;
            window.clearInterval(interval);
        };
    }, [active, enabled, intervalMs, uuid]);

    return {
        operation,
        reconnecting: uuid !== undefined && reconnectingUuid === uuid,
    };
}
