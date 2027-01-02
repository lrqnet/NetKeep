export type OxidizedEventInput = {
    event_id: string;
    occurred_at: Date;
    event: 'node_success' | 'node_fail' | 'post_store';
    node_name: string;
    node_model?: string;
    node_group?: string;
    job_status?: string;
    job_time?: string;
    error_type?: string;
    error_reason?: string;
};

export function oxidizedEventInput(body: unknown): OxidizedEventInput | null {
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
        return null;
    }

    const data = body as Record<string, unknown>;
    const uuid =
        /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/iu;

    if (
        typeof data.event_id !== 'string' ||
        !uuid.test(data.event_id) ||
        typeof data.node_name !== 'string' ||
        !uuid.test(data.node_name) ||
        typeof data.event !== 'string' ||
        !['node_success', 'node_fail', 'post_store'].includes(
            String(data.event),
        ) ||
        typeof data.occurred_at !== 'string' ||
        !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?(?:Z|[+-]\d{2}:\d{2})$/u.test(
            data.occurred_at,
        ) ||
        !Number.isFinite(Date.parse(data.occurred_at))
    ) {
        return null;
    }

    const day = data.occurred_at.slice(0, 10);
    const calendar = new Date(`${day}T00:00:00Z`);

    if (
        !Number.isFinite(calendar.getTime()) ||
        calendar.toISOString().slice(0, 10) !== day ||
        Number(data.occurred_at.slice(11, 13)) > 23 ||
        Number(data.occurred_at.slice(14, 16)) > 59 ||
        Number(data.occurred_at.slice(17, 19)) > 59
    ) {
        return null;
    }

    const optional: Record<string, string> = {};

    for (const [key, max] of Object.entries({
        node_ip: 255,
        node_group: 255,
        node_model: 255,
        job_status: 64,
        job_time: 64,
        error_type: 512,
        error_reason: 4096,
    })) {
        const value = data[key];

        if (value === null || value === undefined) {
            continue;
        }

        if (typeof value !== 'string' || [...value].length > max) {
            return null;
        }

        if (key !== 'node_ip') {
            optional[key] = value;
        }
    }

    return {
        ...optional,
        event_id: data.event_id.toLowerCase(),
        node_name: data.node_name.toLowerCase(),
        occurred_at: new Date(data.occurred_at),
        event: data.event as OxidizedEventInput['event'],
    };
}
