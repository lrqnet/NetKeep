import { Head } from '@inertiajs/react';
import {
    Archive,
    Bell,
    Download,
    FileClock,
    KeyRound,
    LogIn,
    Network,
    Router,
    Settings2,
    ShieldCheck,
    Users,
} from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { Pager } from '@/components/pager';
import { PageHeader } from '@/components/page-header';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent } from '@/components/ui/card';
import { isTranslationKey, useI18n } from '@/i18n';

type Event = {
    id: number;
    action: string;
    subject_type: string | null;
    subject_id: number | null;
    ip_address: string | null;
    metadata: Record<string, unknown> | null;
    created_at: string;
    user?: { name: string; email: string };
};
type Paginator = {
    data: Event[];
    current_page: number;
    last_page: number;
    prev_page_url: string | null;
    next_page_url: string | null;
};

const actionIcons: Record<string, LucideIcon> = {
    auth: LogIn,
    backup: Archive,
    collection: Router,
    configuration: Settings2,
    credential: KeyRound,
    device: Router,
    integration: Network,
    notification: Bell,
    setup: Settings2,
    system: Settings2,
    update: Download,
    user: Users,
};

function actionIcon(action: string): LucideIcon {
    return actionIcons[action.split('.')[0]] ?? ShieldCheck;
}

export default function AuditIndex({ events }: { events: Paginator }) {
    const { t, formatDateTime } = useI18n();
    const subjectLabel = (type: string, id: number | null): string => {
        const name = type.split('\\').pop() ?? type;
        const key = `audit.subject.${name}`;

        return `${isTranslationKey(key) ? t(key) : name} #${id ?? ''}`;
    };

    return (
        <>
            <Head title={t('audit.title')} />
            <div className="flex flex-1 flex-col gap-6 p-4 md:p-6">
                <PageHeader
                    eyebrow={t('audit.eyebrow')}
                    title={t('audit.title')}
                    description={t('audit.description')}
                />
                <Card className="gap-0 overflow-hidden py-0">
                    <CardContent className="px-0">
                        {events.data.length === 0 ? (
                            <div className="py-16 text-center">
                                <FileClock className="mx-auto size-9 text-muted-foreground" />
                                <p className="mt-4 font-medium">
                                    {t('audit.empty')}
                                </p>
                            </div>
                        ) : (
                            <div className="divide-y">
                                {events.data.map((event) => (
                                    <div
                                        key={event.id}
                                        className="grid grid-cols-[36px_minmax(0,1fr)] gap-x-3 gap-y-2 px-4 py-4 sm:px-6 lg:grid-cols-[40px_minmax(0,1fr)_auto]"
                                    >
                                        {(() => {
                                            const Icon = actionIcon(
                                                event.action,
                                            );

                                            return (
                                                <span className="grid size-9 place-items-center rounded-lg bg-emerald-500/10 text-emerald-600 dark:text-emerald-400">
                                                    <Icon className="size-4" />
                                                </span>
                                            );
                                        })()}
                                        <div className="min-w-0">
                                            <p className="text-sm font-medium">
                                                {(() => {
                                                    const actionKey = `audit.action.${event.action}`;

                                                    return isTranslationKey(
                                                        actionKey,
                                                    )
                                                        ? t(actionKey)
                                                        : event.action;
                                                })()}
                                            </p>
                                            <p
                                                className="mt-1 font-mono text-[11px] break-all text-muted-foreground"
                                                data-technical-code
                                            >
                                                {t('audit.technical_code', {
                                                    code: event.action,
                                                })}
                                            </p>
                                            <p className="mt-1 text-xs text-muted-foreground">
                                                {event.user?.name ??
                                                    t('common.system')}{' '}
                                                ·{' '}
                                                {event.ip_address ??
                                                    t('common.internal')}
                                                {event.subject_type
                                                    ? ` · ${subjectLabel(event.subject_type, event.subject_id)}`
                                                    : ''}
                                            </p>
                                            {event.metadata &&
                                                Object.keys(event.metadata)
                                                    .length > 0 && (
                                                    <pre
                                                        tabIndex={0}
                                                        className="mt-3 max-w-full overflow-x-auto rounded-md bg-muted p-2 text-[11px] text-foreground"
                                                    >
                                                        {JSON.stringify(
                                                            event.metadata,
                                                            null,
                                                            2,
                                                        )}
                                                    </pre>
                                                )}
                                        </div>
                                        <Badge
                                            variant="outline"
                                            className="col-start-2 self-start lg:col-start-auto lg:justify-self-end"
                                        >
                                            {formatDateTime(event.created_at)}
                                        </Badge>
                                    </div>
                                ))}
                            </div>
                        )}
                        <Pager page={events} className="border-t px-6 py-4" />
                    </CardContent>
                </Card>
            </div>
        </>
    );
}
