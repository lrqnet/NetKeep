import {
    Controller,
    Get,
    Post,
    Delete,
    Param,
    Inject,
    Req,
    Res,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import { validationMessage } from '../auth/validation-messages.js';
import { isCatalogKind } from '../models/catalog.model.js';
import { Database } from '../database/database.js';
import { PagesService } from '../http/pages.service.js';
import { OrganizationsModel } from '../models/organizations.model.js';
import { isAuthorized } from '../security/authorization.js';
import { catalogInput } from './catalog-input.js';
import { CatalogService } from './catalog.service.js';

@Controller()
export class CatalogController {
    private readonly pages: PagesService;
    private readonly organizations: OrganizationsModel;
    constructor(
        @Inject(Database) database: Database,
        @Inject(CatalogService) private readonly catalog: CatalogService,
    ) {
        this.pages = new PagesService(database);
        this.organizations = new OrganizationsModel(database);
    }

    private async authorized(
        request: Request,
        response: Response,
    ): Promise<boolean> {
        response.setHeader('Cache-Control', 'no-store, private');

        if (!request.authUser) {
            request.session.intended = '/catalog';
            response.redirect(303, '/login');

            return false;
        }

        if (!(await this.organizations.setupComplete())) {
            response.redirect(303, '/setup');

            return false;
        }

        if (!isAuthorized(request.authUser, 'system')) {
            response.sendStatus(403);

            return false;
        }

        return true;
    }

    @Post('/catalog')
    async create(
        @Req() request: Request,
        @Res() response: Response,
    ): Promise<void> {
        if (!(await this.authorized(request, response))) {
            return;
        }

        const locale = this.pages.locale(request);
        const fail = (field: string, message: string) => {
            if (
                !request.get('X-Inertia') &&
                request.accepts(['html', 'json']) === 'json'
            ) {
                response
                    .status(422)
                    .json({ message, errors: { [field]: [message] } });
            } else {
                request.session.errors = { [field]: message };
                response.redirect(303, '/catalog');
            }
        };
        const body = request.body as Record<string, unknown> | undefined;
        const kind = typeof body?.kind === 'string' ? body.kind : '';

        if (!isCatalogKind(kind)) {
            fail(
                'kind',
                locale === 'pt_BR'
                    ? 'Tipo de catálogo inválido.'
                    : locale === 'es'
                      ? 'Tipo de catálogo no válido.'
                      : 'Invalid catalog type.',
            );

            return;
        }

        const input = catalogInput(kind, body!);

        if ('error' in input) {
            fail(
                input.error.field,
                validationMessage(
                    locale,
                    input.error.field,
                    input.error.rule,
                    input.error.bound,
                ),
            );

            return;
        }

        const result = await this.catalog.create(
            request.authUser!,
            kind,
            input.value,
            {
                ip: request.ip ?? null,
                userAgent: request.get('User-Agent') ?? '',
            },
        );

        if (result === 'forbidden') {
            response.sendStatus(403);

            return;
        }

        if (result !== 'created') {
            const field =
                result === 'manufacturer' ? 'manufacturer_id' : 'name';
            fail(
                field,
                validationMessage(
                    locale,
                    field,
                    result === 'manufacturer' ? 'exists' : 'unique',
                ),
            );

            return;
        }

        request.session.flash = {
            toast: {
                type: 'success',
                message:
                    locale === 'pt_BR'
                        ? 'Item de catálogo criado.'
                        : locale === 'es'
                          ? 'Elemento de catálogo creado.'
                          : 'Catalog item created.',
            },
        };
        response.redirect(303, '/catalog');
    }

    @Delete('/catalog/:kind/:id')
    async remove(
        @Param('kind') kind: string,
        @Param('id') id: string,
        @Req() request: Request,
        @Res() response: Response,
    ): Promise<void> {
        if (!(await this.authorized(request, response))) {
            return;
        }

        if (
            !isCatalogKind(kind) ||
            !/^[1-9]\d{0,18}$/.test(id) ||
            BigInt(id) > 9223372036854775807n
        ) {
            response.sendStatus(404);

            return;
        }

        const result = await this.catalog.remove(request.authUser!, kind, id, {
            ip: request.ip ?? null,
            userAgent: request.get('User-Agent') ?? '',
        });

        if (result !== 'deleted') {
            response.sendStatus(result === 'missing' ? 404 : 403);

            return;
        }

        const locale = this.pages.locale(request);
        request.session.flash = {
            toast: {
                type: 'success',
                message:
                    locale === 'pt_BR'
                        ? 'Item removido. Equipamentos e históricos foram preservados.'
                        : locale === 'es'
                          ? 'Elemento eliminado. Los equipos y el historial fueron conservados.'
                          : 'Item removed. Devices and history were preserved.',
            },
        };
        response.redirect(303, '/catalog');
    }

    @Get('/catalog')
    async index(
        @Req() request: Request,
        @Res() response: Response,
    ): Promise<void> {
        if (!(await this.authorized(request, response))) {
            return;
        }

        await this.pages.render(
            request,
            response,
            'catalog/index',
            await this.catalog.data(),
        );
    }
}
