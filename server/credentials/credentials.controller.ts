import {
    Controller,
    Get,
    Post,
    Put,
    Patch,
    Delete,
    Param,
    Inject,
    Req,
    Res,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import { validationMessage } from '../auth/validation-messages.js';
import { Database } from '../database/database.js';
import { PagesService } from '../http/pages.service.js';
import { OrganizationsModel } from '../models/organizations.model.js';
import { isAuthorized } from '../security/authorization.js';
import { CredentialsService } from './credentials.service.js';
import { CredentialSyncService } from './credential-sync.service.js';
import { credentialInput } from './credential-input.js';

const messages = {
    pt_BR: {
        created: 'Perfil de credenciais criado.',
        updated: 'Perfil de credenciais atualizado.',
        deleted: 'Perfil de credenciais removido.',
        in_use: 'O perfil ainda está associado a equipamentos.',
        pending:
            'A alteração foi salva, mas a sincronização com o coletor falhou.',
    },
    en: {
        created: 'Credential profile created.',
        updated: 'Credential profile updated.',
        deleted: 'Credential profile removed.',
        in_use: 'This profile is still assigned to devices.',
        pending:
            'The change was saved, but synchronization with the collector failed.',
    },
    es: {
        created: 'Perfil de credenciales creado.',
        updated: 'Perfil de credenciales actualizado.',
        deleted: 'Perfil de credenciales eliminado.',
        in_use: 'El perfil todavía está asignado a equipos.',
        pending:
            'El cambio fue guardado, pero la sincronización con el colector falló.',
    },
};

@Controller()
export class CredentialsController {
    private readonly pages: PagesService;
    private readonly organizations: OrganizationsModel;
    constructor(
        @Inject(Database) database: Database,
        @Inject(CredentialsService)
        private readonly credentials: CredentialsService,
        @Inject(CredentialSyncService)
        private readonly synchronization: CredentialSyncService,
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
            request.session.intended = '/credentials';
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

    @Get('/credentials')
    async index(
        @Req() request: Request,
        @Res() response: Response,
    ): Promise<void> {
        if (!(await this.authorized(request, response))) {
            return;
        }

        await this.pages.render(request, response, 'credentials/index', {
            profiles: await this.credentials.list(),
        });
    }

    @Post('/credentials')
    async create(
        @Req() request: Request,
        @Res() response: Response,
    ): Promise<void> {
        await this.save(request, response);
    }

    @Put('/credentials/:id')
    async update(
        @Param('id') id: string,
        @Req() request: Request,
        @Res() response: Response,
    ): Promise<void> {
        await this.save(request, response, id);
    }

    @Patch('/credentials/:id')
    async patch(
        @Param('id') id: string,
        @Req() request: Request,
        @Res() response: Response,
    ): Promise<void> {
        await this.save(request, response, id);
    }

    @Delete('/credentials/:id')
    async remove(
        @Param('id') id: string,
        @Req() request: Request,
        @Res() response: Response,
    ): Promise<void> {
        if (
            !(await this.authorized(request, response)) ||
            !this.validId(id, response)
        ) {
            return;
        }

        const result = await this.credentials.remove(
            request.authUser!,
            id,
            this.context(request),
        );

        if (result === 'in_use') {
            response
                .status(422)
                .json({ message: this.messages(request).in_use });

            return;
        }

        if (result !== 'deleted') {
            response.sendStatus(result === 'missing' ? 404 : 403);

            return;
        }

        await this.completed(request, response, id, 'deleted');
    }

    private async save(
        request: Request,
        response: Response,
        id?: string,
    ): Promise<void> {
        if (
            !(await this.authorized(request, response)) ||
            (id !== undefined && !this.validId(id, response))
        ) {
            return;
        }

        const locale = this.pages.locale(request);
        const input = credentialInput(
            (request.body ?? {}) as Record<string, unknown>,
            id !== undefined,
        );

        if ('error' in input) {
            this.fail(
                request,
                response,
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

        const result =
            id === undefined
                ? await this.credentials.create(
                      request.authUser!,
                      input.value,
                      this.context(request),
                  )
                : await this.credentials.update(
                      request.authUser!,
                      id,
                      input.value,
                      this.context(request),
                  );

        if ('error' in result) {
            if (result.error === 'duplicate') {
                this.fail(
                    request,
                    response,
                    'name',
                    validationMessage(locale, 'name', 'unique'),
                );
            } else {
                response.sendStatus(result.error === 'missing' ? 404 : 403);
            }

            return;
        }

        await this.completed(
            request,
            response,
            'id' in result ? result.id : id!,
            id === undefined ? 'created' : 'updated',
        );
    }

    private validId(id: string, response: Response): boolean {
        if (!/^[1-9]\d{0,18}$/u.test(id) || BigInt(id) > 9223372036854775807n) {
            response.sendStatus(404);

            return false;
        }

        return true;
    }

    private messages(request: Request) {
        const locale = this.pages.locale(request);

        return messages[locale === 'pt_BR' || locale === 'es' ? locale : 'en'];
    }

    private context(request: Request) {
        return {
            ip: request.ip ?? null,
            userAgent: request.get('User-Agent') ?? '',
        };
    }

    private fail(
        request: Request,
        response: Response,
        field: string,
        message: string,
    ): void {
        if (
            !request.get('X-Inertia') &&
            request.accepts(['html', 'json']) === 'json'
        ) {
            response
                .status(422)
                .json({ message, errors: { [field]: [message] } });
        } else {
            request.session.errors = { [field]: message };
            response.redirect(303, '/credentials');
        }
    }

    private async completed(
        request: Request,
        response: Response,
        id: string,
        action: 'created' | 'updated' | 'deleted',
    ): Promise<void> {
        const synchronized = await this.synchronization.synchronize(id);
        const text = this.messages(request);
        request.session.flash = {
            toast: {
                type: synchronized ? 'success' : 'warning',
                message: synchronized ? text[action] : text.pending,
            },
        };
        response.redirect(303, '/credentials');
    }
}
