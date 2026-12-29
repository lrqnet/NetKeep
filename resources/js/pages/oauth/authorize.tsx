import { Head, usePage } from '@inertiajs/react';
import { Button } from '@/components/ui/button';
import { useI18n } from '@/i18n';
const labels = {
    'mcp:use': 'oauth.mcp_use',
    'status:read': 'oauth.status_read',
    'devices:read': 'oauth.devices_read',
    'devices:write': 'oauth.devices_write',
    'devices:approve': 'oauth.devices_approve',
    'collections:run': 'oauth.collections_run',
    'configurations:read': 'oauth.configurations_read',
    'configurations:review': 'oauth.configurations_review',
    'catalog:read': 'oauth.catalog_read',
    'catalog:write': 'oauth.catalog_write',
    'credentials:read': 'oauth.credentials_read',
    'credentials:write': 'oauth.credentials_write',
    'models:read': 'oauth.models_read',
    'models:write': 'oauth.models_write',
    'integrations:read': 'oauth.integrations_read',
    'integrations:write': 'oauth.integrations_write',
    'notifications:read': 'oauth.notifications_read',
    'notifications:write': 'oauth.notifications_write',
    'data-protection:read': 'oauth.data_protection_read',
    'data-protection:write': 'oauth.data_protection_write',
    'users:read': 'oauth.users_read',
    'users:write': 'oauth.users_write',
    'audit:read': 'oauth.audit_read',
    'system:read': 'oauth.system_read',
    'system:write': 'oauth.system_write',
    'updates:read': 'oauth.updates_read',
    'approvals:read': 'oauth.approvals_read',
} as const;
type Props = {
    client: { id: string; name: string; redirectUri: string };
    scopes: (keyof typeof labels)[];
    authToken: string;
    state: string | null;
    csrfToken: string;
};
export default function Authorize({
    client,
    scopes,
    authToken,
    state,
    csrfToken,
}: Props) {
    const { t } = useI18n();
    const {
        auth: { user },
    } = usePage().props;

    return (
        <form
            method="post"
            action="/oauth/authorize"
            className="space-y-5 text-sm wrap-anywhere"
        >
            <Head title={t('oauth.consent')} />
            <input type="hidden" name="_token" value={csrfToken} />
            <input type="hidden" name="state" value={state ?? ''} />
            <input type="hidden" name="auth_token" value={authToken} />
            <input type="hidden" name="client_id" value={client.id} />
            <div className="space-y-1">
                <h2 className="text-lg font-semibold">
                    <bdi>{client.name}</bdi>
                </h2>
                <p>
                    {t('oauth.redirect')}{' '}
                    <strong>{new URL(client.redirectUri).host}</strong>
                </p>
                <p>
                    {t('oauth.account')} {user.name} ({user.email})
                </p>
            </div>
            <ul className="divide-y rounded-lg border px-4">
                {scopes.map((scope) => (
                    <li key={scope} className="py-2">
                        {t(labels[scope])}
                        <code className="block text-xs text-muted-foreground">
                            {scope}
                        </code>
                    </li>
                ))}
            </ul>
            <p className="text-muted-foreground">{t('oauth.notice')}</p>
            <div className="flex justify-end gap-2">
                <Button
                    type="submit"
                    variant="outline"
                    name="_method"
                    value="DELETE"
                >
                    {t('common.cancel')}
                </Button>
                <Button type="submit">{t('oauth.authorize')}</Button>
            </div>
        </form>
    );
}
Authorize.layout = { title: 'oauth.consent' };
