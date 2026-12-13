import { Link } from '@inertiajs/react';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { useI18n } from '@/i18n';
import { cycleSeconds } from '@/lib/collection-capacity';
import type { CollectionCapacity, Metrics } from '@/lib/collection-capacity';

export type { CollectionCapacity } from '@/lib/collection-capacity';

export const coverageFilters = {
    active: 'dashboard.protected',
    healthy: 'dashboard.healthy',
    never: 'coverage.never',
    overdue: 'dashboard.overdue',
    failing: 'dashboard.failing',
    stale: 'coverage.stale',
    changed: 'coverage.changed',
    queued: 'coverage.queued',
} as const;

type Site = Metrics & {
    siteId: number | null;
    siteName: string | null;
    total: number;
    healthy: number;
    never: number;
    failing: number;
    overdue: number;
    stale: number;
    changed: number;
};

export type CollectionCoverage = {
    capacity: CollectionCapacity;
    sites: Site[];
};

export function CapacitySummary({
    capacity,
    concurrency = capacity.concurrency,
    timeout = 0,
    interval = 0,
}: {
    capacity: CollectionCapacity;
    concurrency?: number;
    timeout?: number;
    interval?: number;
}) {
    const { t, formatNumber } = useI18n();

    if (!capacity.deviceCount) {
        return (
            <p className="text-sm text-muted-foreground">
                {t('coverage.empty')}
            </p>
        );
    }

    const cycle = cycleSeconds(capacity, concurrency, timeout);
    const windowSeconds = capacity.shortestInterval ?? interval;
    const fits = cycle <= windowSeconds;
    const seconds = (value: number | null) =>
        value === null ? '—' : `${formatNumber(value)} s`;

    return (
        <div
            className={`space-y-1.5 rounded-lg border p-3 text-sm ${fits ? 'border-emerald-500/30 bg-emerald-500/5' : 'border-amber-500/40 bg-amber-500/10'}`}
        >
            <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="font-semibold">
                    {fits
                        ? t('system.capacity_fits')
                        : t('system.capacity_insufficient')}
                </p>
                <Link
                    className="font-medium underline underline-offset-4"
                    href="/devices?coverage=queued"
                >
                    {t('coverage.queued')} · {formatNumber(capacity.queued)}
                </Link>
            </div>
            <p>
                {t('system.capacity_estimate', {
                    devices: capacity.deviceCount,
                    cycle,
                    interval: windowSeconds,
                })}
            </p>
            <p className="text-xs text-neutral-700 dark:text-neutral-300">
                {t('coverage.scenario', {
                    cadence: capacity.cadence,
                    limit: capacity.siteLimit,
                })}
            </p>
            <p className="text-xs text-neutral-700 dark:text-neutral-300">
                {t('coverage.wait')} {seconds(capacity.waitP95)} ·{' '}
                {t('coverage.duration')} {seconds(capacity.durationP95)} ·{' '}
                {t('coverage.oldest')} {seconds(capacity.oldestWait)} ·{' '}
                {t('coverage.samples', { count: capacity.samples })}
            </p>
        </div>
    );
}

const columns = [
    'active',
    'never',
    'overdue',
    'failing',
    'stale',
    'changed',
    'queued',
] as const;

export function CoveragePanel({ coverage }: { coverage: CollectionCoverage }) {
    const { t, formatNumber } = useI18n();
    const [page, setPage] = useState(0);
    const { capacity, sites } = coverage;
    const perPage = 8;
    const pages = Math.ceil(sites.length / perPage);
    const current = Math.max(0, Math.min(page, pages - 1));

    return (
        <Card className="min-w-0 gap-4">
            <CardHeader>
                <CardTitle>{t('coverage.title')}</CardTitle>
                <p className="text-sm text-muted-foreground">
                    {t('coverage.description')}
                </p>
            </CardHeader>
            <CardContent className="min-w-0 space-y-4">
                <CapacitySummary capacity={capacity} />
                {sites.length > 0 && (
                    <div
                        role="region"
                        aria-label={t('coverage.title')}
                        tabIndex={0}
                        className="overflow-x-auto"
                    >
                        <table className="w-full text-right text-sm tabular-nums">
                            <thead className="text-xs text-muted-foreground">
                                <tr>
                                    <th
                                        scope="col"
                                        className="min-w-36 py-2 text-left"
                                    >
                                        {t('devices.site')}
                                    </th>
                                    {columns.map((key) => (
                                        <th
                                            key={key}
                                            scope="col"
                                            className="px-2 py-2"
                                        >
                                            {t(coverageFilters[key])}
                                        </th>
                                    ))}
                                    <th scope="col" className="px-2 py-2">
                                        {t('coverage.wait')}
                                    </th>
                                    <th scope="col" className="px-2 py-2">
                                        {t('coverage.on_time')}
                                    </th>
                                </tr>
                            </thead>
                            <tbody className="divide-y border-y">
                                {sites
                                    .slice(
                                        current * perPage,
                                        (current + 1) * perPage,
                                    )
                                    .map((site) => {
                                        const siteCycle = cycleSeconds(
                                            {
                                                ...capacity,
                                                ...site,
                                                maxSiteCount:
                                                    site.siteId === null
                                                        ? 0
                                                        : site.total,
                                                deviceCount: site.total,
                                            },
                                            capacity.concurrency,
                                            0,
                                        );
                                        const atRisk =
                                            site.shortestInterval !== null &&
                                            siteCycle > site.shortestInterval;

                                        return (
                                            <tr
                                                key={site.siteId ?? 'none'}
                                                className="hover:bg-muted/40"
                                            >
                                                <th
                                                    scope="row"
                                                    className="max-w-60 py-3 text-left font-medium wrap-break-word"
                                                >
                                                    {site.siteName ??
                                                        t('dashboard.no_site')}
                                                    {atRisk && (
                                                        <span className="mt-1 block text-xs font-medium text-amber-800 dark:text-amber-300">
                                                            {t(
                                                                'coverage.at_risk',
                                                            )}
                                                        </span>
                                                    )}
                                                </th>
                                                {columns.map((key) => {
                                                    const value =
                                                        key === 'active'
                                                            ? site.total
                                                            : site[key];

                                                    return (
                                                        <td
                                                            key={key}
                                                            className="px-2"
                                                        >
                                                            {value ? (
                                                                <Link
                                                                    href={`/devices?coverage=${key}&site=${site.siteId ?? 'none'}`}
                                                                    aria-label={`${site.siteName ?? t('dashboard.no_site')} · ${t(coverageFilters[key])} · ${formatNumber(value)}`}
                                                                    className={`inline-block py-2 font-medium underline underline-offset-4 ${key === 'failing' || key === 'overdue' ? 'text-destructive' : ''}`}
                                                                >
                                                                    {formatNumber(
                                                                        value,
                                                                    )}
                                                                </Link>
                                                            ) : (
                                                                <span className="text-muted-foreground">
                                                                    0
                                                                </span>
                                                            )}
                                                        </td>
                                                    );
                                                })}
                                                <td className="px-2 whitespace-nowrap">
                                                    {site.waitP95 === null
                                                        ? '—'
                                                        : `${formatNumber(site.waitP95)} s`}
                                                </td>
                                                <td className="px-2 whitespace-nowrap">
                                                    {site.onTimePercent === null
                                                        ? '—'
                                                        : `${formatNumber(site.onTimePercent)}%`}
                                                </td>
                                            </tr>
                                        );
                                    })}
                            </tbody>
                        </table>
                    </div>
                )}
                {pages > 1 && (
                    <div className="flex items-center justify-end gap-3 text-sm">
                        <Button
                            variant="outline"
                            size="sm"
                            disabled={current === 0}
                            onClick={() => setPage(current - 1)}
                        >
                            {t('coverage.previous')}
                        </Button>
                        <span>
                            {current + 1} / {pages}
                        </span>
                        <Button
                            variant="outline"
                            size="sm"
                            disabled={current + 1 === pages}
                            onClick={() => setPage(current + 1)}
                        >
                            {t('coverage.next')}
                        </Button>
                    </div>
                )}
            </CardContent>
        </Card>
    );
}
