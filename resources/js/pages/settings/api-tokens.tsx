import { Link, Form, Head, router, useForm, usePage } from '@inertiajs/react';
import { useEffect, useState } from 'react';
import Heading from '@/components/heading';
import InputError from '@/components/input-error';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
    Dialog,
    DialogTrigger,
    DialogContent,
    DialogHeader,
    DialogTitle,
    DialogDescription,
    DialogFooter,
    DialogClose,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { useClipboard } from '@/hooks/use-clipboard';
import { useI18n } from '@/i18n';

type Token = {
    id: number;
    name: string;
    scopes: string[];
    allowedCidrs: string[];
    expiresAt: string;
    expired: boolean;
    lastUsedAt: string | null;
    lastUsedIp: string | null;
    owner?: { name: string; email: string } | null;
};
type Props = {
    tokens: Token[];
    allTokens: Token[];
    createdToken: string | null;
    scopes: { value: string; readOnly: boolean }[];
    defaults: { expiresInDays: number; maxDays: number };
};

function TokenList({
    tokens,
    others = false,
}: {
    tokens: Token[];
    others?: boolean;
}) {
    const { t, formatDateTime } = useI18n();

    return (
        <section className="space-y-3">
            <Heading
                variant="small"
                title={t(others ? 'api.others' : 'api.mine')}
            />
            {!tokens.length && (
                <p className="text-sm text-muted-foreground">
                    {t('api.empty')}
                </p>
            )}
            {tokens.map((token) => (
                <article
                    key={token.id}
                    className="space-y-3 rounded-lg border p-4 text-sm [overflow-wrap:anywhere]"
                >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                        <h3 className="font-semibold">{token.name}</h3>
                        <Dialog>
                            <DialogTrigger asChild>
                                <Button size="sm" variant="destructive-outline">
                                    {t('api.revoke')}
                                </Button>
                            </DialogTrigger>
                            <DialogContent>
                                <DialogHeader>
                                    <DialogTitle>{t('api.revoke')}</DialogTitle>
                                    <DialogDescription className="[overflow-wrap:anywhere]">
                                        {t('api.confirm', { name: token.name })}{' '}
                                        {token.owner?.email}
                                    </DialogDescription>
                                </DialogHeader>
                                <Form
                                    action={'/settings/api-tokens/' + token.id}
                                    method="delete"
                                    options={{ preserveScroll: true }}
                                >
                                    {({ processing }) => (
                                        <DialogFooter>
                                            <DialogClose asChild>
                                                <Button
                                                    type="button"
                                                    variant="outline"
                                                >
                                                    {t('common.cancel')}
                                                </Button>
                                            </DialogClose>
                                            <Button
                                                disabled={processing}
                                                variant="destructive"
                                            >
                                                {t('api.revoke')}
                                            </Button>
                                        </DialogFooter>
                                    )}
                                </Form>
                            </DialogContent>
                        </Dialog>
                    </div>
                    {others && (
                        <p>
                            {token.owner?.name} · {token.owner?.email}
                        </p>
                    )}
                    <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-2 [&_dt]:text-muted-foreground">
                        <dt>{t('api.scopes')}</dt>
                        <dd className="font-mono text-xs">
                            {token.scopes.join(', ')}
                        </dd>
                        <dt>{t('api.networks')}</dt>
                        <dd>{token.allowedCidrs.join(', ') || t('api.any')}</dd>
                        <dt>{t('api.expires')}</dt>
                        <dd>
                            {formatDateTime(token.expiresAt)}{' '}
                            {token.expired && (
                                <Badge variant="destructive">
                                    {t('api.expired')}
                                </Badge>
                            )}
                        </dd>
                        <dt>{t('api.last')}</dt>
                        <dd>
                            {token.lastUsedAt
                                ? formatDateTime(token.lastUsedAt)
                                : t('common.never')}{' '}
                            {token.lastUsedIp}
                        </dd>
                    </dl>
                </article>
            ))}
        </section>
    );
}

function Secret({ value }: { value: string }) {
    const { t } = useI18n();
    const [copied, copy] = useClipboard();

    return (
        <div className="min-w-0 space-y-3 text-sm">
            <div className="flex gap-2">
                <Input
                    className="min-w-0 font-mono"
                    aria-label={t('api.tokens')}
                    readOnly
                    value={value}
                    onFocus={(e) => e.target.select()}
                />
                <Button variant="outline" onClick={() => void copy(value)}>
                    {t(copied === value ? 'api.copied' : 'api.copy')}
                </Button>
            </div>
            <code className="block break-all">
                {
                    'curl -H "Authorization: Bearer <token>" https://netkeep.example.test/api/v1/me'
                }
            </code>
        </div>
    );
}

export default function ApiTokens({
    tokens,
    allTokens,
    createdToken,
    scopes,
    defaults,
}: Props) {
    const { auth, netkeep } = usePage().props;
    const { t } = useI18n();
    const [secret, setSecret] = useState(createdToken);
    useEffect(() => {
        if (createdToken) {
            router.replaceProp('createdToken', null);
        }
    }, [createdToken]);
    const form = useForm({
        name: '',
        scopes: [] as string[],
        expires_in_days: String(defaults.expiresInDays),
        allowed_cidrs: '',
    });
    const { data, setData, errors } = form;
    const areas = new Map<string, { read: string[]; write: string[] }>();

    for (const { value, readOnly } of scopes) {
        const [area] = value.split(':');
        const group = areas.get(area) ?? { read: [], write: [] };
        group[readOnly ? 'read' : 'write'].push(value);
        areas.set(area, group);
    }

    function scopeOption(value: string) {
        const selected = data.scopes.includes(value);

        return (
            <label
                key={value}
                className="flex items-start gap-2 font-mono text-xs [overflow-wrap:anywhere]"
            >
                <input
                    type="checkbox"
                    checked={selected}
                    onChange={() =>
                        setData(
                            'scopes',
                            selected
                                ? data.scopes.filter((scope) => scope !== value)
                                : [...data.scopes, value],
                        )
                    }
                />
                {value}
            </label>
        );
    }

    return (
        <>
            <Head title={t('api.tokens')} />
            <div className="space-y-4">
                <Heading title={t('api.tokens')} />
                <a
                    className="text-sm underline"
                    href={netkeep.docs_url + 'api/'}
                    target="_blank"
                    rel="noreferrer"
                >
                    {t('api.docs')}
                </a>
                {['owner', 'administrator'].includes(auth.user.role) && (
                    <Link
                        href="/mcp-clients"
                        className="ms-4 text-sm underline"
                    >
                        {t('oauth.clients')}
                    </Link>
                )}
                {secret && (
                    <Dialog
                        open
                        onOpenChange={(open) => {
                            if (!open) {
                                setSecret(null);
                            }
                        }}
                    >
                        <DialogContent>
                            <DialogHeader>
                                <DialogTitle>{t('api.tokens')}</DialogTitle>
                                <DialogDescription>
                                    {t('api.once')}
                                </DialogDescription>
                            </DialogHeader>
                            <Secret value={secret} />
                            <DialogFooter>
                                <DialogClose asChild>
                                    <Button>{t('common.close')}</Button>
                                </DialogClose>
                            </DialogFooter>
                        </DialogContent>
                    </Dialog>
                )}
                <form
                    className="space-y-5"
                    onSubmit={(event) => {
                        event.preventDefault();
                        form.transform((values) => ({
                            ...values,
                            allowed_cidrs: values.allowed_cidrs
                                .split('\n')
                                .map((line) => line.trim())
                                .filter(Boolean),
                        }));
                        form.post('/settings/api-tokens', {
                            onSuccess: (page) => {
                                const value = page.props.createdToken;

                                if (typeof value === 'string') {
                                    setSecret(value);
                                    form.reset();
                                }
                            },
                        });
                    }}
                >
                    <div className="grid gap-2">
                        <Label htmlFor="name">{t('common.name')}</Label>
                        <Input
                            required
                            maxLength={100}
                            id="name"
                            value={data.name}
                            onChange={(e) => setData('name', e.target.value)}
                        />
                        <InputError message={errors.name} />
                    </div>
                    <fieldset className="space-y-3">
                        <legend className="text-sm font-medium">
                            {t('api.scopes')}
                        </legend>
                        <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            onClick={() =>
                                setData(
                                    'scopes',
                                    scopes
                                        .filter((s) => s.readOnly)
                                        .map((s) => s.value),
                                )
                            }
                        >
                            {t('api.pick')}
                        </Button>
                        <div className="grid grid-cols-2 gap-x-2 rounded-lg border p-3 text-sm">
                            <strong>{t('api.read')}</strong>
                            <strong>{t('api.write')}</strong>
                            {Array.from(areas, ([area, { read, write }]) => (
                                <div
                                    key={area}
                                    className="col-span-2 grid grid-cols-subgrid border-t py-2"
                                >
                                    <div className="min-w-0 space-y-2">
                                        {read.map(scopeOption)}
                                    </div>
                                    <div className="min-w-0 space-y-2">
                                        {write.map(scopeOption)}
                                    </div>
                                </div>
                            ))}
                        </div>
                        <InputError message={errors.scopes} />
                    </fieldset>
                    <div className="grid gap-2">
                        <Label htmlFor="days">{t('api.days')}</Label>
                        <Input
                            required
                            id="days"
                            type="number"
                            min={1}
                            max={defaults.maxDays}
                            value={data.expires_in_days}
                            onChange={(e) =>
                                setData('expires_in_days', e.target.value)
                            }
                        />
                        <InputError message={errors.expires_in_days} />
                    </div>
                    <div className="grid gap-2">
                        <Label htmlFor="networks">{t('api.networks')}</Label>
                        <textarea
                            className="rounded-md border bg-background p-2 font-mono text-sm"
                            id="networks"
                            aria-describedby="cidr-help"
                            placeholder="192.0.2.0/24"
                            value={data.allowed_cidrs}
                            onChange={(e) =>
                                setData('allowed_cidrs', e.target.value)
                            }
                        />
                        <p
                            id="cidr-help"
                            className="text-sm text-muted-foreground"
                        >
                            {t('api.hint')}
                        </p>
                        <InputError message={errors.allowed_cidrs} />
                    </div>
                    {Object.entries(errors)
                        .filter(([key]) => key.includes('.'))
                        .map(([key, error]) => (
                            <InputError key={key} message={error} />
                        ))}
                    <Button disabled={form.processing || !data.scopes.length}>
                        {t('api.create')}
                    </Button>
                </form>
            </div>
            <TokenList tokens={tokens} />
            {auth.user.role === 'owner' && (
                <TokenList tokens={allTokens} others />
            )}
        </>
    );
}
