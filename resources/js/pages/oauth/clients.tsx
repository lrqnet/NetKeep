import { Head, useForm, router } from '@inertiajs/react';
import { PageHeader } from '@/components/page-header';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
    Dialog,
    DialogContent,
    DialogTitle,
    DialogDescription,
    DialogFooter,
    DialogTrigger,
    DialogClose,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import InputError from '@/components/input-error';
import { Label } from '@/components/ui/label';
import { useClipboard } from '@/hooks/use-clipboard';
import { useI18n } from '@/i18n';
type Client = {
    id: string;
    name: string;
    redirectUris: string[];
    registration: 'panel' | 'dynamic';
    status: 'pending' | 'approved' | 'revoked';
    activeTokens: number;
    lastIssuedAt: string | null;
};
type Props = {
    clients: Client[];
    dynamicRegistration: boolean;
    endpoints: { mcp: string; metadata: string };
};
const statuses = {
    pending: 'oauth.pending',
    approved: 'oauth.approved',
    revoked: 'oauth.revoked',
} as const;
function Access({ client }: { client: Client }) {
    const { t } = useI18n();
    const form = useForm({});
    const url = '/mcp-clients/' + client.id;

    if (client.status !== 'approved') {
        return (
            <Button
                size="sm"
                disabled={form.processing}
                onClick={() =>
                    form.post(url + '/approve', { preserveScroll: true })
                }
            >
                {t('api.approve')}
            </Button>
        );
    }

    return (
        <Dialog>
            <DialogTrigger asChild>
                <Button size="sm" variant="outline">
                    {t('oauth.revoke')}
                </Button>
            </DialogTrigger>
            <DialogContent>
                <DialogTitle className="wrap-anywhere">
                    {t('oauth.revoke')} — {client.name}
                </DialogTitle>
                <DialogDescription>{t('oauth.warning')}</DialogDescription>
                <DialogFooter>
                    <DialogClose asChild>
                        <Button variant="outline">{t('common.cancel')}</Button>
                    </DialogClose>
                    <Button
                        variant="destructive"
                        disabled={form.processing}
                        onClick={() =>
                            form.post(url + '/revoke', { preserveScroll: true })
                        }
                    >
                        {t('oauth.revoke')}
                    </Button>
                </DialogFooter>
            </DialogContent>
        </Dialog>
    );
}
export default function Clients({
    clients,
    dynamicRegistration,
    endpoints,
}: Props) {
    const { t, formatDateTime } = useI18n();
    const [copied, copy] = useClipboard();
    const form = useForm({ name: '', redirect_uris: '' });

    return (
        <div className="min-w-0 space-y-6 p-4 text-sm md:p-6">
            <Head title={t('oauth.clients')} />
            <PageHeader title={t('oauth.clients')} />
            <div className="grid gap-4 xl:grid-cols-2">
                <section className="min-w-0 space-y-5 rounded-xl border p-5">
                    {(['mcp', 'metadata'] as const).map((key) => (
                        <div key={key}>
                            <h2 className="font-medium">
                                {t(
                                    key === 'mcp'
                                        ? 'oauth.mcp'
                                        : 'oauth.metadata',
                                )}
                            </h2>
                            <div className="mt-1 flex items-center justify-between gap-2">
                                <code className="text-xs wrap-anywhere">
                                    {endpoints[key]}
                                </code>
                                <Button
                                    size="sm"
                                    variant="outline"
                                    onClick={() => copy(endpoints[key])}
                                >
                                    {t(
                                        copied === endpoints[key]
                                            ? 'api.copied'
                                            : 'api.copy',
                                    )}
                                </Button>
                            </div>
                        </div>
                    ))}
                    <label className="flex items-start gap-3 border-t pt-4">
                        <input
                            type="checkbox"
                            role="switch"
                            checked={dynamicRegistration}
                            onChange={(e) =>
                                router.put(
                                    '/mcp-clients/registration',
                                    { enabled: e.target.checked },
                                    { preserveScroll: true },
                                )
                            }
                            className="mt-1 h-5 w-9 shrink-0 cursor-pointer appearance-none rounded-full bg-muted-foreground p-0.5 transition after:block after:size-4 after:rounded-full after:bg-white checked:bg-primary checked:after:translate-x-4"
                        />
                        <span>
                            {t('oauth.allow')}
                            <span className="mt-1 block text-muted-foreground">
                                {t('oauth.blocked')}
                            </span>
                        </span>
                    </label>
                </section>
                <form
                    className="grid gap-3 rounded-xl border p-5"
                    onSubmit={(e) => {
                        e.preventDefault();
                        form.transform((data) => ({
                            ...data,
                            redirect_uris: data.redirect_uris
                                .split('\n')
                                .map((uri) => uri.trim())
                                .filter(Boolean),
                        }));
                        form.post('/mcp-clients', {
                            preserveScroll: true,
                            onSuccess: () => form.reset(),
                        });
                    }}
                >
                    <Label htmlFor="name">{t('common.name')}</Label>
                    <Input
                        id="name"
                        required
                        maxLength={100}
                        value={form.data.name}
                        onChange={(e) => form.setData('name', e.target.value)}
                    />
                    <Label htmlFor="uris">{t('oauth.uris')}</Label>
                    <textarea
                        id="uris"
                        required
                        className="rounded-md border border-input bg-transparent p-2"
                        value={form.data.redirect_uris}
                        onChange={(e) =>
                            form.setData('redirect_uris', e.target.value)
                        }
                    />
                    <p className="text-xs text-muted-foreground">
                        {t('oauth.help')}
                    </p>
                    {Object.entries(form.errors).map(([key, message]) => (
                        <InputError key={key} message={message} />
                    ))}
                    <Button
                        disabled={form.processing}
                        className="justify-self-start"
                    >
                        {t('oauth.add')}
                    </Button>
                </form>
            </div>
            {!clients.length ? (
                <p>{t('oauth.empty')}</p>
            ) : (
                <table className="block w-full text-left md:table md:table-fixed">
                    <thead className="hidden md:table-header-group">
                        <tr>
                            {(
                                [
                                    'common.name',
                                    'oauth.status',
                                    'oauth.tokens',
                                    'oauth.issued',
                                ] as const
                            ).map((key) => (
                                <th key={key} className="p-3">
                                    {t(key)}
                                </th>
                            ))}
                            <th />
                        </tr>
                    </thead>
                    <tbody className="block md:table-row-group">
                        {clients.map((client) => (
                            <tr
                                key={client.id}
                                className="block border-t wrap-anywhere md:table-row"
                            >
                                <td className="block p-3 md:table-cell">
                                    <strong>{client.name}</strong>
                                    <code className="block text-xs select-all">
                                        {client.id}
                                    </code>
                                    {client.redirectUris.map((uri, i) => (
                                        <div
                                            key={i}
                                            className="text-xs text-muted-foreground"
                                        >
                                            {uri}
                                        </div>
                                    ))}
                                </td>
                                <td className="block p-3 md:table-cell">
                                    <Badge
                                        variant={
                                            client.status === 'approved'
                                                ? 'default'
                                                : 'secondary'
                                        }
                                    >
                                        {t(statuses[client.status])}
                                    </Badge>
                                    <div>
                                        {t(
                                            client.registration === 'panel'
                                                ? 'oauth.panel'
                                                : 'oauth.dynamic',
                                        )}
                                    </div>
                                </td>
                                <td className="block p-3 md:table-cell">
                                    <span className="md:hidden">
                                        {t('oauth.tokens')}{' '}
                                    </span>
                                    {client.activeTokens}
                                </td>
                                <td className="block p-3 md:table-cell">
                                    <span className="md:hidden">
                                        {t('oauth.issued')}{' '}
                                    </span>
                                    {client.lastIssuedAt
                                        ? formatDateTime(client.lastIssuedAt)
                                        : '—'}
                                </td>
                                <td className="block p-3 md:table-cell">
                                    <Access client={client} />
                                </td>
                            </tr>
                        ))}
                    </tbody>
                </table>
            )}
        </div>
    );
}
