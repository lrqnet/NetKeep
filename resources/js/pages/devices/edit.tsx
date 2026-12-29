import { Form, Head, Link } from '@inertiajs/react';
import {
    AlertTriangle,
    ArrowLeft,
    Save,
    ShieldCheck,
    ShieldX,
} from 'lucide-react';
import { useState } from 'react';
import {
    DeviceAssignmentFields,
    SuggestedField,
    TransportSelect,
} from '@/components/device-fields';
import { FormField } from '@/components/admin-form';
import {
    highestRisk,
    intervalRisk,
    riskPanelStyles,
    timeoutRisk,
} from '@/components/collection-risk';
import { DeviceCollectionHistory } from '@/components/device-collection-history';
import { PageHeader } from '@/components/page-header';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Spinner } from '@/components/ui/spinner';
import { useI18n } from '@/i18n';
import { PanosLabProbe } from './panos-lab-probe';

type Option = { id: number; name: string };
type DeviceTab = 'configuration' | 'collections';
type Device = {
    id: number;
    name: string;
    hostname: string | null;
    ip_address: string;
    port: number;
    transport: string;
    manufacturer: string | null;
    hardware_model: string | null;
    oxidized_model: string;
    site_id: number | null;
    device_group_id: number | null;
    credential_profile_id: number | null;
    username_override: string | null;
    backup_interval: number;
    timeout: number;
    enabled: boolean;
    remove_secrets: boolean | null;
    tags: string[];
    has_password_override: boolean;
    has_enable_secret_override: boolean;
    approval_status: string;
    approved_at: string | null;
    ssh_host_key_fingerprint: string | null;
};

export default function EditDevice({
    device,
    options,
    canManage,
    canApprove,
    panosLabAvailable,
    panosLabReady,
    initialTab,
}: {
    device: Device;
    options: {
        groups: Option[];
        sites: Option[];
        credentials: Option[];
        tags: Option[];
        manufacturers: Option[];
        hardwareModels: Option[];
        oxidizedModels: string[];
        telnetEnabled: boolean;
    };
    canManage: boolean;
    canApprove: boolean;
    panosLabAvailable: boolean;
    panosLabReady: boolean;
    initialTab: DeviceTab;
}) {
    const { t } = useI18n();
    const [interval, setIntervalValue] = useState(device.backup_interval);
    const [timeout, setTimeoutValue] = useState(device.timeout);
    const [activeTab, setActiveTab] = useState<DeviceTab>(initialTab);
    const intervalLevel = intervalRisk(interval);
    const timeoutLevel = timeoutRisk(timeout);
    const riskStyle =
        riskPanelStyles[highestRisk([intervalLevel, timeoutLevel])];
    const selectTab = (tab: DeviceTab): void => {
        setActiveTab(tab);
        const url = new URL(window.location.href);

        if (tab === 'collections') {
            url.searchParams.set('tab', tab);
        } else {
            url.searchParams.delete('tab');
        }

        window.history.replaceState(window.history.state, '', url);
    };
    const navigateTabs = (event: React.KeyboardEvent<HTMLDivElement>): void => {
        if (!['ArrowLeft', 'ArrowRight'].includes(event.key)) {
            return;
        }

        event.preventDefault();
        const next =
            activeTab === 'configuration' ? 'collections' : 'configuration';
        selectTab(next);
        requestAnimationFrame(() =>
            document.getElementById(`device-${next}-tab`)?.focus(),
        );
    };

    return (
        <>
            <Head title={t('devices.edit_title', { name: device.name })} />
            <div className="flex flex-1 flex-col gap-6 p-4 md:p-6">
                <PageHeader
                    eyebrow={t('devices.inventory')}
                    title={t('devices.edit_title', { name: device.name })}
                    description={t('devices.edit_description')}
                    actions={
                        <Button variant="outline" asChild>
                            <Link href="/devices">
                                <ArrowLeft /> {t('devices.back')}
                            </Link>
                        </Button>
                    }
                />
                <div
                    className="mx-auto flex w-full max-w-6xl gap-2 border-b"
                    role="tablist"
                    aria-label={t('devices.sections')}
                    onKeyDown={navigateTabs}
                >
                    <Button
                        id="device-configuration-tab"
                        variant="ghost"
                        role="tab"
                        aria-controls="device-configuration-panel"
                        aria-selected={activeTab === 'configuration'}
                        tabIndex={activeTab === 'configuration' ? 0 : -1}
                        className={
                            activeTab === 'configuration'
                                ? 'border-b-2 border-primary'
                                : ''
                        }
                        onClick={() => selectTab('configuration')}
                    >
                        {t('devices.configuration_tab')}
                    </Button>
                    <Button
                        id="device-collections-tab"
                        variant="ghost"
                        role="tab"
                        aria-controls="device-collections-panel"
                        aria-selected={activeTab === 'collections'}
                        tabIndex={activeTab === 'collections' ? 0 : -1}
                        className={
                            activeTab === 'collections'
                                ? 'border-b-2 border-primary'
                                : ''
                        }
                        onClick={() => selectTab('collections')}
                    >
                        {t('devices.collections_tab')}
                    </Button>
                </div>
                {activeTab === 'configuration' ? (
                    <div
                        id="device-configuration-panel"
                        role="tabpanel"
                        aria-labelledby="device-configuration-tab"
                        className="space-y-6"
                    >
                        <Card
                            className={`mx-auto w-full max-w-4xl ${riskStyle.container}`}
                        >
                            <CardContent className="flex flex-col gap-4 py-5 lg:flex-row lg:items-center lg:justify-between">
                                <div className="min-w-0">
                                    <p
                                        className={`flex items-center gap-2 font-medium ${riskStyle.title}`}
                                    >
                                        <AlertTriangle className="size-4" />
                                        {t('devices.collection_risk_title')}
                                    </p>
                                    <p className="mt-1 text-sm leading-6 text-foreground/80">
                                        {t(
                                            'devices.collection_risk_description',
                                        )}
                                    </p>
                                    <div className="mt-3 flex flex-wrap gap-2">
                                        <Badge variant="outline">
                                            {t('devices.backup_interval')}:{' '}
                                            {t(
                                                `risk.${intervalLevel}` as Parameters<
                                                    typeof t
                                                >[0],
                                            )}
                                        </Badge>
                                        <Badge variant="outline">
                                            {t('devices.timeout')}:{' '}
                                            {t(
                                                `risk.${timeoutLevel}` as Parameters<
                                                    typeof t
                                                >[0],
                                            )}
                                        </Badge>
                                        <Badge variant="outline">
                                            {t(
                                                `approval.${device.approval_status}` as Parameters<
                                                    typeof t
                                                >[0],
                                            )}
                                        </Badge>
                                    </div>
                                    {device.ssh_host_key_fingerprint && (
                                        <p className="mt-3 font-mono text-xs break-all text-muted-foreground">
                                            SSH{' '}
                                            {device.ssh_host_key_fingerprint}
                                        </p>
                                    )}
                                </div>
                                {canApprove && (
                                    <Form
                                        action={
                                            device.approval_status ===
                                            'approved'
                                                ? `/devices/${device.id}/revoke-approval`
                                                : `/devices/${device.id}/approve`
                                        }
                                        method="post"
                                        className="shrink-0"
                                    >
                                        {({ processing }) => (
                                            <Button
                                                variant={
                                                    device.approval_status ===
                                                    'approved'
                                                        ? 'outline'
                                                        : 'destructive'
                                                }
                                                disabled={processing}
                                            >
                                                {processing ? (
                                                    <Spinner />
                                                ) : device.approval_status ===
                                                  'approved' ? (
                                                    <ShieldX />
                                                ) : (
                                                    <ShieldCheck />
                                                )}
                                                {device.approval_status ===
                                                'approved'
                                                    ? t(
                                                          'devices.revoke_approval',
                                                      )
                                                    : t('devices.approve')}
                                            </Button>
                                        )}
                                    </Form>
                                )}
                            </CardContent>
                        </Card>
                        {panosLabAvailable && canApprove && (
                            <PanosLabProbe
                                deviceId={device.id}
                                address={device.ip_address}
                                ready={panosLabReady}
                            />
                        )}
                        {!canManage ? (
                            <Card>
                                <CardContent className="py-8 text-sm text-muted-foreground">
                                    {t('devices.forbidden')}
                                </CardContent>
                            </Card>
                        ) : (
                            <Card className="mx-auto w-full max-w-4xl">
                                <CardHeader>
                                    <CardTitle>{t('devices.data')}</CardTitle>
                                </CardHeader>
                                <CardContent>
                                    <Form
                                        action={`/devices/${device.id}`}
                                        method="put"
                                        className="grid grid-cols-1 gap-5 md:grid-cols-2"
                                    >
                                        {({ processing, errors }) => (
                                            <>
                                                <FormField
                                                    label={t('common.name')}
                                                    name="name"
                                                    defaultValue={device.name}
                                                    error={errors.name}
                                                    required
                                                />
                                                <FormField
                                                    label={t(
                                                        'devices.hostname',
                                                    )}
                                                    name="hostname"
                                                    defaultValue={
                                                        device.hostname ?? ''
                                                    }
                                                    error={errors.hostname}
                                                />
                                                <FormField
                                                    label={t(
                                                        'devices.ip_address',
                                                    )}
                                                    name="ip_address"
                                                    defaultValue={
                                                        device.ip_address
                                                    }
                                                    error={errors.ip_address}
                                                    required
                                                />
                                                <div className="grid grid-cols-2 gap-3">
                                                    <FormField
                                                        label={t(
                                                            'devices.port',
                                                        )}
                                                        name="port"
                                                        type="number"
                                                        defaultValue={
                                                            device.port
                                                        }
                                                        error={errors.port}
                                                        required
                                                    />
                                                    <TransportSelect
                                                        value={device.transport}
                                                        telnetEnabled={
                                                            options.telnetEnabled
                                                        }
                                                    />
                                                </div>
                                                <SuggestedField
                                                    label={t(
                                                        'devices.manufacturer',
                                                    )}
                                                    name="manufacturer"
                                                    defaultValue={
                                                        device.manufacturer ??
                                                        ''
                                                    }
                                                    suggestions={options.manufacturers.map(
                                                        (item) => ({
                                                            value: item.name,
                                                        }),
                                                    )}
                                                />
                                                <SuggestedField
                                                    label={t(
                                                        'devices.hardware_model',
                                                    )}
                                                    name="hardware_model"
                                                    defaultValue={
                                                        device.hardware_model ??
                                                        ''
                                                    }
                                                    suggestions={options.hardwareModels.map(
                                                        (item) => ({
                                                            value: item.name,
                                                        }),
                                                    )}
                                                />
                                                <SuggestedField
                                                    label={t(
                                                        'devices.oxidized_driver',
                                                    )}
                                                    name="oxidized_model"
                                                    defaultValue={
                                                        device.oxidized_model
                                                    }
                                                    error={
                                                        errors.oxidized_model
                                                    }
                                                    required
                                                    suggestions={options.oxidizedModels.map(
                                                        (value) => ({ value }),
                                                    )}
                                                />
                                                <DeviceAssignmentFields
                                                    options={options}
                                                    device={device}
                                                    credentialLabel={t(
                                                        'devices.credential_profile',
                                                    )}
                                                    pairClassName="contents"
                                                />
                                                <FormField
                                                    label={t(
                                                        'devices.specific_username',
                                                    )}
                                                    name="username_override"
                                                    defaultValue={
                                                        device.username_override ??
                                                        ''
                                                    }
                                                />
                                                <FormField
                                                    label={
                                                        device.has_password_override
                                                            ? t(
                                                                  'devices.new_specific_password',
                                                              )
                                                            : t(
                                                                  'devices.specific_password',
                                                              )
                                                    }
                                                    name="password_override"
                                                    type="password"
                                                    autoComplete="new-password"
                                                />
                                                <FormField
                                                    label={
                                                        device.has_enable_secret_override
                                                            ? t(
                                                                  'devices.new_specific_enable',
                                                              )
                                                            : t(
                                                                  'devices.specific_enable',
                                                              )
                                                    }
                                                    name="enable_secret_override"
                                                    type="password"
                                                    autoComplete="new-password"
                                                />
                                                <FormField
                                                    label={t(
                                                        'devices.backup_interval',
                                                    )}
                                                    name="backup_interval"
                                                    type="number"
                                                    min="300"
                                                    defaultValue={
                                                        device.backup_interval
                                                    }
                                                    onChange={(event) =>
                                                        setIntervalValue(
                                                            Number(
                                                                event.target
                                                                    .value,
                                                            ),
                                                        )
                                                    }
                                                    required
                                                />
                                                <FormField
                                                    label={t('devices.timeout')}
                                                    name="timeout"
                                                    type="number"
                                                    min="5"
                                                    defaultValue={
                                                        device.timeout
                                                    }
                                                    onChange={(event) =>
                                                        setTimeoutValue(
                                                            Number(
                                                                event.target
                                                                    .value,
                                                            ),
                                                        )
                                                    }
                                                    required
                                                />
                                                <FormField
                                                    label={t(
                                                        'devices.comma_tags',
                                                    )}
                                                    name="tag_list"
                                                    defaultValue={device.tags.join(
                                                        ', ',
                                                    )}
                                                />
                                                <div className="space-y-3 rounded-md border p-4 md:col-span-2">
                                                    <input
                                                        type="hidden"
                                                        name="enabled"
                                                        value="0"
                                                    />
                                                    <p className="text-sm text-muted-foreground">
                                                        {t(
                                                            'devices.activation_by_approval',
                                                        )}
                                                    </p>
                                                    <label className="flex items-center gap-2 text-sm">
                                                        <input
                                                            type="hidden"
                                                            name="remove_secrets"
                                                            value="0"
                                                        />
                                                        <input
                                                            type="checkbox"
                                                            name="remove_secrets"
                                                            value="1"
                                                            defaultChecked={
                                                                device.remove_secrets ===
                                                                true
                                                            }
                                                        />
                                                        {t(
                                                            'devices.remove_secrets',
                                                        )}
                                                    </label>
                                                </div>
                                                <Button
                                                    className="md:col-span-2"
                                                    disabled={processing}
                                                >
                                                    {processing ? (
                                                        <Spinner />
                                                    ) : (
                                                        <Save />
                                                    )}
                                                    {t('devices.save')}
                                                </Button>
                                            </>
                                        )}
                                    </Form>
                                </CardContent>
                            </Card>
                        )}
                    </div>
                ) : (
                    <div
                        id="device-collections-panel"
                        role="tabpanel"
                        aria-labelledby="device-collections-tab"
                    >
                        <DeviceCollectionHistory
                            deviceId={device.id}
                            canDiagnose={canApprove}
                        />
                    </div>
                )}
            </div>
        </>
    );
}
