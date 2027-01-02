import { Controller, Get, Put, Inject, Req, Res } from '@nestjs/common';
import type { Request, Response } from 'express';
import { Database } from '../database/database.js';
import { AuthenticationService } from '../auth/authentication.service.js';
import { UsersModel } from '../models/users.model.js';
import { PagesService, locales } from './pages.service.js';
import { localRedirect } from './local-redirect.js';
@Controller()
export class PublicPagesController {
    private readonly pages: PagesService;
    private readonly users: UsersModel;
    constructor(
        @Inject(Database) database: Database,
        @Inject(AuthenticationService)
        private readonly authentication: AuthenticationService,
    ) {
        this.pages = new PagesService(database);
        this.users = new UsersModel(database);
    }
    @Get('/')
    async home(
        @Req() request: Request,
        @Res() response: Response,
    ): Promise<void> {
        await this.pages.render(request, response, 'welcome', {
            installed: await this.users.installed(),
        });
    }

    @Put('/locale')
    async locale(
        @Req() request: Request,
        @Res() response: Response,
    ): Promise<void> {
        const locale: unknown = request.body?.locale;

        if (
            typeof locale !== 'string' ||
            !locales.some((entry) => entry.value === locale)
        ) {
            response
                .status(422)
                .json({ errors: { locale: 'Invalid locale.' } });

            return;
        }

        if (request.authUser) {
            await this.authentication.changeLocale(
                request.authUser,
                locale,
                request,
            );
        }

        request.session.locale = locale;
        response.cookie('netkeep_locale', locale, {
            path: '/',
            httpOnly: true,
            sameSite: 'lax',
            secure: request.session.cookie.secure === true,
            maxAge: 365 * 86400000,
        });
        let target = '/';

        try {
            const referer = new URL(
                request.get('Referer') ?? '',
                `${request.protocol}://${request.get('host')}`,
            );

            if (
                referer.host === request.get('host') &&
                !referer.pathname.startsWith('//') &&
                !referer.pathname.includes('\\')
            ) {
                target = referer.pathname + referer.search;
            }
        } catch {
            target = '/';
        }

        response.redirect(303, localRedirect(target));
    }
}
