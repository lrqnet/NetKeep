import { Controller, Get, Inject, Req, Res } from '@nestjs/common';
import type { Request, Response } from 'express';
import { Database } from '../database/database.js';
import { PagesService } from '../http/pages.service.js';
import { OrganizationsModel } from '../models/organizations.model.js';
import { isAuthorized } from '../security/authorization.js';
import { AuditService } from './audit.service.js';

@Controller()
export class AuditController {
    private readonly pages: PagesService;
    private readonly organizations: OrganizationsModel;
    constructor(
        @Inject(Database) database: Database,
        @Inject(AuditService) private readonly audit: AuditService,
    ) {
        this.pages = new PagesService(database);
        this.organizations = new OrganizationsModel(database);
    }

    @Get('/audit')
    async index(
        @Req() request: Request,
        @Res() response: Response,
    ): Promise<void> {
        response.setHeader('Cache-Control', 'no-store, private');

        if (!request.authUser) {
            request.session.intended = '/audit';
            response.redirect(303, '/login');

            return;
        }

        if (!(await this.organizations.setupComplete())) {
            response.redirect(303, '/setup');

            return;
        }

        if (!isAuthorized(request.authUser, 'system')) {
            response.sendStatus(403);

            return;
        }

        const action = request.query.action ?? '';
        const rawPage = request.query.page ?? '1';

        if (
            typeof action !== 'string' ||
            action.length > 96 ||
            typeof rawPage !== 'string' ||
            !/^[1-9]\d{0,8}$/.test(rawPage)
        ) {
            response.sendStatus(422);

            return;
        }

        await this.pages.render(request, response, 'audit/index', {
            events: await this.audit.page(action, Number(rawPage)),
        });
    }
}
