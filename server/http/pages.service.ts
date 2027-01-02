import { parseCookie } from 'cookie';
import type { Request, Response } from 'express';
import type { Database } from '../database/database.js';
import { UsersModel } from '../models/users.model.js';
import { pageAssets } from './assets.js';
import { respondWithPage } from './inertia.js';

export const locales = [
    { value: 'en', label: 'English', html: 'en', intl: 'en-US' },
    {
        value: 'pt_BR',
        label: 'Português (Brasil)',
        html: 'pt-BR',
        intl: 'pt-BR',
    },
    { value: 'es', label: 'Español', html: 'es', intl: 'es-419' },
];

export class PagesService {
    constructor(private readonly database: Database) {}

    locale(request: Request): string {
        const cookies = parseCookie(request.headers.cookie ?? '');

        return (
            [
                request.authUser?.locale,
                request.session.locale,
                cookies.netkeep_locale,
                request.organizationLocale,
            ].find((candidate) =>
                locales.some((locale) => locale.value === candidate),
            ) ?? 'en'
        );
    }

    async render(
        request: Request,
        response: Response,
        component: string,
        props: Record<string, unknown> = {},
    ): Promise<void> {
        const assets = await pageAssets();
        const organization =
            (
                await this.database.query(
                    'SELECT name, logo_path, locale, timezone, domain FROM organizations ORDER BY id LIMIT 1',
                )
            ).rows[0] ?? null;
        const cookies = parseCookie(request.headers.cookie ?? '');
        const errors = request.session.errors ?? {};
        const flash = request.session.flash;
        delete request.session.flash;
        delete request.session.errors;
        const user = request.authUser;

        respondWithPage(
            request,
            response,
            {
                component,
                props: {
                    name: 'NetKeep',
                    locale: this.locale(request),
                    availableLocales: locales,
                    auth: {
                        user: user
                            ? new UsersModel(this.database).publicUser(user)
                            : null,
                    },
                    organization,
                    errors,
                    flash: { success: null, warning: null, error: null },
                    netkeep: {
                        version: process.env.NETKEEP_VERSION ?? 'dev',
                        source_url: 'https://github.com/lrqnet/NetKeep',
                        source_version_url:
                            'https://github.com/lrqnet/NetKeep/tree/main',
                        update: null,
                    },
                    unsafeHttpIpLogin: request.unsafeHttpIpLogin === true,
                    sidebarOpen: cookies.sidebar_state !== 'false',
                    ...props,
                },
                url: request.originalUrl,
                version: assets.version,
                clearHistory: false,
                encryptHistory: false,
                ...(flash ? { flash } : {}),
            },
            assets,
        );
    }
}
