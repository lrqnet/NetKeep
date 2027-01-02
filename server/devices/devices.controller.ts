import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import {
    Controller,
    Get,
    Post,
    Put,
    Patch,
    Delete,
    UploadedFile,
    UseInterceptors,
    Param,
    Inject,
    Req,
    Res,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import type { Request, Response } from 'express';
import { Database } from '../database/database.js';
import { PagesService } from '../http/pages.service.js';
import { OrganizationsModel } from '../models/organizations.model.js';
import { isAuthorized } from '../security/authorization.js';
import { validationMessage } from '../auth/validation-messages.js';
import { CredentialSyncService } from '../credentials/credential-sync.service.js';
import { AuthenticationService } from '../auth/authentication.service.js';
import { deviceInput } from './device-input.js';
import { DeviceApprovalService } from './device-approval.service.js';
import { approvalMessages } from './approval-messages.js';
import { DevicesService } from './devices.service.js';

@Controller()
export class DevicesController {
    private readonly pages: PagesService;
    private readonly organizations: OrganizationsModel;
    constructor(
        @Inject(Database) database: Database,
        @Inject(DevicesService) private readonly devices: DevicesService,
        @Inject(DeviceApprovalService)
        private readonly approvals: DeviceApprovalService,
        @Inject(AuthenticationService)
        private readonly authentication: AuthenticationService,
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
            request.session.intended = request.path;
            response.redirect(303, '/login');

            return false;
        }

        if (!(await this.organizations.setupComplete())) {
            response.redirect(303, '/setup');

            return false;
        }

        return true;
    }

    @Post('/devices/import')
    @UseInterceptors(
        FileInterceptor('file', {
            limits: {
                fileSize: 5 * 1024 * 1024,
                files: 1,
                fields: 4,
                parts: 5,
                fieldSize: 4096,
            },
        }),
    )
    async importCsv(
        @UploadedFile()
        file: { buffer: Buffer; originalname: string } | undefined,
        @Req() request: Request,
        @Res() response: Response,
    ): Promise<void> {
        if (!(await this.authorized(request, response))) {
            return;
        }

        if (!isAuthorized(request.authUser, 'inventory')) {
            response.sendStatus(403);

            return;
        }

        const locale = this.pages.locale(request);
        const messages =
            locale === 'pt_BR'
                ? {
                      file: 'Não foi possível ler o arquivo CSV.',
                      missing_columns:
                          'O arquivo CSV não contém todas as colunas obrigatórias.',
                      duplicate_columns:
                          'O arquivo CSV contém colunas duplicadas.',
                      record_limit:
                          'Cada importação CSV está limitada a 10.000 registros.',
                      invalid:
                          'Foram encontradas :count linhas CSV inválidas. Nenhum registro foi ativado.',
                      success: ':count equipamentos importados.',
                      warning:
                          'A alteração foi salva, mas a sincronização com o coletor falhou.',
                  }
                : locale === 'es'
                  ? {
                        file: 'No se pudo leer el archivo CSV.',
                        missing_columns:
                            'El archivo CSV no contiene todas las columnas obligatorias.',
                        duplicate_columns:
                            'El archivo CSV contiene columnas duplicadas.',
                        record_limit:
                            'Cada importación CSV está limitada a 10.000 registros.',
                        invalid:
                            'Se encontraron :count filas CSV no válidas. Ningún registro fue activado.',
                        success: ':count equipos importados.',
                        warning:
                            'El cambio fue guardado, pero la sincronización con el colector falló.',
                    }
                  : {
                        file: 'The CSV file could not be read.',
                        missing_columns:
                            'The CSV file does not contain all required columns.',
                        duplicate_columns:
                            'The CSV file contains duplicate columns.',
                        record_limit:
                            'A CSV import is limited to 10,000 records.',
                        invalid:
                            ':count invalid CSV rows were found. No records were activated.',
                        success: ':count devices imported.',
                        warning:
                            'The change was saved, but synchronization with the collector failed.',
                    };

        if (!file || !/\.(csv|txt)$/iu.test(file.originalname)) {
            request.session.errors = { file: messages.file };
            response.redirect(303, '/devices');

            return;
        }

        let content: string;

        try {
            content = new TextDecoder('utf-8', { fatal: true }).decode(
                file.buffer,
            );
        } catch {
            response.status(422).json({ message: messages.file });

            return;
        }

        const result = await this.devices.importCsv(
            request.authUser!,
            content,
            {
                ip: request.ip ?? null,
                userAgent: request.get('User-Agent') ?? '',
            },
        );

        if ('error' in result) {
            response.status(422).json({
                message:
                    result.error === 'duplicate_columns' ||
                    result.error === 'missing_columns' ||
                    result.error === 'record_limit'
                        ? messages[result.error]
                        : messages.file,
            });

            return;
        }

        if ('forbidden' in result) {
            response.sendStatus(403);

            return;
        }

        const synchronized =
            result.imported === 0 ||
            (await this.synchronization.refreshHosts());

        if (result.invalidRows) {
            request.session.errors = {
                file: messages.invalid.replace(
                    ':count',
                    String(result.invalidRows),
                ),
            };
        }

        if (!synchronized || !result.invalidRows) {
            request.session.flash = {
                toast: {
                    type: synchronized ? 'success' : 'warning',
                    message: synchronized
                        ? messages.success.replace(
                              ':count',
                              String(result.imported),
                          )
                        : messages.warning,
                },
            };
        }

        response.redirect(303, '/devices');
    }

    @Get('/devices/export')
    async exportCsv(
        @Req() request: Request,
        @Res() response: Response,
    ): Promise<void> {
        if (!(await this.authorized(request, response))) {
            return;
        }

        response.setHeader('Content-Type', 'text/csv; charset=UTF-8');
        response.setHeader(
            'Content-Disposition',
            'attachment; filename="netkeep-devices.csv"',
        );
        await pipeline(
            Readable.from(
                this.devices.exportCsv(
                    request.authUser!,
                    this.pages.locale(request),
                    {
                        ip: request.ip ?? null,
                        userAgent: request.get('User-Agent') ?? '',
                    },
                ),
                { objectMode: false },
            ),
            response,
        );
    }

    @Post('/devices')
    async create(
        @Req() request: Request,
        @Res() response: Response,
    ): Promise<void> {
        if (!(await this.authorized(request, response))) {
            return;
        }

        if (!isAuthorized(request.authUser, 'inventory')) {
            response.sendStatus(403);

            return;
        }

        const input = deviceInput(
            (request.body ?? {}) as Record<string, unknown>,
        );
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
                response.redirect(303, '/devices');
            }
        };

        if ('error' in input) {
            fail(
                input.error.field,
                validationMessage(
                    locale,
                    input.error.field,
                    input.error.rule,
                    input.error.bound,
                    input.error.upperBound,
                ),
            );

            return;
        }

        const result = await this.devices.create(
            request.authUser!,
            input.value,
            {
                ip: request.ip ?? null,
                userAgent: request.get('User-Agent') ?? '',
            },
        );

        if ('forbidden' in result) {
            response.sendStatus(403);

            return;
        }

        if ('field' in result) {
            fail(
                result.field,
                validationMessage(locale, result.field, result.rule),
            );

            return;
        }

        request.session.flash = {
            toast: {
                type: 'success',
                message:
                    locale === 'pt_BR'
                        ? 'Equipamento adicionado.'
                        : locale === 'es'
                          ? 'Equipo agregado.'
                          : 'Device added.',
            },
        };
        response.redirect(303, '/devices');
    }

    @Post('/devices/:id/approve')
    async approve(
        @Param('id') id: string,
        @Req() request: Request,
        @Res() response: Response,
    ): Promise<void> {
        if (!(await this.authorized(request, response))) {
            return;
        }

        if (!isAuthorized(request.authUser, 'system')) {
            response.sendStatus(403);

            return;
        }

        if (!/^[1-9]\d{0,18}$/u.test(id) || BigInt(id) > 9223372036854775807n) {
            response.sendStatus(404);

            return;
        }

        const destination =
            request.get('Referer')?.split('?')[0] ===
            `${request.protocol}://${request.get('host')}/devices/${id}/edit`
                ? `/devices/${id}/edit`
                : '/devices';
        const timeout = Number(process.env.AUTH_PASSWORD_TIMEOUT ?? 900);
        const elapsed = Date.now() - (request.session.confirmedAt ?? 0);

        if (
            !Number.isFinite(timeout) ||
            timeout <= 0 ||
            elapsed < 0 ||
            elapsed >= timeout * 1000
        ) {
            if (
                !request.get('X-Inertia') &&
                request.accepts(['html', 'json']) === 'json'
            ) {
                response
                    .status(423)
                    .json({ message: 'Password confirmation required.' });
            } else {
                request.session.intended = destination;
                response.redirect(303, '/user/confirm-password');
            }

            return;
        }

        if (
            !(await this.authentication.allowAttempt(
                'device-approval',
                request.authUser!.id,
                10,
            ))
        ) {
            response.sendStatus(429);

            return;
        }

        const result = await this.approvals.approve(request.authUser!, id, {
            ip: request.ip ?? null,
            userAgent: request.get('User-Agent') ?? '',
        });
        const locale = this.pages.locale(request);
        const messages =
            approvalMessages[
                locale === 'pt_BR' || locale === 'es' ? locale : 'en'
            ];

        if ('error' in result) {
            if (result.error === 'forbidden' || result.error === 'missing') {
                response.sendStatus(result.error === 'missing' ? 404 : 403);

                return;
            }

            const key =
                result.error === 'transport_invalid' ||
                result.error === 'model_source_invalid'
                    ? 'driver_not_reviewed'
                    : result.error;

            if (key === 'ssh_host_key_unavailable') {
                request.session.flash = {
                    toast: { type: 'error', message: messages[key] },
                };
                response.redirect(303, destination);

                return;
            }

            response
                .status(key === 'approval_engine_failed' ? 503 : 422)
                .json({ message: messages[key] });

            return;
        }

        request.session.flash = {
            toast: { type: 'success', message: messages.approved },
        };
        response.redirect(303, destination);
    }

    @Post('/devices/:id/revoke-approval')
    async revokeApproval(
        @Param('id') id: string,
        @Req() request: Request,
        @Res() response: Response,
    ): Promise<void> {
        if (!(await this.authorized(request, response))) {
            return;
        }

        if (!isAuthorized(request.authUser, 'system')) {
            response.sendStatus(403);

            return;
        }

        if (!/^[1-9]\d{0,18}$/u.test(id) || BigInt(id) > 9223372036854775807n) {
            response.sendStatus(404);

            return;
        }

        const destination =
            request.get('Referer')?.split('?')[0] ===
            `${request.protocol}://${request.get('host')}/devices/${id}/edit`
                ? `/devices/${id}/edit`
                : '/devices';
        const timeout = Number(process.env.AUTH_PASSWORD_TIMEOUT ?? 900);
        const elapsed = Date.now() - (request.session.confirmedAt ?? 0);

        if (
            !Number.isFinite(timeout) ||
            timeout <= 0 ||
            elapsed < 0 ||
            elapsed >= timeout * 1000
        ) {
            if (
                !request.get('X-Inertia') &&
                request.accepts(['html', 'json']) === 'json'
            ) {
                response
                    .status(423)
                    .json({ message: 'Password confirmation required.' });
            } else {
                request.session.intended = destination;
                response.redirect(303, '/user/confirm-password');
            }

            return;
        }

        const result = await this.devices.revokeApproval(
            request.authUser!,
            id,
            {
                ip: request.ip ?? null,
                userAgent: request.get('User-Agent') ?? '',
            },
        );

        if (result !== 'revoked') {
            response.sendStatus(result === 'missing' ? 404 : 403);

            return;
        }

        const synchronized = await this.synchronization.refreshHosts();
        const locale = this.pages.locale(request);
        const success =
            locale === 'pt_BR'
                ? 'A aprovação foi revogada e as coletas foram pausadas.'
                : locale === 'es'
                  ? 'La aprobación fue revocada y las recolecciones quedaron pausadas.'
                  : 'Device approval revoked and collections paused.';
        const warning =
            locale === 'pt_BR'
                ? 'A alteração foi salva, mas a sincronização com o coletor falhou.'
                : locale === 'es'
                  ? 'El cambio fue guardado, pero la sincronización con el colector falló.'
                  : 'The change was saved, but synchronization with the collector failed.';
        request.session.flash = {
            toast: {
                type: synchronized ? 'success' : 'warning',
                message: synchronized ? success : warning,
            },
        };
        response.redirect(303, destination);
    }

    @Delete('/devices/:id')
    async remove(
        @Param('id') id: string,
        @Req() request: Request,
        @Res() response: Response,
    ): Promise<void> {
        if (!(await this.authorized(request, response))) {
            return;
        }

        if (!isAuthorized(request.authUser, 'inventory')) {
            response.sendStatus(403);

            return;
        }

        if (!/^[1-9]\d{0,18}$/u.test(id) || BigInt(id) > 9223372036854775807n) {
            response.sendStatus(404);

            return;
        }

        const result = await this.devices.remove(request.authUser!, id, {
            ip: request.ip ?? null,
            userAgent: request.get('User-Agent') ?? '',
        });

        if (result !== 'deleted') {
            response.sendStatus(result === 'missing' ? 404 : 403);

            return;
        }

        const locale = this.pages.locale(request);
        const synchronized = await this.synchronization.refreshHosts();
        const success =
            locale === 'pt_BR'
                ? 'Equipamento desativado. O histórico foi preservado.'
                : locale === 'es'
                  ? 'Equipo desactivado. Su historial fue conservado.'
                  : 'Device disabled. Its history was preserved.';
        const warning =
            locale === 'pt_BR'
                ? 'A alteração foi salva, mas a sincronização com o coletor falhou.'
                : locale === 'es'
                  ? 'El cambio fue guardado, pero la sincronización con el colector falló.'
                  : 'The change was saved, but synchronization with the collector failed.';
        request.session.flash = {
            toast: {
                type: synchronized ? 'success' : 'warning',
                message: synchronized ? success : warning,
            },
        };
        response.redirect(303, '/devices');
    }

    @Put('/devices/:id')
    async update(
        @Param('id') id: string,
        @Req() request: Request,
        @Res() response: Response,
    ): Promise<void> {
        await this.saveUpdate(id, request, response);
    }

    @Patch('/devices/:id')
    async patch(
        @Param('id') id: string,
        @Req() request: Request,
        @Res() response: Response,
    ): Promise<void> {
        await this.saveUpdate(id, request, response);
    }

    private async saveUpdate(
        id: string,
        request: Request,
        response: Response,
    ): Promise<void> {
        if (!(await this.authorized(request, response))) {
            return;
        }

        if (!isAuthorized(request.authUser, 'inventory')) {
            response.sendStatus(403);

            return;
        }

        if (!/^[1-9]\d{0,18}$/u.test(id) || BigInt(id) > 9223372036854775807n) {
            response.sendStatus(404);

            return;
        }

        const destination = `/devices/${id}/edit`;
        const input = deviceInput(
            (request.body ?? {}) as Record<string, unknown>,
        );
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
                response.redirect(303, destination);
            }
        };

        if ('error' in input) {
            fail(
                input.error.field,
                validationMessage(
                    locale,
                    input.error.field,
                    input.error.rule,
                    input.error.bound,
                    input.error.upperBound,
                ),
            );

            return;
        }

        const result = await this.devices.update(
            request.authUser!,
            id,
            input.value,
            {
                ip: request.ip ?? null,
                userAgent: request.get('User-Agent') ?? '',
            },
        );

        if ('forbidden' in result || 'missing' in result) {
            response.sendStatus('missing' in result ? 404 : 403);

            return;
        }

        if ('field' in result) {
            fail(
                result.field,
                validationMessage(locale, result.field, result.rule),
            );

            return;
        }

        const synchronized =
            !result.invalidated || (await this.synchronization.refreshHosts());
        const success =
            locale === 'pt_BR'
                ? 'Equipamento atualizado.'
                : locale === 'es'
                  ? 'Equipo actualizado.'
                  : 'Device updated.';
        const warning =
            locale === 'pt_BR'
                ? 'A alteração foi salva, mas a sincronização com o coletor falhou.'
                : locale === 'es'
                  ? 'El cambio fue guardado, pero la sincronización con el colector falló.'
                  : 'The change was saved, but synchronization with the collector failed.';
        request.session.flash = {
            toast: {
                type: synchronized ? 'success' : 'warning',
                message: synchronized ? success : warning,
            },
        };
        response.redirect(303, destination);
    }

    @Get('/devices/:id/edit')
    async edit(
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

        const data = await this.devices.edit(id);

        if (!data) {
            response.sendStatus(404);

            return;
        }

        await this.pages.render(request, response, 'devices/edit', {
            ...data,
            canManage: isAuthorized(request.authUser, 'inventory'),
            canApprove: isAuthorized(request.authUser, 'system'),
            initialTab:
                request.query.tab === 'collections'
                    ? 'collections'
                    : 'configuration',
        });
    }

    @Get('/devices')
    async index(
        @Req() request: Request,
        @Res() response: Response,
    ): Promise<void> {
        if (!(await this.authorized(request, response))) {
            return;
        }

        const search = request.query.search ?? '';
        const page = request.query.page ?? '1';

        if (
            typeof search !== 'string' ||
            search.length > 255 ||
            typeof page !== 'string' ||
            !/^[1-9]\d{0,8}$/u.test(page)
        ) {
            response.sendStatus(422);

            return;
        }

        await this.pages.render(request, response, 'devices/index', {
            ...(await this.devices.page(search.trim(), Number(page))),
            canManage: isAuthorized(request.authUser, 'inventory'),
            canApprove: isAuthorized(request.authUser, 'system'),
        });
    }
}
