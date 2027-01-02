import { Controller, Get, Post, Inject, Req, Res } from '@nestjs/common';
import type { Request, Response } from 'express';
import { Database } from '../database/database.js';
import { PagesService } from '../http/pages.service.js';
import { UsersModel } from '../models/users.model.js';
import {
    AuthenticationService,
    authenticationVersion,
} from './authentication.service.js';
import { AuthenticationFlow } from './authentication-flow.js';

@Controller()
export class AuthenticationController {
    private readonly pages: PagesService;
    private readonly users: UsersModel;
    private readonly flow: AuthenticationFlow;

    constructor(
        @Inject(Database) private readonly database: Database,
        @Inject(AuthenticationService)
        private readonly authentication: AuthenticationService,
    ) {
        this.pages = new PagesService(database);
        this.users = new UsersModel(database);
        this.flow = new AuthenticationFlow(database, authentication);
    }

    @Get('/login')
    async loginPage(
        @Req() request: Request,
        @Res() response: Response,
    ): Promise<void> {
        if (request.authUser) {
            response.redirect('/dashboard');

            return;
        }

        const status = request.session.passwordResetStatus ?? null;
        delete request.session.passwordResetStatus;
        await this.pages.render(request, response, 'auth/login', {
            canRegister: !(await this.users.installed()),
            canResetPassword: true,
            inputLimits: { email: 255, password: 128 },
            status,
        });
    }

    @Post('/login')
    async login(
        @Req() request: Request,
        @Res() response: Response,
    ): Promise<void> {
        const email: unknown = request.body?.email;
        const password: unknown = request.body?.password;
        const text = this.flow.text(request);

        if (
            !(await this.authentication.allowAttempt(
                'login',
                `${typeof email === 'string' ? email.toLowerCase().slice(0, 255) : ''}|${request.ip}`,
            ))
        ) {
            this.flow.fail(
                request,
                response,
                '/login',
                'email',
                text.throttle,
                429,
            );

            return;
        }

        if (
            typeof email !== 'string' ||
            email.length > 255 ||
            !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ||
            typeof password !== 'string' ||
            password.length === 0 ||
            [...password].length > 128
        ) {
            this.flow.fail(request, response, '/login', 'email', text.failed);

            return;
        }

        const user = await this.authentication.passwordLogin(
            email,
            password,
            request,
        );

        if (!user) {
            this.flow.fail(request, response, '/login', 'email', text.failed);

            return;
        }

        const remember = [true, '1', 'on', 1].includes(request.body?.remember);

        if (user.two_factor_secret && user.two_factor_confirmed_at) {
            await this.flow.regenerate(request, response);
            request.session.pendingUserId = user.id;
            request.session.pendingSince = Date.now();
            request.session.pendingRemember = remember;
            request.session.pendingAuthenticationVersion =
                authenticationVersion(user);
            response.redirect(303, '/two-factor-challenge');

            return;
        }

        await this.flow.completeLogin(request, response, user, remember);
    }

    @Get('/two-factor-challenge')
    async challengePage(
        @Req() request: Request,
        @Res() response: Response,
    ): Promise<void> {
        if (!this.flow.pending(request)) {
            response.redirect('/login');

            return;
        }

        await this.pages.render(request, response, 'auth/two-factor-challenge');
    }

    @Post('/two-factor-challenge')
    async challenge(
        @Req() request: Request,
        @Res() response: Response,
    ): Promise<void> {
        const userId = this.flow.pending(request);

        if (!userId) {
            response.redirect(303, '/login');

            return;
        }

        if (!(await this.authentication.allowAttempt('two-factor', userId))) {
            this.flow.fail(
                request,
                response,
                '/two-factor-challenge',
                'code',
                this.flow.text(request).throttle,
                429,
            );

            return;
        }

        const user = await this.authentication.twoFactor(
            userId,
            request.body?.code,
            request.body?.recovery_code,
            request.session.pendingAuthenticationVersion ?? '',
        );

        if (!user) {
            this.flow.fail(
                request,
                response,
                '/two-factor-challenge',
                request.body?.recovery_code ? 'recovery_code' : 'code',
                this.flow.text(request).code,
            );

            return;
        }

        await this.flow.completeLogin(
            request,
            response,
            user,
            request.session.pendingRemember === true,
        );
    }

    @Post('/logout')
    async logout(
        @Req() request: Request,
        @Res() response: Response,
    ): Promise<void> {
        if (request.authUser) {
            await this.authentication.recordLogout(request.authUser, request);
        }

        await new Promise<void>((resolve, reject) =>
            request.session.destroy((error: unknown) =>
                error ? reject(new Error('session_delete_failed')) : resolve(),
            ),
        );
        response.clearCookie(
            request.unsafeHttpIpLogin
                ? 'netkeep_recovery_session'
                : 'netkeep_session',
            { path: '/' },
        );
        response.clearCookie('XSRF-TOKEN', { path: '/' });
        response.redirect(303, '/');
    }
}
