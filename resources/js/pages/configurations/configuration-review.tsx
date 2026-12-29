import { useForm } from '@inertiajs/react';
import { CalendarClock, ChevronDown } from 'lucide-react';
import { useState } from 'react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useI18n } from '@/i18n';

type MaintenanceWindow = {
    id: number;
    ticket: string;
    starts_at: string;
    ends_at: string;
};

type Review = {
    outside_window: boolean | null;
    from_commit: string | null;
    acknowledged_at: string | null;
    reviewer: string | null;
    ticket: string | null;
    window: MaintenanceWindow | null;
};

export type ConfigurationChanges = {
    canManage: boolean;
    windows: MaintenanceWindow[];
    reviews: Record<string, Review | undefined>;
};

type Props = {
    deviceId: number;
    changes: ConfigurationChanges;
};

function TicketField({
    value,
    onChange,
}: {
    value: string;
    onChange: (value: string) => void;
}) {
    const { t } = useI18n();

    return (
        <label className="grid min-w-0 gap-1.5 text-sm">
            {t('review.ticket')}
            <Input
                value={value}
                maxLength={80}
                placeholder="CHG-2048"
                autoComplete="off"
                required
                onChange={(event) => onChange(event.target.value)}
            />
        </label>
    );
}

export function MaintenanceWindows({ deviceId, changes }: Props) {
    const { t, formatDateTime } = useI18n();
    const form = useForm({ ticket: '', starts_at: '', ends_at: '' });
    const remove = useForm({});
    const [confirm, setConfirm] = useState<number | null>(null);
    const url = `/devices/${deviceId}/configuration/windows`;
    const error = Object.values(form.errors)[0];

    if (!changes.canManage && !changes.windows.length) {
        return null;
    }

    return (
        <details className="group rounded-xl border bg-card px-5 py-4">
            <summary className="flex cursor-pointer list-none flex-wrap items-center gap-2 font-medium">
                <CalendarClock className="size-4 text-emerald-600" />
                {t('review.windows')}
                <Badge variant="secondary">
                    {t(
                        changes.windows.length
                            ? 'review.active'
                            : 'review.inactive',
                    )}
                </Badge>
                <ChevronDown className="ml-auto size-4 group-open:rotate-180" />
            </summary>
            <p className="mt-3 text-sm text-muted-foreground">
                {t('review.policy')}
            </p>
            <ul className="mt-3 max-h-64 divide-y overflow-auto">
                {changes.windows.map((item) => (
                    <li
                        key={item.id}
                        className="flex flex-wrap items-center gap-x-4 gap-y-2 py-2 text-sm"
                    >
                        <strong className="break-all">{item.ticket}</strong>
                        <span className="mr-auto">
                            {formatDateTime(item.starts_at)} –{' '}
                            {formatDateTime(item.ends_at)}
                        </span>
                        {changes.canManage &&
                            (confirm === item.id ? (
                                <>
                                    <Button
                                        type="button"
                                        size="sm"
                                        variant="outline"
                                        onClick={() => setConfirm(null)}
                                    >
                                        {t('review.cancel')}
                                    </Button>
                                    <Button
                                        type="button"
                                        size="sm"
                                        variant="destructive"
                                        disabled={remove.processing}
                                        onClick={() =>
                                            remove.delete(`${url}/${item.id}`, {
                                                preserveScroll: true,
                                                onSuccess: () =>
                                                    setConfirm(null),
                                            })
                                        }
                                    >
                                        {t('review.confirm')}
                                    </Button>
                                </>
                            ) : (
                                <Button
                                    type="button"
                                    size="sm"
                                    variant="outline"
                                    onClick={() => setConfirm(item.id)}
                                >
                                    {t('review.remove')}
                                </Button>
                            ))}
                    </li>
                ))}
            </ul>
            {changes.canManage && (
                <form
                    className="mt-3 space-y-3 border-t pt-4"
                    onSubmit={(event) => {
                        event.preventDefault();
                        form.transform((data) => ({
                            ...data,
                            starts_at: new Date(data.starts_at).toISOString(),
                            ends_at: new Date(data.ends_at).toISOString(),
                        }));
                        form.post(url, {
                            preserveScroll: true,
                            onSuccess: () => form.reset(),
                        });
                    }}
                >
                    <div className="grid grid-cols-1 items-end gap-3 md:grid-cols-2 xl:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_minmax(0,1fr)_auto]">
                        <TicketField
                            value={form.data.ticket}
                            onChange={(value) => form.setData('ticket', value)}
                        />
                        {(['starts_at', 'ends_at'] as const).map((field) => (
                            <label
                                key={field}
                                className="grid min-w-0 gap-1.5 text-sm"
                            >
                                {t(
                                    field === 'starts_at'
                                        ? 'review.start'
                                        : 'review.end',
                                )}
                                <Input
                                    type="datetime-local"
                                    value={form.data[field]}
                                    required
                                    onChange={(event) =>
                                        form.setData(field, event.target.value)
                                    }
                                />
                            </label>
                        ))}
                        <Button disabled={form.processing}>
                            {t('review.schedule')}
                        </Button>
                    </div>
                    <p className="text-xs text-muted-foreground">
                        {t('review.zone', {
                            zone: Intl.DateTimeFormat().resolvedOptions()
                                .timeZone,
                        })}{' '}
                        · {t('review.ticket_hint')}
                    </p>
                    {error && (
                        <p role="alert" className="text-sm text-destructive">
                            {error}
                        </p>
                    )}
                </form>
            )}
        </details>
    );
}

export function ChangeReview({
    changes,
    deviceId,
    from,
    to,
    adjacent,
}: Props & { from: string; to: string; adjacent: boolean }) {
    const { t, formatDateTime } = useI18n();
    const review = changes.reviews[to];
    const form = useForm({ from, to, ticket: review?.window?.ticket ?? '' });
    const error = Object.values(form.errors)[0];

    if (!adjacent) {
        return (
            <p className="text-sm text-muted-foreground">
                {t('review.adjacent')}
            </p>
        );
    }

    return (
        <div className="space-y-3 text-sm">
            {review?.outside_window && (
                <Badge variant="destructive">{t('review.outside')}</Badge>
            )}
            {review?.window && (
                <p>
                    <Badge variant="secondary">{t('review.inside')}</Badge>{' '}
                    {review.window.ticket} ·{' '}
                    {formatDateTime(review.window.starts_at)} –{' '}
                    {formatDateTime(review.window.ends_at)}
                </p>
            )}
            {review?.acknowledged_at ? (
                <p role="status" className="break-words">
                    <strong>{review.ticket}</strong> ·{' '}
                    {t('review.reviewer', {
                        name: review.reviewer ?? t('review.removed'),
                        date: formatDateTime(review.acknowledged_at),
                    })}
                </p>
            ) : (
                changes.canManage && (
                    <form
                        className="space-y-2"
                        onSubmit={(event) => {
                            event.preventDefault();
                            form.post(
                                `/devices/${deviceId}/configuration/acknowledge`,
                                { preserveScroll: true },
                            );
                        }}
                    >
                        <div className="flex flex-wrap items-end gap-3">
                            <TicketField
                                value={form.data.ticket}
                                onChange={(value) =>
                                    form.setData('ticket', value)
                                }
                            />
                            <Button disabled={form.processing}>
                                {t('review.acknowledge')}
                            </Button>
                        </div>
                        <p className="text-xs text-muted-foreground">
                            {t('review.ticket_hint')}
                        </p>
                        {error && (
                            <p role="alert" className="text-destructive">
                                {error}
                            </p>
                        )}
                    </form>
                )
            )}
        </div>
    );
}
