import { Controller, Get, Post, Param, Inject, Req, Res } from '@nestjs/common';
import type { Request, Response } from 'express';
import validator from 'validator';
import { PasswordResetMailer } from '../mail/password-reset-mailer.js';
import { Database } from '../database/database.js';
import { PagesService } from '../http/pages.service.js';
import { AuthenticationService } from './authentication.service.js';
import { AuthenticationFlow } from './authentication-flow.js';
import { PasswordPolicy } from './password-policy.js';
import { PasswordResetService } from './password-reset.service.js';
import { validationMessage } from './validation-messages.js';

const messages: Record<string, { token: string; reset: string }> = {
    en: {
        token: 'This password reset token is invalid.',
        reset: 'Your password has been reset.',
    },
    pt_BR: {
        token: 'Este token de redefinição de senha é inválido.',
        reset: 'Sua senha foi redefinida.',
    },
    es: {
        token: 'Este token para restablecer la contraseña no es válido.',
        reset: 'Tu contraseña fue restablecida.',
    },
};

@Controller()
export class PasswordResetController {
    private readonly pages: PagesService;
    private readonly flow: AuthenticationFlow;
    private readonly resets: PasswordResetService;
    constructor(
        @Inject(Database) database: Database,
        @Inject(PasswordResetMailer)
        private readonly mailer: PasswordResetMailer,
        @Inject(AuthenticationService)
        private readonly authentication: AuthenticationService,
        @Inject(PasswordPolicy) private readonly policy: PasswordPolicy,
    ) {
        this.pages = new PagesService(database);
        this.flow = new AuthenticationFlow(database, authentication);
        this.resets = new PasswordResetService(database);
    }

    @Get('/forgot-password')
    async forgotPage(
        @Req() request: Request,
        @Res() response: Response,
    ): Promise<void> {
        if (request.authUser) {
            response.redirect(303, '/dashboard');

            return;
        }

        const status = request.session.passwordResetLinkStatus ?? null;
        delete request.session.passwordResetLinkStatus;
        await this.pages.render(request, response, 'auth/forgot-password', {
            status,
        });
    }

    @Post('/forgot-password')
    async requestLink(
        @Req() request: Request,
        @Res() response: Response,
    ): Promise<void> {
        response.setHeader('Cache-Control', 'no-store, private');

        if (request.authUser) {
            response.redirect(303, '/dashboard');

            return;
        }

        const locale = this.pages.locale(request);
        const fail = (message: string, status = 422) =>
            this.flow.fail(
                request,
                response,
                '/forgot-password',
                'email',
                message,
                status,
            );

        if (
            !(await this.authentication.allowAttempt(
                'password-email',
                request.ip ?? 'unknown',
                5,
            ))
        ) {
            fail(this.flow.text(request).throttle, 429);

            return;
        }

        const email =
            typeof request.body?.email === 'string'
                ? request.body.email.trim().toLowerCase()
                : '';

        if (email.length > 255 || !validator.isEmail(email)) {
            fail(
                validationMessage(
                    locale,
                    'email',
                    email ? 'email' : 'required',
                ),
            );

            return;
        }

        if (!request.canonicalOrigin?.startsWith('https://')) {
            response.sendStatus(503);

            return;
        }

        const issued = await this.resets.issue(email);

        if (issued) {
            try {
                await this.mailer.send(issued, request.canonicalOrigin);
            } catch {
                response.sendStatus(503);

                return;
            }
        }

        const message =
            locale === 'pt_BR'
                ? 'Enviamos o link de redefinição de senha por e-mail.'
                : locale === 'es'
                  ? 'Enviamos el enlace para restablecer tu contraseña por correo.'
                  : 'We have emailed your password reset link.';

        if (
            !request.get('X-Inertia') &&
            request.accepts(['html', 'json']) === 'json'
        ) {
            response.status(200).json({ message });
        } else {
            request.session.passwordResetLinkStatus = message;
            response.redirect(303, '/forgot-password');
        }
    }

    @Get('/reset-password/:token')
    async page(
        @Param('token') token: string,
        @Req() request: Request,
        @Res() response: Response,
    ): Promise<void> {
        if (request.authUser) {
            response.redirect(303, '/dashboard');

            return;
        }

        response.setHeader('Referrer-Policy', 'no-referrer');
        await this.pages.render(request, response, 'auth/reset-password', {
            token,
            email:
                typeof request.query.email === 'string'
                    ? request.query.email
                    : '',
            passwordRules: this.policy.rules(),
        });
    }

    @Post('/reset-password')
    async reset(
        @Req() request: Request,
        @Res() response: Response,
    ): Promise<void> {
        response.setHeader('Cache-Control', 'no-store, private');

        if (request.authUser) {
            response.redirect(303, '/dashboard');

            return;
        }

        const body = request.body as Record<string, unknown> | undefined;
        const token = typeof body?.token === 'string' ? body.token : '';
        const email =
            typeof body?.email === 'string'
                ? body.email.trim().toLowerCase()
                : '';
        const password =
            typeof body?.password === 'string' ? body.password : '';
        const locale = this.pages.locale(request);
        const text = messages[locale] ?? messages.en!;
        const target = /^[a-f0-9]{64}$/.test(token)
            ? `/reset-password/${token}?email=${encodeURIComponent(email)}`
            : '/forgot-password';
        const fail = (field: string, message: string, status = 422) =>
            this.flow.fail(request, response, target, field, message, status);

        if (
            !(await this.authentication.allowAttempt(
                'password-reset',
                request.ip ?? 'unknown',
                10,
            ))
        ) {
            fail('email', this.flow.text(request).throttle, 429);

            return;
        }

        if (email.length > 255 || !validator.isEmail(email)) {
            fail(
                'email',
                validationMessage(
                    locale,
                    'email',
                    email ? 'email' : 'required',
                ),
            );

            return;
        }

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

        if (password !== body?.password_confirmation) {
            fail(
                'password',
                validationMessage(locale, 'password', 'confirmed'),
            );

            return;
        }

        if (
            !(await this.resets.reset(email, token, password, {
                ip: request.ip ?? null,
                userAgent: request.get('User-Agent') ?? '',
            }))
        ) {
            fail('email', text.token);

            return;
        }

        request.session.passwordResetStatus = text.reset;

        if (
            !request.get('X-Inertia') &&
            request.accepts(['html', 'json']) === 'json'
        ) {
            response.status(200).json({ message: text.reset });
        } else {
            response.redirect(303, '/login');
        }
    }
}
