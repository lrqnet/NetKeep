import {
    Controller,
    Delete,
    Get,
    Post,
    Inject,
    Param,
    Req,
    Res,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import { PasskeysService } from './passkeys.service.js';

import { PasskeyRegistrationService } from './passkey-registration.service.js';
import { AuthenticationService } from './authentication.service.js';

@Controller()
export class PasskeysController {
    constructor(
        @Inject(PasskeysService) private readonly passkeys: PasskeysService,
        @Inject(PasskeyRegistrationService)
        private readonly registration: PasskeyRegistrationService,
        @Inject(AuthenticationService)
        private readonly authentication: AuthenticationService,
    ) {}

    private authorized(request: Request, response: Response): boolean {
        response.setHeader('Cache-Control', 'no-store, private');

        if (!request.authUser) {
            response.status(401).json({ message: 'Unauthenticated.' });

            return false;
        }

        const timeout = Number(process.env.AUTH_PASSWORD_TIMEOUT ?? 900);
        const elapsed = Date.now() - (request.session.confirmedAt ?? 0);

        if (
            !Number.isFinite(timeout) ||
            timeout <= 0 ||
            elapsed < 0 ||
            elapsed >= timeout * 1000
        ) {
            if (
                request.get('X-Inertia') === 'true' ||
                request.accepts(['html', 'json']) === 'html'
            ) {
                request.session.intended = '/settings/security';
                response.redirect(303, '/user/confirm-password');
            } else {
                response
                    .status(423)
                    .json({ message: 'Password confirmation required.' });
            }

            return false;
        }

        return true;
    }

    private async registrationAllowed(
        request: Request,
        response: Response,
    ): Promise<boolean> {
        if (!this.authorized(request, response)) {
            return false;
        }

        if (!request.canonicalOrigin) {
            response.sendStatus(403);

            return false;
        }

        if (
            !(await this.authentication.allowAttempt(
                'passkeys',
                `${request.sessionID}|${request.ip}`,
                10,
            ))
        ) {
            response.sendStatus(429);

            return false;
        }

        return true;
    }

    @Get('/user/passkeys/options')
    async options(
        @Req() request: Request,
        @Res() response: Response,
    ): Promise<void> {
        if (!(await this.registrationAllowed(request, response))) {
            return;
        }

        response.json({
            options: await this.registration.options(
                request.sessionID,
                request.canonicalOrigin!,
                request.authUser!,
            ),
        });
    }

    @Post('/user/passkeys')
    async register(
        @Req() request: Request,
        @Res() response: Response,
    ): Promise<void> {
        if (!(await this.registrationAllowed(request, response))) {
            return;
        }

        const created = await this.registration.register(
            request.sessionID,
            request.canonicalOrigin!,
            request.authUser!,
            request.body?.name,
            request.body?.credential,
            {
                ip: request.ip ?? null,
                userAgent: request.get('User-Agent') ?? '',
            },
        );

        if (!created) {
            response.status(422).json({
                message: 'Unable to register passkey. Please try again.',
                errors: {
                    credential: [
                        'Unable to register passkey. Please try again.',
                    ],
                },
            });

            return;
        }

        if (
            request.get('X-Inertia') === 'true' ||
            request.accepts(['html', 'json']) === 'html'
        ) {
            response.redirect(303, '/settings/security');
        } else {
            response
                .status(200)
                .json({ status: 'passkey-registered', ...created });
        }
    }

    @Delete('/user/passkeys/:id')
    async remove(
        @Param('id') id: string,
        @Req() request: Request,
        @Res() response: Response,
    ): Promise<void> {
        if (!this.authorized(request, response)) {
            return;
        }

        if (!/^[1-9]\d{0,18}$/.test(id) || BigInt(id) > 9223372036854775807n) {
            response.sendStatus(404);

            return;
        }

        const result = await this.passkeys.remove(request.authUser!, id, {
            ip: request.ip ?? null,
            userAgent: request.get('User-Agent') ?? '',
        });

        if (result !== 'deleted') {
            response.sendStatus(
                result === 'missing' ? 404 : result === 'stale' ? 401 : 403,
            );

            return;
        }

        if (
            request.get('X-Inertia') === 'true' ||
            request.accepts(['html', 'json']) === 'html'
        ) {
            response.redirect(303, '/settings/security');
        } else {
            response.json({ status: 'passkey-deleted' });
        }
    }
}
