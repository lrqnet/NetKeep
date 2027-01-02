import {
    Controller,
    Get,
    Post,
    Delete,
    Inject,
    Req,
    Res,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import { Database } from '../database/database.js';
import { TwoFactorService } from './two-factor.service.js';
import {
    AuthenticationService,
    authenticationVersion,
} from './authentication.service.js';
import { AuthenticationFlow } from './authentication-flow.js';

@Controller()
export class TwoFactorController {
    private readonly flow: AuthenticationFlow;
    constructor(
        @Inject(TwoFactorService) private readonly twoFactor: TwoFactorService,
        @Inject(AuthenticationService)
        private readonly authentication: AuthenticationService,
        @Inject(Database) database: Database,
    ) {
        this.flow = new AuthenticationFlow(database, authentication);
    }

    private authorize(request: Request, response: Response): boolean {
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

    @Get('/user/two-factor-secret-key')
    secret(@Req() request: Request, @Res() response: Response): void {
        if (!this.authorize(request, response)) {
            return;
        }

        const secretKey = this.twoFactor.secret(request.authUser!);

        if (!secretKey) {
            response.sendStatus(404);

            return;
        }

        response.json({ secretKey });
    }

    @Get('/user/two-factor-qr-code')
    async qrCode(
        @Req() request: Request,
        @Res() response: Response,
    ): Promise<void> {
        if (!this.authorize(request, response)) {
            return;
        }

        response.json((await this.twoFactor.qrCode(request.authUser!)) ?? []);
    }

    @Get('/user/two-factor-recovery-codes')
    codes(@Req() request: Request, @Res() response: Response): void {
        if (this.authorize(request, response)) {
            response.json(this.twoFactor.recoveryCodes(request.authUser!));
        }
    }

    @Post('/user/two-factor-authentication')
    async enable(
        @Req() request: Request,
        @Res() response: Response,
    ): Promise<void> {
        await this.change(request, response, { action: 'enable' });
    }

    @Delete('/user/two-factor-authentication')
    async disable(
        @Req() request: Request,
        @Res() response: Response,
    ): Promise<void> {
        await this.change(request, response, { action: 'disable' });
    }

    @Post('/user/confirmed-two-factor-authentication')
    async confirm(
        @Req() request: Request,
        @Res() response: Response,
    ): Promise<void> {
        await this.change(request, response, {
            action: 'confirm',
            code:
                typeof request.body?.code === 'string' ? request.body.code : '',
        });
    }

    @Post('/user/two-factor-recovery-codes')
    async regenerate(
        @Req() request: Request,
        @Res() response: Response,
    ): Promise<void> {
        await this.change(request, response, { action: 'recovery' });
    }

    private async change(
        request: Request,
        response: Response,
        change: Parameters<TwoFactorService['change']>[1],
    ): Promise<void> {
        if (!this.authorize(request, response)) {
            return;
        }

        if (
            !(await this.authentication.allowAttempt(
                'two-factor-management',
                request.authUser!.id,
                10,
            ))
        ) {
            response
                .status(429)
                .json({ message: this.flow.text(request).throttle });

            return;
        }

        const user = await this.twoFactor.change(
            request.authUser!,
            change,
            request.sessionID,
            {
                ip: request.ip ?? null,
                userAgent: request.get('User-Agent') ?? '',
            },
        );

        if (!user) {
            this.flow.fail(
                request,
                response,
                '/settings/security',
                'code',
                this.flow.text(request).code,
            );

            return;
        }

        request.session.authenticationVersion = authenticationVersion(user);

        if (
            request.get('X-Inertia') === 'true' ||
            request.accepts(['html', 'json']) === 'html'
        ) {
            response.redirect(303, '/settings/security');
        } else {
            response.status(change.action === 'enable' ? 201 : 200).json({});
        }
    }
}
