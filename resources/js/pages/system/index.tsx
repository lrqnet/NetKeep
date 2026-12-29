import { Form, Head, router, usePage } from '@inertiajs/react';
import {
    Building2,
    Clock3,
    Globe2,
    HardDrive,
    Save,
    ShieldAlert,
    TriangleAlert,
} from 'lucide-react';
import { useState } from 'react';
import { FormField, NativeSelect } from '@/components/admin-form';
import {
    RiskCard,
    concurrencyRisk,
    highestRisk,
    intervalRisk,
    riskPanelStyles,
    timeoutRisk,
} from '@/components/collection-risk';
import { CapacitySummary } from '@/components/collection-coverage';
import type { CollectionCapacity } from '@/components/collection-coverage';
import { PageHeader } from '@/components/page-header';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Label } from '@/components/ui/label';
import { Spinner } from '@/components/ui/spinner';
import { useI18n } from '@/i18n';

type Organization = {
    name: string;
    locale: string;
    timezone: string;
    domain: string | null;
    api_addresses: string[] | null;
    canonical_url: string | null;
    logo_path: string | null;
    settings: {
        dangerous_features?: { http_ip_api?: { source_cidrs?: string[] } };
        default_backup_interval?: number;
        default_timeout?: number;
        full_backup_retention_days?: number;
        collection_concurrency?: number;
    } | null;
};

export default function SystemSettings({
    organization,
    timezones,
    collectionCapacity,
    dangerousFeatures,
}: {
    organization: Organization;
    timezones: string[];
    collectionCapacity: CollectionCapacity;
    dangerousFeatures: Record<string, boolean>;
}) {
    const { t } = useI18n();
    const { auth, availableLocales } = usePage().props;
    const [cidrs, setCidrs] = useState(
        organization.settings?.dangerous_features?.http_ip_api?.source_cidrs?.join(
            ', ',
        ) ?? '',
    );
    const [cidrError, setCidrError] = useState('');
    const [interval, setIntervalValue] = useState(
        organization.settings?.default_backup_interval ?? 3600,
    );
    const [timeout, setTimeoutValue] = useState(
        organization.settings?.default_timeout ?? 20,
    );
    const [concurrency, setConcurrency] = useState(
        organization.settings?.collection_concurrency ?? 5,
    );
    const collectionRiskStyle =
        riskPanelStyles[
            highestRisk([
                intervalRisk(interval),
                timeoutRisk(timeout),
                concurrencyRisk(concurrency),
            ])
        ];

    return (
        <>
            <Head title={t('system.title')} />
            <div className="flex flex-1 flex-col gap-6 p-4 md:p-6">
                <PageHeader
                    eyebrow={t('common.administration')}
                    title={t('system.heading')}
                    description={t('system.description')}
                />
                <Card className={collectionRiskStyle.container}>
                    <CardHeader>
                        <CardTitle
                            className={`flex items-center gap-2 text-base ${collectionRiskStyle.title}`}
                        >
                            <ShieldAlert className="size-5" />
                            {t('system.collection_security')}
                        </CardTitle>
                    </CardHeader>
                    <CardContent className="space-y-3 text-sm leading-6">
                        <p>{t('system.collection_security_description')}</p>
                        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                            <RiskCard
                                label={t('system.default_interval')}
                                level={intervalRisk(interval)}
                            />
                            <RiskCard
                                label={t('system.default_timeout')}
                                level={timeoutRisk(timeout)}
                            />
                            <RiskCard
                                label={t('system.collection_concurrency')}
                                level={concurrencyRisk(concurrency)}
                            />
                        </div>
                        <CapacitySummary
                            capacity={collectionCapacity}
                            concurrency={concurrency}
                            timeout={timeout}
                            interval={interval}
                        />
                    </CardContent>
                </Card>
                <Form
                    action="/system"
                    method="put"
                    encType="multipart/form-data"
                    options={{ preserveScroll: true }}
                    className="grid grid-cols-1 items-start gap-6 xl:grid-cols-2"
                >
                    {({ processing, errors }) => (
                        <>
                            <Card>
                                <CardHeader>
                                    <CardTitle className="flex items-center gap-2 text-base">
                                        <Building2 className="size-4 text-emerald-600" />
                                        {t('system.organization_access')}
                                    </CardTitle>
                                </CardHeader>
                                <CardContent className="space-y-4">
                                    <FormField
                                        label={t('common.name')}
                                        name="name"
                                        defaultValue={organization.name}
                                        error={errors.name}
                                        required
                                    />
                                    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                                        <NativeSelect
                                            label={t('system.default_language')}
                                            name="locale"
                                            defaultValue={organization.locale}
                                            options={availableLocales.map(
                                                (locale): [string, string] => [
                                                    locale.value,
                                                    locale.label,
                                                ],
                                            )}
                                        />
                                        <div className="space-y-1.5">
                                            <Label htmlFor="timezone">
                                                {t('system.timezone')}
                                            </Label>
                                            <select
                                                id="timezone"
                                                name="timezone"
                                                defaultValue={
                                                    organization.timezone
                                                }
                                                className="h-9 w-full rounded-md border bg-background px-3 text-sm"
                                            >
                                                {timezones.map((timezone) => (
                                                    <option
                                                        key={timezone}
                                                        value={timezone}
                                                    >
                                                        {timezone}
                                                    </option>
                                                ))}
                                            </select>
                                        </div>
                                    </div>
                                    <FormField
                                        label={t('system.https_domain')}
                                        name="domain"
                                        defaultValue={organization.domain ?? ''}
                                        placeholder={t(
                                            'common.domain_placeholder',
                                        )}
                                        error={errors.domain}
                                    />
                                    <FormField
                                        label={t('system.canonical_url')}
                                        name="canonical_url"
                                        type="url"
                                        defaultValue={
                                            organization.canonical_url ?? ''
                                        }
                                        placeholder="https://netkeep.example.com"
                                        error={errors.canonical_url}
                                    />
                                    <p className="flex gap-2 text-xs leading-5 text-muted-foreground">
                                        <Globe2 className="mt-0.5 size-4 shrink-0" />
                                        {t('system.domain_hint')}
                                    </p>
                                    <FormField
                                        label={t('system.api_addresses')}
                                        name="api_addresses"
                                        defaultValue={
                                            organization.api_addresses?.join(
                                                ', ',
                                            ) ?? ''
                                        }
                                        error={
                                            errors.api_addresses ??
                                            Object.entries(errors).find(
                                                ([key]) =>
                                                    key.startsWith(
                                                        'api_addresses.',
                                                    ),
                                            )?.[1]
                                        }
                                    />
                                    <p className="text-xs leading-5 text-muted-foreground">
                                        {t('system.api_addresses_help')}{' '}
                                        <a
                                            className="underline"
                                            href="/system/root-ca"
                                            download
                                        >
                                            {t('system.download_ca')}
                                        </a>
                                    </p>
                                    <FormField
                                        label={t('system.new_logo')}
                                        name="logo"
                                        type="file"
                                        accept="image/png,image/jpeg,image/webp"
                                        error={errors.logo}
                                    />
                                    {organization.logo_path && (
                                        <label className="flex items-center gap-2 text-sm">
                                            <input
                                                type="hidden"
                                                name="remove_logo"
                                                value="0"
                                            />
                                            <input
                                                type="checkbox"
                                                name="remove_logo"
                                                value="1"
                                            />
                                            {t('system.remove_logo')}
                                        </label>
                                    )}
                                </CardContent>
                            </Card>
                            <Card>
                                <CardHeader>
                                    <CardTitle className="flex items-center gap-2 text-base">
                                        <Clock3 className="size-4 text-emerald-600" />
                                        {t('system.defaults_retention')}
                                    </CardTitle>
                                </CardHeader>
                                <CardContent className="space-y-4">
                                    <FormField
                                        label={t('system.default_interval')}
                                        name="default_backup_interval"
                                        type="number"
                                        min={300}
                                        max={604800}
                                        defaultValue={interval}
                                        onChange={(event) =>
                                            setIntervalValue(
                                                Number(event.target.value),
                                            )
                                        }
                                        required
                                    />
                                    <FormField
                                        label={t('system.default_timeout')}
                                        name="default_timeout"
                                        type="number"
                                        min={5}
                                        max={300}
                                        defaultValue={timeout}
                                        onChange={(event) =>
                                            setTimeoutValue(
                                                Number(event.target.value),
                                            )
                                        }
                                        required
                                    />
                                    <FormField
                                        label={t(
                                            'system.collection_concurrency',
                                        )}
                                        name="collection_concurrency"
                                        type="number"
                                        min={1}
                                        max={20}
                                        defaultValue={concurrency}
                                        onChange={(event) =>
                                            setConcurrency(
                                                Number(event.target.value),
                                            )
                                        }
                                        required
                                    />
                                    {concurrency > 10 && (
                                        <FormField
                                            label={t(
                                                'system.high_concurrency_confirmation',
                                            )}
                                            name="high_concurrency_confirmation"
                                            required
                                            placeholder="HIGH CONCURRENCY"
                                            error={
                                                errors.high_concurrency_confirmation
                                            }
                                        />
                                    )}
                                    <FormField
                                        label={t('system.retention_days')}
                                        name="full_backup_retention_days"
                                        type="number"
                                        min={0}
                                        max={3650}
                                        defaultValue={
                                            organization.settings
                                                ?.full_backup_retention_days ??
                                            0
                                        }
                                        required
                                    />
                                    <p className="flex gap-2 rounded-lg border bg-muted/30 p-3 text-xs leading-5 text-muted-foreground">
                                        <HardDrive className="mt-0.5 size-4 shrink-0" />
                                        {t('system.retention_hint')}
                                    </p>
                                    <Button
                                        className="w-full"
                                        disabled={processing}
                                    >
                                        {processing ? <Spinner /> : <Save />}
                                        {t('system.save')}
                                    </Button>
                                </CardContent>
                            </Card>
                        </>
                    )}
                </Form>
                {auth.user.role === 'owner' && (
                    <Card className="border-red-500/50">
                        <CardHeader>
                            <CardTitle className="flex items-center gap-2 text-base text-red-700 dark:text-red-300">
                                <TriangleAlert className="size-5" />
                                {t('system.dangerous_features')}
                            </CardTitle>
                        </CardHeader>
                        <CardContent className="space-y-4">
                            <p className="text-sm leading-6 text-muted-foreground">
                                {t('system.dangerous_features_description')}
                            </p>
                            <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
                                {Object.entries(dangerousFeatures).map(
                                    ([feature, enabled]) => (
                                        <div
                                            key={feature}
                                            className="flex flex-wrap items-center justify-between gap-4 rounded-lg border p-4"
                                        >
                                            <div className="min-w-0">
                                                <p className="text-sm font-medium">
                                                    {t(
                                                        `system.dangerous.${feature}` as Parameters<
                                                            typeof t
                                                        >[0],
                                                    )}
                                                </p>
                                                <p className="mt-1 text-xs text-muted-foreground">
                                                    {enabled
                                                        ? t(
                                                              'system.dangerous_enabled',
                                                          )
                                                        : t(
                                                              'system.safe_disabled',
                                                          )}
                                                </p>
                                            </div>
                                            {feature === 'http_ip_api' && (
                                                <FormField
                                                    label={t(
                                                        'system.source_cidrs',
                                                    )}
                                                    name="source_cidrs"
                                                    value={cidrs}
                                                    disabled={enabled}
                                                    onChange={(event) =>
                                                        setCidrs(
                                                            event.target.value,
                                                        )
                                                    }
                                                    error={cidrError}
                                                />
                                            )}
                                            <Button
                                                type="button"
                                                variant={
                                                    enabled
                                                        ? 'outline'
                                                        : 'destructive-outline'
                                                }
                                                size="sm"
                                                onClick={() => {
                                                    const confirmation = enabled
                                                        ? ''
                                                        : window.prompt(
                                                              t(
                                                                  'system.dangerous_confirmation',
                                                                  { feature },
                                                              ),
                                                          );

                                                    if (
                                                        !enabled &&
                                                        confirmation !==
                                                            `ENABLE ${feature}`
                                                    ) {
                                                        return;
                                                    }

                                                    router.patch(
                                                        `/system/dangerous-features/${feature}`,
                                                        {
                                                            enabled: !enabled,
                                                            confirmation,
                                                            ...(feature ===
                                                                'http_ip_api' &&
                                                            !enabled
                                                                ? {
                                                                      source_cidrs:
                                                                          cidrs
                                                                              .split(
                                                                                  /[\s,]+/,
                                                                              )
                                                                              .filter(
                                                                                  Boolean,
                                                                              ),
                                                                  }
                                                                : {}),
                                                        },
                                                        {
                                                            preserveScroll: true,
                                                            onError: (errors) =>
                                                                setCidrError(
                                                                    Object.values(
                                                                        errors,
                                                                    )[0] ?? '',
                                                                ),
                                                            onSuccess: () =>
                                                                setCidrError(
                                                                    '',
                                                                ),
                                                        },
                                                    );
                                                }}
                                            >
                                                {enabled
                                                    ? t('common.disable')
                                                    : t('common.enable')}
                                            </Button>
                                        </div>
                                    ),
                                )}
                            </div>
                        </CardContent>
                    </Card>
                )}
            </div>
        </>
    );
}
