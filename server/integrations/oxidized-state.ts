export type OxidizedState = {
    uuid: string;
    status:
        | 'success'
        | 'done'
        | 'unchanged'
        | 'no_change'
        | 'error'
        | 'failed'
        | 'no_connection';
    ended: Date;
};

export function oxidizedStates(body: unknown): OxidizedState[] | null {
    if (!Array.isArray(body) || body.length > 50000) {
        return null;
    }

    const states = new Map<string, OxidizedState>();

    for (const node of body as unknown[]) {
        if (!node || typeof node !== 'object' || Array.isArray(node)) {
            continue;
        }

        const data = node as Record<string, unknown>;

        if (
            typeof data.name !== 'string' ||
            !/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/iu.test(
                data.name,
            )
        ) {
            continue;
        }

        const last =
            data.last &&
            typeof data.last === 'object' &&
            !Array.isArray(data.last)
                ? (data.last as Record<string, unknown>)
                : {};
        const status = last.status ?? data.status;

        if (
            typeof status !== 'string' ||
            ![
                'success',
                'done',
                'unchanged',
                'no_change',
                'error',
                'failed',
                'no_connection',
            ].includes(status.toLowerCase()) ||
            typeof last.end !== 'string' ||
            last.end.length > 64 ||
            !/^\d{4}-\d{2}-\d{2}[T ]/u.test(last.end) ||
            !/(?:Z|[+-]\d{2}:?\d{2}| UTC)$/iu.test(last.end) ||
            !Number.isFinite(Date.parse(last.end))
        ) {
            continue;
        }

        const uuid = data.name.toLowerCase();
        states.set(uuid, {
            uuid,
            status: status.toLowerCase() as OxidizedState['status'],
            ended: new Date(last.end),
        });
    }

    return [...states.values()];
}
