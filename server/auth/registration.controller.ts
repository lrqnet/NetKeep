import { Controller, Get, Post, Inject, Req, Res } from '@nestjs/common';
import type { Request, Response } from 'express';
import validator from 'validator';
import { Database } from '../database/database.js';
import { UsersModel } from '../models/users.model.js';
import { PagesService } from '../http/pages.service.js';
import { AuthenticationFlow } from './authentication-flow.js';
import { AuthenticationService } from './authentication.service.js';
import { RegistrationService } from './registration.service.js';
import { PasswordPolicy } from './password-policy.js';
import { validationMessage } from './validation-messages.js';

const messages = {
    en: {
        owner: 'This installation already has an owner. Sign in with your account or request an invitation.',
        token: 'The server installation token is invalid or has already been used.',
    },
    pt_BR: {
        owner: 'A instalação já possui um proprietário. Entre com sua conta ou solicite um convite.',
        token: 'O token de instalação do servidor é inválido ou já foi utilizado.',
    },
    es: {
        owner: 'Esta instalación ya tiene un propietario. Inicia sesión con tu cuenta o solicita una invitación.',
        token: 'El token de instalación del servidor no es válido o ya fue utilizado.',
    },
};

@Controller()
export class RegistrationController {
    private readonly pages: PagesService;
    private readonly flow: AuthenticationFlow;
    private readonly users: UsersModel;
    constructor(
        @Inject(Database) database: Database,
        @Inject(AuthenticationService)
        private readonly authentication: AuthenticationService,
        @Inject(RegistrationService)
        private readonly registration: RegistrationService,
        @Inject(PasswordPolicy) private readonly policy: PasswordPolicy,
    ) {
        this.pages = new PagesService(database);
        this.flow = new AuthenticationFlow(database, authentication);
        this.users = new UsersModel(database);
    }

    @Get('/register')
    async page(
        @Req() request: Request,
        @Res() response: Response,
    ): Promise<void> {
        if (await this.users.installed()) {
            response.sendStatus(404);

            return;
        }

        await this.pages.render(request, response, 'auth/register', {
            inputLimits: { name: 255, email: 255, password: 128 },
            passwordRules: this.policy.rules(),
            installationTokenRequired: true,
        });
    }

    @Post('/register')
    async register(
        @Req() request: Request,
        @Res() response: Response,
    ): Promise<void> {
        if (request.authUser) {
            response.redirect(303, '/dashboard');

            return;
        }

        const locale = this.pages.locale(request);
        const text = messages[locale as keyof typeof messages] ?? messages.en;
        const fail = (field: string, message: string, status = 422) =>
            this.flow.fail(
                request,
                response,
                '/register',
                field,
                message,
                status,
            );

        if (
            !(await this.authentication.allowAttempt(
                'register',
                request.ip ?? 'unknown',
            ))
        ) {
            fail('email', this.flow.text(request).throttle, 429);

            return;
        }

        if (await this.users.installed()) {
            fail('email', text.owner);

            return;
        }

        const body = request.body as Record<string, unknown> | undefined;
        const name = typeof body?.name === 'string' ? body.name.trim() : '';
        const email =
            typeof body?.email === 'string'
                ? body.email.trim().toLowerCase()
                : '';
        const password =
            typeof body?.password === 'string' ? body.password : '';

        if (!name || [...name].length > 255) {
            fail(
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

        if ([...email].length > 255 || !validator.isEmail(email)) {
            fail(
                'email',
                validationMessage(
                    locale,
                    'email',
                    !email
                        ? 'required'
                        : [...email].length > 255
                          ? 'max'
                          : 'email',
                    255,
                ),
            );

            return;
        }

        const passwordFailure = await this.policy.failure(password);

        if (passwordFailure) {
            fail(
                'password',
                validationMessage(
                    locale,
                    'password',
                    passwordFailure,
                    passwordFailure === 'max'
                        ? 128
                        : this.policy.production
                          ? 12
                          : 8,
                ),
            );

            return;
        }

        if (body?.password_confirmation !== password) {
            fail(
                'password',
                validationMessage(locale, 'password', 'confirmed'),
            );

            return;
        }

        const token =
            typeof body?.installation_token === 'string'
                ? body.installation_token
                : '';
        const result = await this.registration.register({
            name,
            email,
            password,
            token,
            locale,
        });

        if ('error' in result) {
            fail(
                result.error === 'owner' ? 'email' : 'installation_token',
                text[result.error],
            );

            return;
        }

        await this.flow.completeLogin(request, response, result.user, false);
    }
}
