import { useId } from 'react';
import { FormField, NativeSelect } from '@/components/admin-form';
import { useI18n } from '@/i18n';

type Choice = { id: number; name: string };

/** A text field with browser suggestions, used for catalog values that also accept free text. */
export function SuggestedField({
    suggestions,
    ...props
}: React.ComponentProps<typeof FormField> & {
    suggestions: Array<{ value: string; label?: string | null }>;
}) {
    const listId = useId();

    return (
        <>
            <FormField {...props} list={listId} />
            <datalist id={listId}>
                {suggestions.map((item, index) => (
                    <option key={`${index}-${item.value}`} value={item.value}>
                        {item.label ?? undefined}
                    </option>
                ))}
            </datalist>
        </>
    );
}

/** Telnet is offered only while the feature is enabled, or to keep a device that already uses it. */
export function TransportSelect({
    value,
    telnetEnabled,
}: {
    value?: string;
    telnetEnabled: boolean;
}) {
    const { t } = useI18n();

    return (
        <NativeSelect
            label={t('devices.transport')}
            name="transport"
            defaultValue={value}
            options={[
                ['ssh', 'SSH'],
                ...(telnetEnabled || value === 'telnet'
                    ? ([['telnet', 'Telnet']] as Array<[string, string]>)
                    : []),
            ]}
        />
    );
}

const choices = (items: Choice[]): Array<[string, string]> =>
    items.map((item) => [String(item.id), item.name]);

const selected = (id: number | null | undefined): string =>
    id ? String(id) : '';

/** Credential profile, group and site. `pairClassName` lays out the group and site pair. */
export function DeviceAssignmentFields({
    options,
    device,
    credentialLabel,
    pairClassName = 'grid grid-cols-2 gap-3',
}: {
    options: { credentials: Choice[]; groups: Choice[]; sites: Choice[] };
    device?: {
        credential_profile_id: number | null;
        device_group_id: number | null;
        site_id: number | null;
    };
    credentialLabel: string;
    pairClassName?: string;
}) {
    const { t } = useI18n();

    return (
        <>
            <NativeSelect
                label={credentialLabel}
                name="credential_profile_id"
                defaultValue={selected(device?.credential_profile_id)}
                empty={t('devices.no_profile')}
                options={choices(options.credentials)}
            />
            <div className={pairClassName}>
                <NativeSelect
                    label={t('devices.group')}
                    name="device_group_id"
                    defaultValue={selected(device?.device_group_id)}
                    empty="default"
                    options={choices(options.groups)}
                />
                <NativeSelect
                    label={t('devices.site')}
                    name="site_id"
                    defaultValue={selected(device?.site_id)}
                    empty={t('devices.no_site')}
                    options={choices(options.sites)}
                />
            </div>
        </>
    );
}
