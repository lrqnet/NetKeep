import { Controller, Get, Patch, Put, Inject, Req, Res } from '@nestjs/common';
import type { Request, Response } from 'express';
import { Database } from '../database/database.js';
import { OrganizationsModel } from '../models/organizations.model.js';
import { PagesService } from '../http/pages.service.js';
import { AccountService } from './account.service.js';
import { AuthenticationFlow } from './authentication-flow.js';
import {
    AuthenticationService,
    authenticationVersion,
} from './authentication.service.js';
import { PasswordPolicy } from './password-policy.js';
import { verifyPassword } from './passwords.js';
import { validationMessage } from './validation-messages.js';
import { SecurityPageService } from './security-page.service.js';

@Controller()
export class AccountController {
    private readonly pages: PagesService;
    private readonly organizations: OrganizationsModel;
    private readonly flow: AuthenticationFlow;
    constructor(
        @Inject(Database) database: Database,
        @Inject(AccountService) private readonly account: AccountService,
        @Inject(AuthenticationService)
        private readonly authentication: AuthenticationService,
        @Inject(PasswordPolicy) private readonly policy: PasswordPolicy,
        @Inject(SecurityPageService)
        private readonly securityPage: SecurityPageService,
    ) {
        this.pages = new PagesService(database);
        this.organizations = new OrganizationsModel(database);
        this.flow = new AuthenticationFlow(database, authentication);
    }

    private async authorized(
        request: Request,
        response: Response,
    ): Promise<boolean> {
        if (!request.authUser) {
            if (request.method === 'GET') {
                request.session.intended = request.originalUrl;
            }

            response.redirect(303, '/login');

            return false;
        }

        if (!(await this.organizations.setupComplete())) {
            response.redirect(303, '/setup');

            return false;
        }

        return true;
    }

    @Get('/settings')
    async settings(
        @Req() request: Request,
        @Res() response: Response,
    ): Promise<void> {
        if (await this.authorized(request, response)) {
            response.redirect('/settings/profile');
        }
    }

    @Get('/settings/security')
    async security(
        @Req() request: Request,
        @Res() response: Response,
    ): Promise<void> {
        if (!(await this.authorized(request, response))) {
            return;
        }

        const timeout = Number(process.env.AUTH_PASSWORD_TIMEOUT ?? 900);
        const elapsed = Date.now() - (request.session.confirmedAt ?? 0);

        if (
            !Number.isFinite(timeout) ||
            timeout <= 0 ||
            elapsed < 0 ||
            elapsed >= timeout * 1000
        ) {
            request.session.intended = '/settings/security';
            response.redirect(303, '/user/confirm-password');

            return;
        }

        await this.pages.render(request, response, 'settings/security', {
            ...(await this.securityPage.prepare(
                request,
                this.pages.locale(request),
            )),
            passwordRules: this.policy.rules(),
        });
    }

    @Get('/settings/profile')
    async profile(
        @Req() request: Request,
        @Res() response: Response,
    ): Promise<void> {
        if (await this.authorized(request, response)) {
            await this.pages.render(request, response, 'settings/profile', {
                status: null,
            });
        }
    }

    @Get('/settings/appearance')
    async appearance(
        @Req() request: Request,
        @Res() response: Response,
    ): Promise<void> {
        if (await this.authorized(request, response)) {
            await this.pages.render(request, response, 'settings/appearance');
        }
    }

    @Patch('/settings/profile')
    async updateProfile(
        @Req() request: Request,
        @Res() response: Response,
    ): Promise<void> {
        if (!(await this.authorized(request, response))) {
            return;
        }

        const locale = this.pages.locale(request);
        const name =
            typeof request.body?.name === 'string'
                ? request.body.name.trim()
                : '';

        if (!name || [...name].length > 255) {
            this.flow.fail(
                request,
                response,
                '/settings/profile',
                'name',
                validationMessage(
                    locale,
                    'name',
                    name ? 'max' : 'required',
                    255,
                ),
            );

            return;
        }

        await this.account.rename(request.authUser!.id, name);
        const messages: Record<string, string> = {
            en: 'Profile updated.',
            pt_BR: 'Perfil atualizado.',
            es: 'Perfil actualizado.',
        };
        request.session.flash = {
            toast: {
                type: 'success',
                message: messages[locale] ?? messages.en!,
            },
        };
        response.redirect(303, '/settings/profile');
    }
    @Put('/settings/password')
    async updatePassword(
        @Req() request: Request,
        @Res() response: Response,
    ): Promise<void> {
        if (!(await this.authorized(request, response))) {
            return;
        }

        const user = request.authUser!;
        const locale = this.pages.locale(request);
        const fail = (field: string, message: string, status = 422) =>
            this.flow.fail(
                request,
                response,
                '/settings/security',
                field,
                message,
                status,
            );

        if (
            !(await this.authentication.allowAttempt(
                'password-update',
                user.id,
                6,
            ))
        ) {
            fail('current_password', this.flow.text(request).throttle, 429);

            return;
        }

        const current =
            typeof request.body?.current_password === 'string'
                ? request.body.current_password
                : '';

        if (
            !current ||
            [...current].length > 128 ||
            !(await verifyPassword(current, user.password))
        ) {
            fail(
                'current_password',
                current
                    ? validationMessage(
                          locale,
                          'current_password',
                          'current_password',
                      )
                    : validationMessage(locale, 'current_password', 'required'),
            );

            return;
        }

        const password =
            typeof request.body?.password === 'string'
                ? request.body.password
                : '';
        const failure = await this.policy.failure(password);

        if (failure) {
            fail(
                'password',
                validationMessage(
                    locale,
                    'password',
                    failure,
                    failure === 'max' ? 128 : this.policy.production ? 12 : 8,
                ),
            );

            return;
        }

        if (password !== request.body?.password_confirmation) {
            fail(
                'password',
                validationMessage(locale, 'password', 'confirmed'),
            );

            return;
        }

        const updated = await this.account.changePassword(
            user,
            current,
            password,
            request.sessionID,
            {
                ip: request.ip ?? null,
                userAgent: request.get('User-Agent') ?? '',
            },
        );

        if (!updated) {
            fail(
                'current_password',
                validationMessage(
                    locale,
                    'current_password',
                    'current_password',
                ),
            );

            return;
        }

        request.session.authenticationVersion = authenticationVersion(updated);
        const messages: Record<string, string> = {
            en: 'Password updated.',
            pt_BR: 'Senha atualizada.',
            es: 'Contraseña actualizada.',
        };
        request.session.flash = {
            toast: {
                type: 'success',
                message: messages[locale] ?? messages.en!,
            },
        };
        response.redirect(303, '/settings/security');
    }
}
