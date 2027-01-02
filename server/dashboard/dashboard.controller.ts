import { Controller, Get, Inject, Req, Res } from '@nestjs/common';
import type { Request, Response } from 'express';
import { Database } from '../database/database.js';
import { PagesService } from '../http/pages.service.js';
import { OrganizationsModel } from '../models/organizations.model.js';
import { DashboardService } from './dashboard.service.js';

@Controller()
export class DashboardController {
    private readonly pages: PagesService;
    private readonly organizations: OrganizationsModel;
    constructor(
        @Inject(Database) database: Database,
        @Inject(DashboardService) private readonly dashboard: DashboardService,
    ) {
        this.pages = new PagesService(database);
        this.organizations = new OrganizationsModel(database);
    }

    @Get('/dashboard')
    async show(
        @Req() request: Request,
        @Res() response: Response,
    ): Promise<void> {
        if (!request.authUser) {
            request.session.intended = '/dashboard';
            response.redirect(303, '/login');

            return;
        }

        if (!(await this.organizations.setupComplete())) {
            response.redirect(303, '/setup');

            return;
        }

        await this.pages.render(
            request,
            response,
            'dashboard',
            await this.dashboard.data(),
        );
    }
}
