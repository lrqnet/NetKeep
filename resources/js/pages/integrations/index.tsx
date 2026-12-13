import { Form, Head, Link } from '@inertiajs/react';
import { DatabaseZap, Plus, RefreshCw } from 'lucide-react';
import { useState } from 'react';
import { FormField, NativeSelect, PageSection } from '@/components/admin-form';
import { PageHeader } from '@/components/page-header';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Spinner } from '@/components/ui/spinner';
import { useI18n } from '@/i18n';

type InventorySource = {
    id: number;
    type: string;
    name: string;
    base_url: string;
    enabled: boolean;
    sync_interval: number;
    last_synced_at: string | null;
    last_error: string | null;
    has_token: boolean;
    filter_site?: string;
    filter_tag?: string;
    link_duplicates?: boolean;
    linked_devices?: { id: number; name: string; matched_ip: string }[];
    linked_count?: number;
};

type InventoryConflict = {
    id: number;
    name: string;
    ip_address: string;
    source_name: string | null;
    candidates: { id: number; name: string }[];
};
type Page<T> = {
    data: T[];
    current_page: number;
    last_page: number;
    total: number;
    prev_page_url: string | null;
    next_page_url: string | null;
};

export default function IntegrationsIndex({
    inventorySources,
    inventoryConflicts,
}: {
    inventorySources: Page<InventorySource>;
    inventoryConflicts: Page<InventoryConflict>;
}) {
    const { t, formatDateTime } = useI18n();

    return (
        <>
            <Head title={t('integrations.title')} />
            <div className="flex flex-1 flex-col gap-8 p-4 md:p-6">
                <PageHeader
                    eyebrow={t('integrations.eyebrow')}
                    title={t('integrations.heading')}
                    description={t('integrations.description')}
                />

                {inventoryConflicts.total > 0 && (
                    <PageSection
                        icon={DatabaseZap}
                        title={t('integrations.conflicts')}
                        description={t('integrations.conflicts_description')}
                    >
                        <div className="grid gap-4 lg:grid-cols-2">
                            {inventoryConflicts.data.map((conflict) => (
                                <Card key={conflict.id}>
                                    <CardHeader>
                                        <CardTitle className="text-base">
                                            {conflict.name} ·{' '}
                                            {conflict.ip_address}
                                        </CardTitle>
                                        <p className="text-sm text-muted-foreground">
                                            {conflict.source_name}
                                        </p>
                                    </CardHeader>
                                    <CardContent>
                                        {conflict.candidates.length === 0 ? (
                                            <p className="text-sm text-muted-foreground">
                                                {t('integrations.no_candidate')}
                                            </p>
                                        ) : (
                                            <Form
                                                action={`/integrations/conflicts/${conflict.id}/resolve`}
                                                method="post"
                                                options={{
                                                    preserveScroll: true,
                                                }}
                                                className="grid gap-4"
                                            >
                                                {({ processing, errors }) => (
                                                    <>
                                                        <NativeSelect
                                                            label={t(
                                                                'integrations.primary_device',
                                                            )}
                                                            name="primary_device_id"
                                                            options={conflict.candidates.map(
                                                                (candidate) => [
                                                                    String(
                                                                        candidate.id,
                                                                    ),
                                                                    `${candidate.name} (#${candidate.id})`,
                                                                ],
                                                            )}
                                                            error={
                                                                errors.primary_device_id
                                                            }
                                                        />
                                                        <Button
                                                            disabled={
                                                                processing
                                                            }
                                                            onClick={(
                                                                event,
                                                            ) => {
                                                                if (
                                                                    !confirm(
                                                                        t(
                                                                            'integrations.confirm_resolve',
                                                                        ),
                                                                    )
                                                                ) {
                                                                    event.preventDefault();
                                                                }
                                                            }}
                                                        >
                                                            {processing && (
                                                                <Spinner />
                                                            )}
                                                            {t(
                                                                'integrations.resolve_conflict',
                                                            )}
                                                        </Button>
                                                    </>
                                                )}
                                            </Form>
                                        )}
                                    </CardContent>
                                </Card>
                            ))}
                        </div>
                        <Pager page={inventoryConflicts} />
                    </PageSection>
                )}

                <PageSection
                    icon={DatabaseZap}
                    title={t('integrations.inventory')}
                    description={t('integrations.inventory_description')}
                >
                    <div className="grid min-w-0 gap-4 xl:grid-cols-2">
                        {inventorySources.data.map((source) => (
                            <Card
                                key={source.id}
                                className="min-w-0 gap-4 py-5"
                            >
                                <CardHeader className="flex flex-wrap items-start justify-between gap-2 sm:flex-row">
                                    <div className="min-w-0">
                                        <CardTitle className="text-base break-words">
                                            {source.name}
                                        </CardTitle>
                                        <p className="mt-1 text-sm break-all text-muted-foreground">
                                            {source.base_url}
                                        </p>
                                    </div>
                                    <Badge variant="outline">
                                        {source.type}
                                    </Badge>
                                </CardHeader>
                                <CardContent>
                                    {source.last_error && (
                                        <p className="mb-4 rounded-md bg-red-500/10 p-3 text-xs text-red-700 dark:text-red-300">
                                            {source.last_error}
                                        </p>
                                    )}
                                    <details className="mb-4">
                                        <summary className="cursor-pointer text-sm font-medium">
                                            {t('integrations.manage_source')}
                                        </summary>
                                        <Form
                                            action={`/integrations/inventory/${source.id}`}
                                            method="put"
                                            options={{ preserveScroll: true }}
                                            className="mt-4 grid gap-4"
                                        >
                                            {({ processing, errors }) => (
                                                <>
                                                    <FormField
                                                        label={t('common.name')}
                                                        name="name"
                                                        defaultValue={
                                                            source.name
                                                        }
                                                        maxLength={120}
                                                        required
                                                        error={errors.name}
                                                    />
                                                    <FormField
                                                        label={t(
                                                            'integrations.base_url',
                                                        )}
                                                        name="base_url"
                                                        type="url"
                                                        defaultValue={
                                                            source.base_url
                                                        }
                                                        maxLength={1000}
                                                        required
                                                        error={errors.base_url}
                                                    />
                                                    <FormField
                                                        label={t(
                                                            'integrations.replacement_token',
                                                        )}
                                                        name="token"
                                                        type="password"
                                                        autoComplete="new-password"
                                                        maxLength={10000}
                                                        error={errors.token}
                                                    />
                                                    <FormField
                                                        label={t(
                                                            'integrations.interval_seconds',
                                                        )}
                                                        name="sync_interval"
                                                        type="number"
                                                        min={300}
                                                        max={86400}
                                                        defaultValue={
                                                            source.sync_interval
                                                        }
                                                        required
                                                        error={
                                                            errors.sync_interval
                                                        }
                                                    />
                                                    <NativeSelect
                                                        label={t(
                                                            'integrations.automatic_sync',
                                                        )}
                                                        name="enabled"
                                                        defaultValue={
                                                            source.enabled
                                                                ? '1'
                                                                : '0'
                                                        }
                                                        options={[
                                                            [
                                                                '1',
                                                                t(
                                                                    'integrations.enabled',
                                                                ),
                                                            ],
                                                            [
                                                                '0',
                                                                t(
                                                                    'integrations.paused',
                                                                ),
                                                            ],
                                                        ]}
                                                        error={errors.enabled}
                                                    />
                                                    <FormField
                                                        label={t(
                                                            'integrations.filter_site',
                                                        )}
                                                        name="filter_site"
                                                        defaultValue={
                                                            source.filter_site ??
                                                            ''
                                                        }
                                                        maxLength={255}
                                                        error={
                                                            errors.filter_site
                                                        }
                                                    />
                                                    <FormField
                                                        label={t(
                                                            'integrations.filter_tag',
                                                        )}
                                                        name="filter_tag"
                                                        defaultValue={
                                                            source.filter_tag ??
                                                            ''
                                                        }
                                                        maxLength={255}
                                                        error={
                                                            errors.filter_tag
                                                        }
                                                    />
                                                    <NativeSelect
                                                        label={t(
                                                            'integrations.duplicate_policy',
                                                        )}
                                                        name="link_duplicates"
                                                        defaultValue={
                                                            source.link_duplicates
                                                                ? '1'
                                                                : '0'
                                                        }
                                                        options={[
                                                            [
                                                                '0',
                                                                t(
                                                                    'integrations.duplicate_conflict',
                                                                ),
                                                            ],
                                                            [
                                                                '1',
                                                                t(
                                                                    'integrations.duplicate_link',
                                                                ),
                                                            ],
                                                        ]}
                                                        error={
                                                            errors.link_duplicates
                                                        }
                                                    />
                                                    <p className="text-xs text-muted-foreground">
                                                        {t(
                                                            'integrations.filter_explanation',
                                                        )}
                                                    </p>
                                                    <Button
                                                        disabled={processing}
                                                    >
                                                        {processing && (
                                                            <Spinner />
                                                        )}
                                                        {t(
                                                            'integrations.save_changes',
                                                        )}
                                                    </Button>
                                                </>
                                            )}
                                        </Form>
                                    </details>
                                    <LinkedDevices
                                        key={`${source.id}-${source.last_synced_at}`}
                                        source={source}
                                    />
                                    <p className="mb-3 text-xs text-muted-foreground">
                                        {source.enabled
                                            ? t('integrations.enabled')
                                            : t('integrations.paused')}{' '}
                                        ·{' '}
                                        {t('integrations.interval_value', {
                                            seconds: source.sync_interval,
                                        })}
                                    </p>
                                    <div className="flex items-center justify-between border-t pt-4">
                                        <p className="text-xs text-muted-foreground">
                                            {source.last_synced_at
                                                ? t('integrations.last_sync', {
                                                      date: formatDateTime(
                                                          source.last_synced_at,
                                                      ),
                                                  })
                                                : t(
                                                      'integrations.never_synced',
                                                  )}
                                        </p>
                                        <Form
                                            action={`/integrations/inventory/${source.id}/sync`}
                                            method="post"
                                            options={{
                                                preserveScroll: true,
                                            }}
                                        >
                                            {({ processing }) => (
                                                <Button
                                                    size="sm"
                                                    variant="outline"
                                                    disabled={processing}
                                                >
                                                    {processing ? (
                                                        <Spinner />
                                                    ) : (
                                                        <RefreshCw />
                                                    )}
                                                    {t('integrations.sync')}
                                                </Button>
                                            )}
                                        </Form>
                                    </div>
                                </CardContent>
                            </Card>
                        ))}

                        <Card className="gap-4 border-dashed py-5">
                            <CardHeader>
                                <CardTitle className="flex items-center gap-2 text-base">
                                    <Plus className="size-4 text-emerald-600" />
                                    {t('integrations.add_source')}
                                </CardTitle>
                            </CardHeader>
                            <CardContent>
                                <Form
                                    action="/integrations/inventory"
                                    method="post"
                                    resetOnSuccess
                                    options={{ preserveScroll: true }}
                                    className="grid gap-4 sm:grid-cols-2"
                                >
                                    {({ processing, errors }) => (
                                        <>
                                            <NativeSelect
                                                label={t(
                                                    'integrations.platform',
                                                )}
                                                name="type"
                                                options={[
                                                    ['librenms', 'LibreNMS'],
                                                    ['netbox', 'NetBox'],
                                                ]}
                                                error={errors.type}
                                            />
                                            <FormField
                                                label={t('common.name')}
                                                name="name"
                                                placeholder={t(
                                                    'integrations.main_noc',
                                                )}
                                                maxLength={120}
                                                required
                                                error={errors.name}
                                            />
                                            <div className="sm:col-span-2">
                                                <FormField
                                                    label={t(
                                                        'integrations.base_url',
                                                    )}
                                                    name="base_url"
                                                    type="url"
                                                    placeholder="https://netbox.example.com"
                                                    maxLength={1000}
                                                    required
                                                    error={errors.base_url}
                                                />
                                            </div>
                                            <div className="sm:col-span-2">
                                                <FormField
                                                    label={t(
                                                        'integrations.api_token',
                                                    )}
                                                    name="token"
                                                    type="password"
                                                    maxLength={10000}
                                                    required
                                                    autoComplete="new-password"
                                                    error={errors.token}
                                                />
                                            </div>
                                            <FormField
                                                label={t(
                                                    'integrations.interval_seconds',
                                                )}
                                                name="sync_interval"
                                                type="number"
                                                min={300}
                                                max={86400}
                                                defaultValue={900}
                                                required
                                                error={errors.sync_interval}
                                            />
                                            <FormField
                                                label={t(
                                                    'integrations.filter_site',
                                                )}
                                                name="filter_site"
                                                maxLength={255}
                                                error={errors.filter_site}
                                            />
                                            <FormField
                                                label={t(
                                                    'integrations.filter_tag',
                                                )}
                                                name="filter_tag"
                                                maxLength={255}
                                                error={errors.filter_tag}
                                            />
                                            <NativeSelect
                                                label={t(
                                                    'integrations.duplicate_policy',
                                                )}
                                                name="link_duplicates"
                                                defaultValue="0"
                                                options={[
                                                    [
                                                        '0',
                                                        t(
                                                            'integrations.duplicate_conflict',
                                                        ),
                                                    ],
                                                    [
                                                        '1',
                                                        t(
                                                            'integrations.duplicate_link',
                                                        ),
                                                    ],
                                                ]}
                                                error={errors.link_duplicates}
                                            />
                                            <p className="text-xs text-muted-foreground sm:col-span-2">
                                                {t(
                                                    'integrations.filter_explanation',
                                                )}
                                            </p>
                                            <input
                                                type="hidden"
                                                name="enabled"
                                                value="1"
                                            />
                                            <Button
                                                className="sm:col-span-2"
                                                disabled={processing}
                                            >
                                                {processing && <Spinner />}
                                                {t('integrations.save_source')}
                                            </Button>
                                        </>
                                    )}
                                </Form>
                            </CardContent>
                        </Card>
                    </div>
                    <Pager page={inventorySources} />
                </PageSection>
            </div>
        </>
    );
}

function Pager({ page }: { page: Page<unknown> }) {
    const { t } = useI18n();

    if (page.last_page <= 1) {
        return null;
    }

    return (
        <div className="flex flex-wrap items-center justify-between gap-3">
            <span className="text-sm text-muted-foreground">
                {t('common.page_of', {
                    current: page.current_page,
                    total: page.last_page,
                })}
            </span>
            <div className="flex gap-2">
                {page.prev_page_url ? (
                    <Button asChild size="sm" variant="outline">
                        <Link href={page.prev_page_url} preserveScroll>
                            {t('common.previous')}
                        </Link>
                    </Button>
                ) : (
                    <Button size="sm" variant="outline" disabled>
                        {t('common.previous')}
                    </Button>
                )}
                {page.next_page_url ? (
                    <Button asChild size="sm" variant="outline">
                        <Link href={page.next_page_url} preserveScroll>
                            {t('common.next')}
                        </Link>
                    </Button>
                ) : (
                    <Button size="sm" variant="outline" disabled>
                        {t('common.next')}
                    </Button>
                )}
            </div>
        </div>
    );
}

function LinkedDevices({ source }: { source: InventorySource }) {
    const { t } = useI18n();
    const [page, setPage] = useState<{
        data: NonNullable<InventorySource['linked_devices']>;
        current_page: number;
        last_page: number;
    } | null>(null);
    const [loading, setLoading] = useState(false);
    const [failed, setFailed] = useState(false);
    const count = source.linked_count ?? source.linked_devices?.length ?? 0;
    const items = page?.data ?? source.linked_devices ?? [];

    if (count === 0) {
        return null;
    }

    const load = async (number: number) => {
        setLoading(true);
        setFailed(false);

        try {
            const response = await fetch(
                `/integrations/inventory/${source.id}/links?page=${number}`,
                { headers: { Accept: 'application/json' } },
            );

            if (!response.ok) {
                throw new Error('links_unavailable');
            }

            setPage(await response.json());
        } catch {
            setFailed(true);
        } finally {
            setLoading(false);
        }
    };

    return (
        <div className="mb-4 space-y-2 text-xs text-muted-foreground">
            <p>{t('integrations.linked_count', { count })}</p>
            <ul className="list-inside list-disc">
                {items.map((device) => (
                    <li key={device.id}>
                        {device.name} · {device.matched_ip}
                    </li>
                ))}
            </ul>
            {failed && (
                <p role="alert" className="text-destructive">
                    {t('integrations.links_failed')}
                </p>
            )}
            {!page && count > items.length && (
                <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={loading}
                    onClick={() => void load(1)}
                >
                    {loading && <Spinner />}
                    {t('integrations.view_links')}
                </Button>
            )}
            {page && (
                <div className="flex flex-wrap items-center gap-2">
                    <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        disabled={loading || page.current_page <= 1}
                        onClick={() => void load(page.current_page - 1)}
                    >
                        {t('common.previous')}
                    </Button>
                    <span>
                        {t('common.page_of', {
                            current: page.current_page,
                            total: page.last_page,
                        })}
                    </span>
                    <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        disabled={
                            loading || page.current_page >= page.last_page
                        }
                        onClick={() => void load(page.current_page + 1)}
                    >
                        {t('common.next')}
                    </Button>
                </div>
            )}
        </div>
    );
}
