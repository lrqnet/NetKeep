import { Controller, Inject, Post, Req, Res } from '@nestjs/common';
import type { Request, Response } from 'express';
import { AuthenticationService } from '../auth/authentication.service.js';
import { OxidizedEventsService } from './oxidized-events.service.js';
import { oxidizedEventInput } from './oxidized-event-input.js';

@Controller('internal/oxidized')
export class OxidizedEventsController {
    constructor(
        @Inject(OxidizedEventsService)
        private readonly events: OxidizedEventsService,
        @Inject(AuthenticationService)
        private readonly authentication: AuthenticationService,
    ) {}

    @Post('events')
    async receive(
        @Req() request: Request,
        @Res() response: Response,
    ): Promise<void> {
        response.setHeader('Cache-Control', 'no-store');

        if (
            !(await this.authentication.allowAttempt(
                'oxidized.events',
                request.socket.remoteAddress ?? 'unknown',
                240,
            ))
        ) {
            response.status(429).json({ message: 'Too Many Requests' });

            return;
        }

        const input = oxidizedEventInput(request.body);

        if (!input) {
            response.status(422).json({ message: 'Invalid event' });

            return;
        }

        const result = await this.events.receive(input);

        if (result.status !== 202) {
            response.status(result.status).json({ message: 'Event rejected' });

            return;
        }

        response
            .status(202)
            .json({ accepted: result.accepted, event_id: input.event_id });
    }
}
