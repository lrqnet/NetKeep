import { Controller, Get, Inject, Param, Req, Res } from '@nestjs/common';
import type { Request, Response } from 'express';
import { Database } from '../database/database.js';
import { OrganizationsModel } from '../models/organizations.model.js';
import { CollectionHistoryService } from './collection-history.service.js';

function date(value: unknown): value is string | undefined {
    if (value === undefined || value === '') {
        return true;
    }

    if (
        typeof value !== 'string' ||
        !/^(?!0000)\d{4}-\d{2}-\d{2}$/u.test(value)
    ) {
        return false;
    }

    const parsed = new Date(value + 'T00:00:00Z');

    return (
        Number.isFinite(parsed.getTime()) &&
        parsed.toISOString().slice(0, 10) === value
    );
}

@Controller()
export class CollectionHistoryController {
    private readonly organizations: OrganizationsModel;
    constructor(
        @Inject(Database) database: Database,
        @Inject(CollectionHistoryService)
        private readonly history: CollectionHistoryService,
    ) {
        this.organizations = new OrganizationsModel(database);
    }

    private async authorized(
        request: Request,
        response: Response,
    ): Promise<boolean> {
        response.setHeader('Cache-Control', 'no-store, private');

        if (!request.authUser) {
            response.redirect(303, '/login');

            return false;
        }

        if (!(await this.organizations.setupComplete())) {
            response.redirect(303, '/setup');

            return false;
        }

        return true;
    }

    @Get('/devices/:id/collection-runs')
    async index(
        @Param('id') id: string,
        @Req() request: Request,
        @Res() response: Response,
    ): Promise<void> {
        if (!(await this.authorized(request, response))) {
            return;
        }

        if (!/^[1-9]\d{0,18}$/u.test(id) || BigInt(id) > 9223372036854775807n) {
            response.sendStatus(404);

            return;
        }

        const {
            status = '',
            origin = '',
            from,
            to,
            page = '1',
        } = request.query;

        if (
            Object.keys(request.query).some((key) =>
                /^(status|origin|from|to|page)\[/u.test(key),
            ) ||
            typeof status !== 'string' ||
            ![
                '',
                'queued',
                'dispatched',
                'running',
                'succeeded',
                'failed',
                'cooldown',
                'cancelled',
            ].includes(status) ||
            typeof origin !== 'string' ||
            ![
                '',
                'manual',
                'scheduled',
                'retry',
                'model_test',
                'diagnostic',
            ].includes(origin) ||
            !date(from) ||
            !date(to) ||
            (from && to && from > to) ||
            typeof page !== 'string' ||
            !/^[1-9]\d{0,8}$/u.test(page)
        ) {
            response.sendStatus(422);

            return;
        }

        const result = await this.history.page(
            id,
            {
                status: status || null,
                origin: origin || null,
                from: from || null,
                to: to || null,
                page: Number(page),
            },
            request.authUser!,
        );

        if (!result) {
            response.sendStatus(404);

            return;
        }

        response.json(result);
    }

    @Get('/collection-runs/:uuid/events')
    async events(
        @Param('uuid') uuid: string,
        @Req() request: Request,
        @Res() response: Response,
    ): Promise<void> {
        if (!(await this.authorized(request, response))) {
            return;
        }

        if (
            !/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/iu.test(
                uuid,
            )
        ) {
            response.sendStatus(404);

            return;
        }

        const after = request.query.after ?? '0';

        if (
            typeof after !== 'string' ||
            !/^\d{1,19}$/u.test(after) ||
            BigInt(after) > 9223372036854775807n
        ) {
            response.sendStatus(422);

            return;
        }

        const result = await this.history.events(
            uuid,
            after,
            request.authUser!,
        );

        if (!result) {
            response.sendStatus(404);

            return;
        }

        response.json(result);
    }
}
