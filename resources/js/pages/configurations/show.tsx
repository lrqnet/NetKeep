import { Head, Link } from '@inertiajs/react';
import { useState } from 'react';
import {
    AlertTriangle,
    Download,
    GitCompareArrows,
    History,
    ListTree,
    Router,
} from 'lucide-react';
import { PageHeader } from '@/components/page-header';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { isTranslationKey, useI18n } from '@/i18n';
import { ChangeReview, MaintenanceWindows } from './configuration-review';
import type { ConfigurationChanges } from './configuration-review';

type Props = {
    device: {
        id: number;
        name: string;
        ip_address: string;
        oxidized_model: string;
        group?: { name: string };
        site?: { name: string };
    };
    versions: Array<{
        hash: string;
        date: string;
        author: string;
        subject: string;
    }>;
    content: string;
    changes: ConfigurationChanges;
    historyUnavailable: boolean;
    historyOwner?: { id: number; name: string } | null;
    archivedHistories?: { id: number; name: string; uuid: string }[];
    backupRuns?: {
        data: {
            id: number;
            device_name: string;
            status: string;
            started_at: string;
            git_commit: string | null;
        }[];
        current_page: number;
        last_page: number;
    };
};

export default function ConfigurationShow({
    device,
    versions,
    content,
    changes,
    historyUnavailable,
    historyOwner,
    archivedHistories = [],
    backupRuns,
}: Props) {
    const { t, formatDateTime } = useI18n();
    const [comparing, setComparing] = useState(false);
    const [from, setFrom] = useState(versions[1]?.hash ?? '');
    const [to, setTo] = useState(versions[0]?.hash ?? '');
    const [diff, setDiff] = useState<string | null>(null);
    const [loading, setLoading] = useState(false);
    const [failed, setFailed] = useState(false);

    const compare = async (): Promise<void> => {
        setLoading(true);
        setFailed(false);
        setDiff(null);

        try {
            const query = new URLSearchParams({ from, to });
            const response = await fetch(
                `/devices/${device.id}/configuration/diff?${query}`,
                {
                    headers: { Accept: 'text/plain' },
                },
            );

            if (!response.ok) {
                throw new Error('configuration_diff_failed');
            }

            setDiff(await response.text());
        } catch {
            setFailed(true);
        } finally {
            setLoading(false);
        }
    };

    return (
        <>
            <Head title={t('config.title', { name: device.name })} />
            <div className="flex flex-1 flex-col gap-6 p-4 md:p-6">
                <PageHeader
                    eyebrow={t('config.git_history')}
                    title={device.name}
                    description={`${device.ip_address} · ${device.oxidized_model} · ${device.group?.name ?? 'default'}`}
                    actions={
                        <>
                            <Button asChild variant="outline">
                                <Link
                                    href={`/devices/${historyOwner?.id ?? device.id}/edit?tab=collections`}
                                >
                                    <ListTree />
                                    {t('config.view_collections')}
                                </Link>
                            </Button>
                            {!historyUnavailable && versions.length > 0 ? (
                                <Button asChild variant="outline">
                                    <a
                                        href={`/devices/${device.id}/configuration/download?revision=${versions[0].hash}`}
                                    >
                                        <Download />
                                        {t('config.download')}
                                    </a>
                                </Button>
                            ) : (
                                <Button variant="outline" disabled>
                                    <Download />
                                    {t('config.download')}
                                </Button>
                            )}
                        </>
                    }
                />

                {historyOwner && (
                    <p className="rounded-md border p-4 text-sm">
                        {t('integrations.archived_history_of', {
                            name: historyOwner.name,
                        })}{' '}
                        <Link
                            className="underline"
                            href={`/devices/${historyOwner.id}/configuration`}
                        >
                            {t('integrations.primary_history')}
                        </Link>
                    </p>
                )}
                {archivedHistories.length > 0 && (
                    <Card>
                        <CardHeader>
                            <CardTitle>
                                {t('integrations.archived_histories')}
                            </CardTitle>
                        </CardHeader>
                        <CardContent>
                            <p className="mb-3 text-sm text-muted-foreground">
                                {t(
                                    'integrations.archived_histories_description',
                                )}
                            </p>
                            <ul className="space-y-2">
                                {archivedHistories.map((archived) => (
                                    <li key={archived.id}>
                                        <Link
                                            className="underline"
                                            href={`/devices/${archived.id}/configuration`}
                                        >
                                            {archived.name} · {archived.uuid}
                                        </Link>
                                    </li>
                                ))}
                            </ul>
                        </CardContent>
                    </Card>
                )}
                <MaintenanceWindows deviceId={device.id} changes={changes} />
                {backupRuns && backupRuns.data.length > 0 && (
                    <Card>
                        <CardHeader>
                            <CardTitle>
                                {t('integrations.backup_history')}
                            </CardTitle>
                        </CardHeader>
                        <CardContent>
                            <ul className="divide-y">
                                {backupRuns.data.map((run) => (
                                    <li
                                        className="flex flex-wrap justify-between gap-2 py-2 text-sm"
                                        key={run.id}
                                    >
                                        <span>
                                            {run.device_name} ·{' '}
                                            {isTranslationKey(
                                                `integrations.backup_status.${run.status}`,
                                            )
                                                ? t(
                                                      `integrations.backup_status.${run.status}` as 'integrations.backup_status.completed',
                                                  )
                                                : run.status}
                                        </span>
                                        <span>
                                            {formatDateTime(run.started_at)}{' '}
                                            {run.git_commit
                                                ? `· ${run.git_commit.slice(0, 8)}`
                                                : ''}
                                        </span>
                                    </li>
                                ))}
                            </ul>
                            <div className="mt-4 flex gap-3">
                                {backupRuns.current_page > 1 && (
                                    <Link
                                        className="underline"
                                        href={`?backup_page=${backupRuns.current_page - 1}`}
                                    >
                                        {t('integrations.previous_page')}
                                    </Link>
                                )}
                                {backupRuns.current_page <
                                    backupRuns.last_page && (
                                    <Link
                                        className="underline"
                                        href={`?backup_page=${backupRuns.current_page + 1}`}
                                    >
                                        {t('integrations.next_page')}
                                    </Link>
                                )}
                            </div>
                        </CardContent>
                    </Card>
                )}

                {historyUnavailable && (
                    <div
                        role="alert"
                        className="flex gap-3 rounded-lg border border-red-500/50 bg-red-500/5 p-4"
                    >
                        <AlertTriangle className="mt-0.5 size-5 shrink-0 text-red-700 dark:text-red-300" />
                        <div>
                            <p className="font-medium text-red-700 dark:text-red-300">
                                {t('config.history_unavailable_title')}
                            </p>
                            <p className="mt-1 text-sm text-muted-foreground">
                                {t('config.history_unavailable')}
                            </p>
                        </div>
                    </div>
                )}

                <div className="grid grid-cols-1 items-start gap-6 xl:grid-cols-[280px_minmax(0,1fr)]">
                    <Card className="gap-3 py-5">
                        <CardHeader>
                            <CardTitle className="flex items-center gap-2 text-base">
                                <History className="size-4 text-emerald-600" />
                                {t('config.versions')}
                            </CardTitle>
                        </CardHeader>
                        <CardContent className="space-y-3">
                            {versions.length === 0 ? (
                                <p className="text-sm text-muted-foreground">
                                    {t('config.no_versions')}
                                </p>
                            ) : (
                                versions.map((version, index) => (
                                    <div
                                        key={version.hash}
                                        className="rounded-lg border p-3"
                                    >
                                        <div className="flex items-center justify-between">
                                            <code className="text-xs font-medium">
                                                {version.hash.slice(0, 8)}
                                            </code>
                                            {index === 0 && (
                                                <Badge className="bg-emerald-600 text-white dark:text-white">
                                                    {t('config.current_badge')}
                                                </Badge>
                                            )}
                                        </div>
                                        <p className="mt-2 line-clamp-2 text-xs">
                                            {version.subject}
                                        </p>
                                        <p className="mt-1 text-[11px] text-muted-foreground">
                                            {formatDateTime(version.date)}
                                        </p>
                                        {changes.reviews[version.hash]
                                            ?.outside_window && (
                                            <Badge
                                                variant="destructive"
                                                className="mt-2 whitespace-normal"
                                            >
                                                {t('review.outside')}
                                            </Badge>
                                        )}
                                        {changes.reviews[version.hash]
                                            ?.acknowledged_at && (
                                            <Badge
                                                variant="secondary"
                                                className="mt-2"
                                            >
                                                {t('review.reviewed')}
                                            </Badge>
                                        )}
                                    </div>
                                ))
                            )}
                        </CardContent>
                    </Card>

                    <Card className="min-w-0 gap-0 overflow-hidden py-0">
                        <CardHeader className="flex-row items-center justify-between border-b py-4">
                            <div>
                                <CardTitle className="flex items-center gap-2 text-base">
                                    <Router className="size-4 text-emerald-600" />
                                    {t('config.current')}
                                </CardTitle>
                            </div>
                            <Button
                                variant="ghost"
                                size="sm"
                                disabled={
                                    historyUnavailable || versions.length < 2
                                }
                                onClick={() => setComparing(!comparing)}
                            >
                                <GitCompareArrows />
                                {t('config.compare')}
                            </Button>
                        </CardHeader>
                        <CardContent className="px-0">
                            {comparing && (
                                <div className="space-y-3 border-b p-4">
                                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                                        {[
                                            {
                                                label: t(
                                                    'config.from_revision',
                                                ),
                                                value: from,
                                                change: setFrom,
                                            },
                                            {
                                                label: t('config.to_revision'),
                                                value: to,
                                                change: setTo,
                                            },
                                        ].map((field) => (
                                            <label
                                                key={field.label}
                                                className="grid min-w-0 gap-2 text-sm"
                                            >
                                                {field.label}
                                                <select
                                                    className="h-9 w-full min-w-0 rounded-md border bg-background px-2"
                                                    value={field.value}
                                                    disabled={loading}
                                                    onChange={(event) => {
                                                        field.change(
                                                            event.target.value,
                                                        );
                                                        setDiff(null);
                                                        setFailed(false);
                                                    }}
                                                >
                                                    {versions.map((version) => (
                                                        <option
                                                            key={version.hash}
                                                            value={version.hash}
                                                        >
                                                            {version.hash.slice(
                                                                0,
                                                                8,
                                                            )}{' '}
                                                            ·{' '}
                                                            {formatDateTime(
                                                                version.date,
                                                            )}
                                                        </option>
                                                    ))}
                                                </select>
                                            </label>
                                        ))}
                                    </div>
                                    <Button
                                        disabled={
                                            loading ||
                                            !from ||
                                            !to ||
                                            from === to
                                        }
                                        onClick={() => void compare()}
                                    >
                                        {t('config.compare')}
                                    </Button>
                                    {failed && (
                                        <p
                                            role="alert"
                                            className="text-sm text-destructive"
                                        >
                                            {t('config.compare_failed')}
                                        </p>
                                    )}
                                    {diff !== null && (
                                        <pre
                                            tabIndex={0}
                                            className="max-h-[60vh] overflow-auto rounded-md bg-muted p-4 text-xs"
                                        >
                                            {diff || t('config.no_changes')}
                                        </pre>
                                    )}
                                    {diff && (
                                        <ChangeReview
                                            key={from + to}
                                            deviceId={device.id}
                                            changes={changes}
                                            from={from}
                                            to={to}
                                            adjacent={
                                                versions[
                                                    versions.findIndex(
                                                        (version) =>
                                                            version.hash === to,
                                                    ) + 1
                                                ]?.hash === from
                                            }
                                        />
                                    )}
                                </div>
                            )}
                            <pre
                                tabIndex={0}
                                className="max-h-[72vh] overflow-auto bg-sidebar p-5 font-mono text-xs leading-5 text-sidebar-foreground"
                            >
                                {historyUnavailable
                                    ? t('config.history_unavailable_content')
                                    : content || t('config.awaiting_first')}
                            </pre>
                        </CardContent>
                    </Card>
                </div>
            </div>
        </>
    );
}
