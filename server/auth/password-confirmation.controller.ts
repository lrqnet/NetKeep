import { Controller, Get, Post, Inject, Req, Res } from '@nestjs/common';
import type { Request, Response } from 'express';
import { Database } from '../database/database.js';
import { PagesService } from '../http/pages.service.js';
import { localRedirect } from '../http/local-redirect.js';
import { AuthenticationService } from './authentication.service.js';
import { AuthenticationFlow } from './authentication-flow.js';
import { verifyPassword } from './passwords.js';
@Controller()
export class PasswordConfirmationController {
    private readonly pages: PagesService;
    private readonly flow: AuthenticationFlow;
    constructor(
        @Inject(Database) database: Database,
        @Inject(AuthenticationService)
        private readonly authentication: AuthenticationService,
    ) {
        this.pages = new PagesService(database);
        this.flow = new AuthenticationFlow(database, authentication);
    }
    @Get('/user/confirm-password')
    async confirmPage(
        @Req() request: Request,
        @Res() response: Response,
    ): Promise<void> {
        if (!request.authUser) {
            response.redirect('/login');

            return;
        }

        await this.pages.render(request, response, 'auth/confirm-password');
    }

    @Post('/user/confirm-password')
    async confirm(
        @Req() request: Request,
        @Res() response: Response,
    ): Promise<void> {
        const user = request.authUser;

        if (!user) {
            response.redirect(303, '/login');

            return;
        }

        if (
            !(await this.authentication.allowAttempt(
                'confirm-password',
                `${user.id}|${request.ip}`,
            ))
        ) {
            this.flow.fail(
                request,
                response,
                '/user/confirm-password',
                'password',
                this.flow.text(request).throttle,
                429,
            );

            return;
        }

        if (
            typeof request.body?.password !== 'string' ||
            [...request.body.password].length > 128 ||
            !(await verifyPassword(request.body.password, user.password))
        ) {
            this.flow.fail(
                request,
                response,
                '/user/confirm-password',
                'password',
                this.flow.text(request).password,
            );

            return;
        }

        request.session.confirmedAt = Date.now();

        if (
            request.accepts(['html', 'json']) === 'json' &&
            !request.get('X-Inertia')
        ) {
            response.status(201).json({});

            return;
        }

        const intended = request.session.intended;
        delete request.session.intended;
        response.redirect(303, localRedirect(intended, '/dashboard'));
    }

    @Get('/user/confirmed-password-status')
    confirmed(@Req() request: Request, @Res() response: Response): void {
        if (!request.authUser) {
            response.status(401).json({ message: 'Unauthenticated.' });

            return;
        }

        const configured = Number(process.env.AUTH_PASSWORD_TIMEOUT ?? 900);
        const seconds = Number(request.query.seconds ?? configured);

        if (
            !Number.isFinite(seconds) ||
            seconds < 0 ||
            !Number.isFinite(configured) ||
            configured < 1
        ) {
            response
                .status(422)
                .json({ message: 'Invalid confirmation period.' });

            return;
        }

        const elapsed = Math.floor(
            (Date.now() - (request.session.confirmedAt ?? 0)) / 1000,
        );
        const confirmed =
            elapsed >= 0 && elapsed < Math.min(seconds, configured);

        if (confirmed) {
            response.setHeader('X-Retry-After', elapsed);
        }

        response.json({ confirmed });
    }
}
