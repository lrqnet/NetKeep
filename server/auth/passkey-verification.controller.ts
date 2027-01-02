import { Controller, Get, Post, Inject, Req, Res } from '@nestjs/common';
import type { Request, Response } from 'express';
import { Database } from '../database/database.js';
import { PasskeysModel } from '../models/passkeys.model.js';
import { localRedirect } from '../http/local-redirect.js';
import {
    AuthenticationService,
    authenticationVersion,
} from './authentication.service.js';
import { AuthenticationFlow } from './authentication-flow.js';
import { PasskeyChallengesService } from './passkey-challenges.service.js';
import { PasskeyAuthenticationService } from './passkey-authentication.service.js';

type Purpose = 'login' | 'confirmation';

@Controller()
export class PasskeyVerificationController {
    private readonly flow: AuthenticationFlow;
    private readonly challenges: PasskeyChallengesService;
    private readonly verifier: PasskeyAuthenticationService;
    private readonly passkeys: PasskeysModel;
    constructor(
        @Inject(Database) database: Database,
        @Inject(AuthenticationService)
        private readonly authentication: AuthenticationService,
    ) {
        this.flow = new AuthenticationFlow(database, authentication);
        this.challenges = new PasskeyChallengesService(database);
        this.verifier = new PasskeyAuthenticationService(database);
        this.passkeys = new PasskeysModel(database);
    }

    private async allowed(
        request: Request,
        response: Response,
        purpose: Purpose,
    ): Promise<boolean> {
        response.setHeader('Cache-Control', 'no-store, private');

        if (!request.canonicalOrigin) {
            response.sendStatus(403);

            return false;
        }

        if (purpose === 'confirmation' && !request.authUser) {
            response.sendStatus(401);

            return false;
        }

        if (purpose === 'login' && request.authUser) {
            response.redirect(303, '/dashboard');

            return false;
        }

        if (
            !(await this.authentication.allowAttempt(
                'passkeys',
                `${request.sessionID}|${request.ip}`,
                10,
            ))
        ) {
            response
                .status(429)
                .json({ message: this.flow.text(request).throttle });

            return false;
        }

        return true;
    }

    private async options(
        request: Request,
        response: Response,
        purpose: Purpose,
    ): Promise<void> {
        if (!(await this.allowed(request, response, purpose))) {
            return;
        }

        const identity =
            purpose === 'login'
                ? { purpose: 'login' as const }
                : {
                      purpose: 'confirmation' as const,
                      userId: request.authUser!.id,
                      authenticationVersion: authenticationVersion(
                          request.authUser!,
                      ),
                  };
        const issued = await this.challenges.issue(
            request.sessionID,
            request.canonicalOrigin!,
            identity,
        );
        const ids =
            purpose === 'confirmation'
                ? await this.passkeys.credentialIds(request.authUser!.id)
                : [];
        response.json({
            options: {
                challenge: issued.challenge,
                rpId: issued.rp_id,
                userVerification: 'required',
                timeout: 60000,
                allowCredentials: ids.map((id) => ({ type: 'public-key', id })),
            },
        });
    }

    private async verify(
        request: Request,
        response: Response,
        purpose: Purpose,
    ): Promise<void> {
        if (!(await this.allowed(request, response, purpose))) {
            return;
        }

        const remember = request.body?.remember;
        const validRemember =
            remember === undefined ||
            [true, false, 0, 1, '0', '1'].includes(remember);
        const user = await this.verifier.authenticate(
            request.sessionID,
            purpose,
            validRemember ? request.body?.credential : null,
            request.canonicalOrigin!,
            request.authUser ?? null,
            {
                ip: request.ip ?? null,
                userAgent: request.get('User-Agent') ?? '',
            },
        );

        if (!user) {
            const message = this.flow.text(request).failed;
            response
                .status(422)
                .json({ message, errors: { credential: [message] } });

            return;
        }

        if (purpose === 'login') {
            await this.flow.completeLogin(
                request,
                response,
                user,
                remember === true || remember === 1 || remember === '1',
                true,
            );

            return;
        }

        request.session.confirmedAt = Date.now();
        const target = localRedirect(request.session.intended, '/');
        delete request.session.intended;

        if (
            !request.get('X-Inertia') &&
            request.accepts(['html', 'json']) === 'json'
        ) {
            response.status(200).json({ redirect: target });
        } else {
            response.redirect(303, target);
        }
    }

    @Get('/passkeys/login/options')
    async loginOptions(
        @Req() request: Request,
        @Res() response: Response,
    ): Promise<void> {
        await this.options(request, response, 'login');
    }
    @Post('/passkeys/login')
    async login(
        @Req() request: Request,
        @Res() response: Response,
    ): Promise<void> {
        await this.verify(request, response, 'login');
    }
    @Get('/passkeys/confirm/options')
    async confirmationOptions(
        @Req() request: Request,
        @Res() response: Response,
    ): Promise<void> {
        await this.options(request, response, 'confirmation');
    }
    @Post('/passkeys/confirm')
    async confirm(
        @Req() request: Request,
        @Res() response: Response,
    ): Promise<void> {
        await this.verify(request, response, 'confirmation');
    }
}
