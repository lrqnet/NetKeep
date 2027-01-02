import { randomBytes } from 'node:crypto';
import type { Request, Response } from 'express';
import type { Database } from '../database/database.js';
import { PagesService } from '../http/pages.service.js';
import { localRedirect } from '../http/local-redirect.js';
import type { AuthUser } from '../models/users.model.js';
import type { AuthenticationService } from './authentication.service.js';
import { authenticationVersion } from './authentication.service.js';
const messages: Record<
    string,
    { failed: string; password: string; throttle: string; code: string }
> = {
    en: {
        failed: 'These credentials do not match our records.',
        password: 'The provided password is incorrect.',
        throttle: 'Too many sign-in attempts. Please try again in 60 seconds.',
        code: 'The provided two factor authentication code was invalid.',
    },
    pt_BR: {
        failed: 'Estas credenciais não correspondem aos nossos registros.',
        password: 'A senha informada está incorreta.',
        throttle:
            'Muitas tentativas de acesso. Tente novamente em 60 segundos.',
        code: 'O código de autenticação de dois fatores informado é inválido.',
    },
    es: {
        failed: 'Estas credenciales no coinciden con nuestros registros.',
        password: 'La contraseña ingresada es incorrecta.',
        throttle:
            'Demasiados intentos de acceso. Inténtalo de nuevo en 60 segundos.',
        code: 'El código de autenticación de dos factores proporcionado no es válido.',
    },
};

export class AuthenticationFlow {
    private readonly pages: PagesService;
    constructor(
        database: Database,
        private readonly authentication: AuthenticationService,
    ) {
        this.pages = new PagesService(database);
    }
    pending(request: Request): string | null {
        return request.session.pendingSince &&
            request.session.pendingSince > Date.now() - 300000
            ? (request.session.pendingUserId ?? null)
            : null;
    }

    text(request: Request): (typeof messages)[string] {
        return messages[this.pages.locale(request)] ?? messages.en!;
    }

    fail(
        request: Request,
        response: Response,
        target: string,
        field: string,
        message: string,
        status = 422,
    ): void {
        if (
            request.accepts(['html', 'json']) === 'json' &&
            !request.get('X-Inertia')
        ) {
            response
                .status(status)
                .json({ message, errors: { [field]: [message] } });

            return;
        }

        request.session.errors = { [field]: message };
        response.redirect(303, target);
    }

    async regenerate(request: Request, response: Response): Promise<void> {
        const locale = request.session.locale;
        const intended = request.session.intended;
        await new Promise<void>((resolve, reject) =>
            request.session.regenerate((error: unknown) =>
                error
                    ? reject(new Error('session_rotation_failed'))
                    : resolve(),
            ),
        );
        request.session.locale = locale;
        request.session.intended = intended;
        request.session.csrf = randomBytes(32).toString('hex');
        response.cookie('XSRF-TOKEN', request.session.csrf, {
            path: '/',
            sameSite: 'lax',
            secure: request.session.cookie.secure === true,
        });
    }

    async completeLogin(
        request: Request,
        response: Response,
        user: AuthUser,
        remember: boolean,
        jsonRedirect = false,
    ): Promise<void> {
        await this.authentication.recordLogin(user, request);
        await this.regenerate(request, response);
        request.session.userId = user.id;
        request.session.authenticationVersion = authenticationVersion(user);

        if (remember && !request.unsafeHttpIpLogin) {
            request.session.cookie.maxAge = 576000 * 60000;
        }

        const intended = request.session.intended;
        delete request.session.intended;
        const target = localRedirect(intended, '/dashboard');

        if (
            jsonRedirect &&
            !request.get('X-Inertia') &&
            request.accepts(['html', 'json']) === 'json'
        ) {
            response.status(200).json({ redirect: target });
        } else {
            response.redirect(303, target);
        }
    }
}
