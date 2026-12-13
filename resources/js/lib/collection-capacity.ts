export type Metrics = {
    samples: number;
    onTimePercent: number | null;
    waitP95: number | null;
    durationP95: number | null;
    oldestWait: number;
    queued: number;
    maxTimeout: number;
    shortestInterval: number | null;
};

export type CollectionCapacity = Metrics & {
    deviceCount: number;
    concurrency: number;
    cadence: number;
    siteLimit: number;
    maxSiteCount: number;
};

// Completion-driven refills can be faster. Budget a full scheduler tick
// after each batch when the workers fall back to periodic dispatch.
export function cycleSeconds(
    capacity: CollectionCapacity,
    concurrency: number,
    timeout: number,
): number {
    const slots = Math.max(1, Math.min(20, Math.trunc(concurrency) || 1));
    const batches = Math.max(
        Math.ceil(capacity.deviceCount / slots),
        Math.ceil(capacity.maxSiteCount / Math.min(slots, capacity.siteLimit)),
    );

    if (!batches) {
        return 0;
    }

    const duration = Math.max(
        1,
        capacity.durationP95 ?? 0,
        capacity.maxTimeout,
        Number.isFinite(timeout) ? timeout : 0,
    );
    const delay = Math.max(capacity.oldestWait, capacity.waitP95 ?? 0);
    const period = Math.ceil(duration / capacity.cadence) * capacity.cadence;

    return delay + (batches - 1) * period + duration;
}
