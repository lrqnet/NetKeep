import { Form, Head, Link, router, usePage } from '@inertiajs/react';
import { Crown, Plus, Shield, UserRound, Users } from 'lucide-react';
import { useId } from 'react';
import { PageHeader } from '@/components/page-header';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Spinner } from '@/components/ui/spinner';
import { useI18n } from '@/i18n';
import type { TranslationKey } from '@/i18n/catalog';
import type { User as AuthUser } from '@/types';

type User = {
    id: number;
    name: string;
    email: string;
    role: AuthUser['role'];
    locale: string;
    is_active: boolean;
    last_login_at: string | null;
};
type Role = { value: AuthUser['role']; label: string };

export default function UsersIndex({
    users,
    roles,
    filters,
    mailAvailable = true,
    mailTransport,
}: {
    users: {
        data: User[];
        current_page: number;
        last_page: number;
        prev_page_url: string | null;
        next_page_url: string | null;
    };
    roles: Role[];
    filters: { search: string };
    mailAvailable?: boolean;
    mailTransport?: string | null;
}) {
    const { auth, availableLocales } = usePage().props;
    const current = auth.user;
    const { t, formatDateTime } = useI18n();
    const roleKeys: Record<AuthUser['role'], TranslationKey> = {
        owner: 'users.role.owner',
        administrator: 'users.role.admin',
        operator: 'users.role.operator',
        viewer: 'users.role.viewer',
    };

    return (
        <>
            <Head title={t('users.title')} />
            <div className="flex flex-1 flex-col gap-6 p-4 md:p-6">
                <PageHeader
                    eyebrow={t('users.eyebrow')}
                    title={t('users.heading')}
                    description={t('users.description')}
                />

                <div className="grid min-w-0 items-start gap-6 xl:grid-cols-[minmax(0,1fr)_320px]">
                    <Card className="gap-0 overflow-hidden py-0">
                        <CardContent className="px-0">
                            <Form
                                action="/users"
                                method="get"
                                className="flex flex-wrap gap-2 border-b p-4"
                            >
                                <Input
                                    name="search"
                                    defaultValue={filters.search}
                                    maxLength={120}
                                    aria-label={t('users.search')}
                                    placeholder={t('users.search')}
                                    className="min-w-0 flex-1"
                                />
                                <Button type="submit" variant="outline">
                                    {t('users.search_button')}
                                </Button>
                            </Form>
                            <div className="divide-y">
                                {users.data.map((user) => (
                                    <div
                                        key={user.id}
                                        className="grid min-w-0 grid-cols-[auto_minmax(0,1fr)] items-start gap-x-4 gap-y-3 px-4 py-5 sm:px-6"
                                    >
                                        <span className="grid size-10 shrink-0 place-items-center rounded-full bg-muted">
                                            {user.role === 'owner' ? (
                                                <Crown className="size-4 text-amber-600" />
                                            ) : (
                                                <UserRound className="size-4" />
                                            )}
                                        </span>
                                        <div className="min-w-0">
                                            <div className="flex min-w-0 flex-wrap items-center gap-2">
                                                <p className="truncate font-medium">
                                                    {user.name}
                                                </p>
                                                {!user.is_active && (
                                                    <Badge variant="secondary">
                                                        {t('users.inactive')}
                                                    </Badge>
                                                )}
                                            </div>
                                            <p className="truncate text-sm text-muted-foreground">
                                                {user.email}
                                            </p>
                                            <p className="mt-1 text-xs text-muted-foreground">
                                                {user.last_login_at
                                                    ? t('users.last_access', {
                                                          date: formatDateTime(
                                                              user.last_login_at,
                                                          ),
                                                      })
                                                    : t('users.never_accessed')}
                                            </p>
                                        </div>
                                        {user.role === 'owner' && (
                                            <Badge
                                                variant="outline"
                                                className="col-start-2 w-fit"
                                            >
                                                {t('users.role.owner')}
                                            </Badge>
                                        )}
                                        {(current.role === 'owner' ||
                                            user.role !== 'owner') && (
                                            <Form
                                                action={`/users/${user.id}`}
                                                method="put"
                                                className="col-span-2 grid w-full min-w-0 gap-3 sm:grid-cols-2"
                                            >
                                                {({ processing, errors }) => (
                                                    <>
                                                        <Input
                                                            name="name"
                                                            aria-invalid={
                                                                !!errors.name
                                                            }
                                                            defaultValue={
                                                                user.name
                                                            }
                                                            maxLength={255}
                                                            aria-label={t(
                                                                'common.name',
                                                            )}
                                                            className="h-9 text-sm"
                                                            required
                                                        />
                                                        <Input
                                                            name="email"
                                                            aria-invalid={
                                                                !!errors.email
                                                            }
                                                            type="email"
                                                            defaultValue={
                                                                user.email
                                                            }
                                                            maxLength={255}
                                                            aria-label={t(
                                                                'common.email',
                                                            )}
                                                            className="h-9 text-sm"
                                                            required
                                                        />
                                                        {user.role ===
                                                        'owner' ? (
                                                            <input
                                                                type="hidden"
                                                                name="role"
                                                                value="owner"
                                                            />
                                                        ) : (
                                                            <select
                                                                name="role"
                                                                defaultValue={
                                                                    user.role
                                                                }
                                                                aria-label={t(
                                                                    'users.role_label',
                                                                    {
                                                                        name: user.name,
                                                                    },
                                                                )}
                                                                className="h-9 w-full min-w-0 rounded-md border bg-background px-3 text-sm"
                                                            >
                                                                {roles
                                                                    .filter(
                                                                        (
                                                                            role,
                                                                        ) =>
                                                                            role.value !==
                                                                            'owner',
                                                                    )
                                                                    .map(
                                                                        (
                                                                            role,
                                                                        ) => (
                                                                            <option
                                                                                key={
                                                                                    role.value
                                                                                }
                                                                                value={
                                                                                    role.value
                                                                                }
                                                                            >
                                                                                {t(
                                                                                    roleKeys[
                                                                                        role
                                                                                            .value
                                                                                    ],
                                                                                )}
                                                                            </option>
                                                                        ),
                                                                    )}
                                                            </select>
                                                        )}
                                                        <select
                                                            name="locale"
                                                            defaultValue={
                                                                user.locale
                                                            }
                                                            aria-label={t(
                                                                'users.locale_label',
                                                                {
                                                                    name: user.name,
                                                                },
                                                            )}
                                                            className="h-9 w-full min-w-0 rounded-md border bg-background px-3 text-sm"
                                                        >
                                                            {availableLocales.map(
                                                                (locale) => (
                                                                    <option
                                                                        key={
                                                                            locale.value
                                                                        }
                                                                        value={
                                                                            locale.value
                                                                        }
                                                                    >
                                                                        {
                                                                            locale.label
                                                                        }
                                                                    </option>
                                                                ),
                                                            )}
                                                        </select>
                                                        {user.role ===
                                                        'owner' ? (
                                                            <input
                                                                type="hidden"
                                                                name="is_active"
                                                                value="1"
                                                            />
                                                        ) : (
                                                            <label className="flex h-9 items-center gap-2 text-sm whitespace-nowrap">
                                                                <input
                                                                    type="hidden"
                                                                    name="is_active"
                                                                    value="0"
                                                                />
                                                                <input
                                                                    type="checkbox"
                                                                    name="is_active"
                                                                    value="1"
                                                                    defaultChecked={
                                                                        user.is_active
                                                                    }
                                                                    className="size-4 rounded border"
                                                                />
                                                                {t(
                                                                    'common.active',
                                                                )}
                                                            </label>
                                                        )}
                                                        {Object.values(errors)
                                                            .length > 0 && (
                                                            <div
                                                                role="alert"
                                                                className="col-span-full space-y-1 text-sm text-destructive"
                                                            >
                                                                {Object.entries(
                                                                    errors,
                                                                ).map(
                                                                    ([
                                                                        field,
                                                                        message,
                                                                    ]) => (
                                                                        <p
                                                                            key={
                                                                                field
                                                                            }
                                                                        >
                                                                            {
                                                                                message
                                                                            }
                                                                        </p>
                                                                    ),
                                                                )}
                                                            </div>
                                                        )}
                                                        <Button
                                                            type="submit"
                                                            size="sm"
                                                            variant="outline"
                                                            disabled={
                                                                processing
                                                            }
                                                        >
                                                            {processing && (
                                                                <Spinner />
                                                            )}
                                                            {t('common.save')}
                                                        </Button>
                                                    </>
                                                )}
                                            </Form>
                                        )}
                                        {mailAvailable &&
                                            user.is_active &&
                                            !user.last_login_at &&
                                            user.role !== 'owner' &&
                                            user.id !== current.id && (
                                                <Form
                                                    action={`/users/${user.id}/resend-invitation`}
                                                    method="post"
                                                    options={{
                                                        preserveScroll: true,
                                                    }}
                                                >
                                                    {({ processing }) => (
                                                        <Button
                                                            variant="outline"
                                                            size="sm"
                                                            disabled={
                                                                processing
                                                            }
                                                        >
                                                            {t(
                                                                'users.send_again',
                                                            )}
                                                        </Button>
                                                    )}
                                                </Form>
                                            )}
                                        {current.role === 'owner' &&
                                            user.role !== 'owner' &&
                                            user.is_active && (
                                                <Button
                                                    size="sm"
                                                    variant="ghost"
                                                    className="col-span-2 justify-self-start whitespace-normal"
                                                    onClick={() => {
                                                        if (
                                                            confirm(
                                                                t(
                                                                    'users.transfer_confirm',
                                                                    {
                                                                        name: user.name,
                                                                    },
                                                                ),
                                                            )
                                                        ) {
                                                            router.post(
                                                                `/users/${user.id}/transfer-ownership`,
                                                            );
                                                        }
                                                    }}
                                                >
                                                    <Crown />
                                                    {t('users.make_owner')}
                                                </Button>
                                            )}
                                    </div>
                                ))}
                            </div>
                            {users.data.length === 0 && (
                                <p className="p-6 text-sm text-muted-foreground">
                                    {t('users.no_results')}
                                </p>
                            )}
                            {users.last_page > 1 && (
                                <div className="flex flex-wrap items-center justify-between gap-3 border-t p-4">
                                    <span className="text-sm text-muted-foreground">
                                        {t('common.page_of', {
                                            current: users.current_page,
                                            total: users.last_page,
                                        })}
                                    </span>
                                    <div className="flex gap-2">
                                        {users.prev_page_url ? (
                                            <Button
                                                asChild
                                                variant="outline"
                                                size="sm"
                                            >
                                                <Link
                                                    href={users.prev_page_url}
                                                >
                                                    {t('common.previous')}
                                                </Link>
                                            </Button>
                                        ) : (
                                            <Button
                                                disabled
                                                variant="outline"
                                                size="sm"
                                            >
                                                {t('common.previous')}
                                            </Button>
                                        )}
                                        {users.next_page_url ? (
                                            <Button
                                                asChild
                                                variant="outline"
                                                size="sm"
                                            >
                                                <Link
                                                    href={users.next_page_url}
                                                >
                                                    {t('common.next')}
                                                </Link>
                                            </Button>
                                        ) : (
                                            <Button
                                                disabled
                                                variant="outline"
                                                size="sm"
                                            >
                                                {t('common.next')}
                                            </Button>
                                        )}
                                    </div>
                                </div>
                            )}
                        </CardContent>
                    </Card>

                    <Card className="min-w-0 gap-4 py-5 xl:sticky xl:top-4">
                        <CardHeader>
                            <CardTitle className="flex items-center gap-2 text-base">
                                <Plus className="size-4 text-emerald-600" />
                                {t('users.invite')}
                            </CardTitle>
                        </CardHeader>
                        <CardContent>
                            <Form
                                action="/users"
                                method="post"
                                resetOnSuccess
                                className="space-y-4"
                            >
                                {({ processing, errors }) => (
                                    <>
                                        {mailTransport && (
                                            <p className="text-sm text-muted-foreground">
                                                {t('users.transport', {
                                                    name: mailTransport,
                                                })}
                                            </p>
                                        )}
                                        {!mailAvailable && (
                                            <p
                                                role="alert"
                                                className="rounded-md border border-amber-500/50 bg-amber-500/10 p-3 text-sm"
                                            >
                                                {t('users.mail_unavailable')}
                                            </p>
                                        )}
                                        <Field
                                            label={t('common.name')}
                                            name="name"
                                            error={errors.name}
                                        />
                                        <Field
                                            label={t('common.email')}
                                            name="email"
                                            type="email"
                                            error={errors.email}
                                        />
                                        <div className="space-y-1.5">
                                            <Label htmlFor="role">
                                                {t('users.role')}
                                            </Label>
                                            <select
                                                id="role"
                                                name="role"
                                                defaultValue="viewer"
                                                className="h-9 w-full rounded-md border bg-background px-3 text-sm"
                                            >
                                                {roles
                                                    .filter(
                                                        (role) =>
                                                            role.value !==
                                                            'owner',
                                                    )
                                                    .map((role) => (
                                                        <option
                                                            key={role.value}
                                                            value={role.value}
                                                        >
                                                            {t(
                                                                roleKeys[
                                                                    role.value
                                                                ],
                                                            )}
                                                        </option>
                                                    ))}
                                            </select>
                                        </div>
                                        <div className="space-y-1.5">
                                            <Label htmlFor="locale">
                                                {t('common.language')}
                                            </Label>
                                            <select
                                                id="locale"
                                                name="locale"
                                                defaultValue="en"
                                                className="h-9 w-full rounded-md border bg-background px-3 text-sm"
                                            >
                                                {availableLocales.map(
                                                    (locale) => (
                                                        <option
                                                            key={locale.value}
                                                            value={locale.value}
                                                        >
                                                            {locale.label}
                                                        </option>
                                                    ),
                                                )}
                                            </select>
                                        </div>
                                        <Button
                                            className="w-full"
                                            disabled={
                                                processing || !mailAvailable
                                            }
                                        >
                                            {processing ? (
                                                <Spinner />
                                            ) : (
                                                <Users />
                                            )}
                                            {t('users.send_invite')}
                                        </Button>
                                        <p className="text-xs leading-5 text-muted-foreground">
                                            {t('users.invite_hint')}
                                        </p>
                                    </>
                                )}
                            </Form>
                        </CardContent>
                    </Card>
                </div>

                <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                    {[
                        ['owner', Crown],
                        ['administrator', Shield],
                        ['operator', UserRound],
                        ['viewer', UserRound],
                    ].map(([role, Icon]) => {
                        const RoleIcon = Icon as typeof Crown;
                        const key = roleKeys[role as AuthUser['role']];
                        const descriptionKey =
                            `${key}_description` as TranslationKey;

                        return (
                            <div
                                key={role as string}
                                className="rounded-xl border p-4"
                            >
                                <RoleIcon className="size-4 text-emerald-600" />
                                <p className="mt-3 text-sm font-medium">
                                    {t(key)}
                                </p>
                                <p className="mt-1 text-xs leading-5 text-muted-foreground">
                                    {t(descriptionKey)}
                                </p>
                            </div>
                        );
                    })}
                </div>
            </div>
        </>
    );
}

function Field({
    label,
    error,
    ...props
}: React.ComponentProps<typeof Input> & {
    label: string;
    error?: string;
}) {
    const id = useId();

    return (
        <div className="space-y-1.5">
            <Label htmlFor={id}>{label}</Label>
            <Input required {...props} id={id} />
            {error && <p className="text-xs text-destructive">{error}</p>}
        </div>
    );
}
