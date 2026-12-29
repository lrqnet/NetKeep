import { Head, useForm } from '@inertiajs/react';
import { useEffect, useState } from 'react';
import Heading from '@/components/heading';
import { PageHeader } from '@/components/page-header';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { useI18n } from '@/i18n';

const actions = {
    'device.approve': 'api.action.device_approve',
    'device.revoke_approval': 'api.action.device_revoke_approval',
    'device.force_collect': 'api.action.device_force_collect',
    'device.diagnostics': 'api.action.device_diagnostics',
    'collection_run.trace_export': 'api.action.collection_run_trace_export',
    'model.publish': 'api.action.model_publish',
    'model.test': 'api.action.model_test',
    'data_protection.destination_save':
        'api.action.data_protection_destination_save',
    'data_protection.backup_run': 'api.action.data_protection_backup_run',
    'data_protection.mirror_run': 'api.action.data_protection_mirror_run',
    'user.invite': 'api.action.user_invite',
    'user.update': 'api.action.user_update',
    'user.resend_invitation': 'api.action.user_resend_invitation',
    'system.update': 'api.action.system_update',
} as const;
const statuses = {
    expired: 'api.expiredRequest',
    rejected: 'api.rejected',
    executed: 'api.executed',
    failed: 'api.failed',
} as const;
type Change = {
    field: string;
    requested: string | null;
    current: string | null;
    secret: boolean;
};
type RequestItem = {
    id: string;
    action: keyof typeof actions;
    subject: { name: string | null; id: number | null; type: string | null };
    reason: string | null;
    changes: Change[];
    origin: string;
    tokenName: string | null;
    oauthClient: string | null;
    ipAddress: string | null;
    requester: { name: string; email: string } | null;
    requestedAt: string;
    expiresAt: string;
    canDecide: boolean;
};
type Decision = RequestItem & {
    status: keyof typeof statuses;
    decidedBy: string | null;
    decidedAt: string | null;
    result: { message?: string } | null;
};

function Changes({ changes }: { changes: Change[] }) {
    const { t } = useI18n();

    if (changes.length === 0) {
        return null;
    }

    return (
        <div className="space-y-2">
            <h3 className="font-medium">{t('api.changes')}</h3>
            <div className="overflow-x-auto rounded-lg border" tabIndex={0}>
                <table className="w-full text-left text-sm">
                    <thead className="text-muted-foreground">
                        <tr className="border-b">
                            <th className="px-3 py-2 font-normal">
                                {t('api.field')}
                            </th>
                            <th className="px-3 py-2 font-normal">
                                {t('api.current')}
                            </th>
                            <th className="px-3 py-2 font-normal">
                                {t('api.requestedValue')}
                            </th>
                        </tr>
                    </thead>
                    <tbody className="divide-y">
                        {changes.map((change) => {
                            const changed = change.current !== change.requested;

                            return (
                                <tr key={change.field}>
                                    <td className="px-3 py-2">
                                        <code>{change.field}</code>
                                    </td>
                                    <td className="px-3 py-2 break-all">
                                        {change.current ?? '—'}
                                    </td>
                                    <td
                                        className={
                                            'px-3 py-2 break-all' +
                                            (changed ? ' font-semibold' : '')
                                        }
                                    >
                                        {change.secret && change.requested
                                            ? t('api.secretChanged')
                                            : (change.requested ?? '—')}
                                    </td>
                                </tr>
                            );
                        })}
                    </tbody>
                </table>
            </div>
        </div>
    );
}

function Subject({ item }: { item: RequestItem }) {
    const { t } = useI18n();

    return (
        <>
            <strong>
                {actions[item.action] ? t(actions[item.action]) : item.action}
            </strong>
            <div>
                {item.subject.name}{' '}
                {item.subject.id !== null && '#' + item.subject.id}
            </div>
        </>
    );
}

export default function Approvals({
    pending,
    recent,
}: {
    pending: RequestItem[];
    recent: Decision[];
}) {
    const { t, formatDateTime } = useI18n();
    const [now, setNow] = useState(() => Date.now());
    useEffect(() => {
        const timer = window.setInterval(() => setNow(Date.now()), 15000);

        return () => window.clearInterval(timer);
    }, []);
    const form = useForm({});

    return (
        <div className="min-w-0 space-y-8 p-4 md:p-6">
            <Head title={t('api.approvals')} />
            <PageHeader
                eyebrow={t('nav.group.operations')}
                title={t('api.approvals')}
            />
            <section className="space-y-4">
                <Heading variant="small" title={t('api.pending')} />
                {!pending.length && (
                    <p className="text-sm text-muted-foreground">
                        {t('api.noPending')}
                    </p>
                )}
                {pending.map((item) => {
                    const minutes = Math.ceil(
                        (Date.parse(item.expiresAt) - now) / 60000,
                    );
                    const disabled =
                        !item.canDecide || form.processing || minutes <= 0;

                    return (
                        <article
                            key={item.id}
                            className="space-y-4 rounded-lg border p-4 text-sm [overflow-wrap:anywhere]"
                        >
                            <div className="flex flex-wrap items-start justify-between gap-3">
                                <div>
                                    <Subject item={item} />
                                </div>
                                <Badge variant="secondary">
                                    {minutes > 0
                                        ? t('api.minutes', { minutes })
                                        : t('api.expiredRequest')}
                                </Badge>
                            </div>
                            <dl className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4 [&_dt]:text-muted-foreground">
                                <div>
                                    <dt>{t('api.requester')}</dt>
                                    <dd>
                                        {item.requester?.name}{' '}
                                        {item.requester?.email}
                                    </dd>
                                </div>
                                <div>
                                    <dt>{t('api.origin')}</dt>
                                    <dd>
                                        {item.origin.toUpperCase()} ·{' '}
                                        {item.tokenName ??
                                            item.oauthClient ??
                                            '—'}
                                    </dd>
                                </div>
                                <div>
                                    <dt>{t('api.ip')}</dt>
                                    <dd>{item.ipAddress ?? '—'}</dd>
                                </div>
                                <div>
                                    <dt>{t('api.requested')}</dt>
                                    <dd>{formatDateTime(item.requestedAt)}</dd>
                                </div>
                                <div className="col-span-full">
                                    <dt>{t('api.reason')}</dt>
                                    <dd className="whitespace-pre-wrap">
                                        {item.reason || '—'}
                                    </dd>
                                </div>
                            </dl>
                            <Changes changes={item.changes} />
                            {!item.canDecide && <p>{t('api.denied')}</p>}
                            <div className="flex flex-wrap gap-2">
                                <Button
                                    disabled={disabled}
                                    onClick={() =>
                                        form.post(
                                            '/approvals/' +
                                                item.id +
                                                '/approve',
                                        )
                                    }
                                >
                                    {t('api.approve')}
                                </Button>
                                <Button
                                    variant="outline"
                                    disabled={disabled}
                                    onClick={() =>
                                        form.post(
                                            '/approvals/' + item.id + '/reject',
                                        )
                                    }
                                >
                                    {t('api.reject')}
                                </Button>
                            </div>
                        </article>
                    );
                })}
            </section>
            <section className="space-y-4">
                <Heading variant="small" title={t('api.recent')} />
                {!recent.length ? (
                    <p className="text-sm text-muted-foreground">
                        {t('api.noRecent')}
                    </p>
                ) : (
                    <div className="overflow-x-auto rounded-lg border">
                        <table className="w-full min-w-xl text-left text-sm [&_td]:p-3 [&_th]:p-3">
                            <thead className="bg-muted">
                                <tr>
                                    <th>{t('api.action')}</th>
                                    <th>{t('api.requester')}</th>
                                    <th>{t('api.decision')}</th>
                                    <th>{t('api.status')}</th>
                                </tr>
                            </thead>
                            <tbody>
                                {recent.map((item) => (
                                    <tr
                                        key={item.id}
                                        className="border-t align-top [overflow-wrap:anywhere]"
                                    >
                                        <td>
                                            <Subject item={item} />
                                        </td>
                                        <td>
                                            {item.requester?.name}
                                            <div>
                                                {formatDateTime(
                                                    item.requestedAt,
                                                )}
                                            </div>
                                        </td>
                                        <td>
                                            {item.decidedBy ?? '—'}
                                            <div>
                                                {item.decidedAt &&
                                                    formatDateTime(
                                                        item.decidedAt,
                                                    )}
                                            </div>
                                        </td>
                                        <td>
                                            <Badge
                                                variant={
                                                    item.status === 'failed'
                                                        ? 'destructive'
                                                        : item.status ===
                                                            'executed'
                                                          ? 'default'
                                                          : 'secondary'
                                                }
                                            >
                                                {t(statuses[item.status])}
                                            </Badge>
                                            {item.status === 'failed' && (
                                                <p className="mt-1">
                                                    {item.result?.message}
                                                </p>
                                            )}
                                        </td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    </div>
                )}
            </section>
        </div>
    );
}
