import validator from 'validator';
import {
    Controller,
    Get,
    Post,
    Put,
    Patch,
    Param,
    Inject,
    Req,
    Res,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import { UsersModel } from '../models/users.model.js';
import { AccountEmailMailer } from '../mail/account-email-mailer.js';
import { validationMessage } from '../auth/validation-messages.js';
import { Database } from '../database/database.js';
import { PagesService } from '../http/pages.service.js';
import { OrganizationsModel } from '../models/organizations.model.js';
import { isAuthorized } from '../security/authorization.js';
import type { UserUpdateInput } from './users.service.js';
import type { InvitationInput } from './users.service.js';
import { UsersService } from './users.service.js';

const invitationMessages = {
    en: {
        invite_sent: 'Invitation sent by email.',
        invite_manual:
            'The user was created, but the email could not be sent. Configure SMTP and resend password recovery.',
    },
    pt_BR: {
        invite_sent: 'Convite enviado por e-mail.',
        invite_manual:
            'O usuário foi criado, mas o e-mail não pôde ser enviado. Configure o SMTP e reenvie a recuperação de senha.',
    },
    es: {
        invite_sent: 'Invitación enviada por correo.',
        invite_manual:
            'El usuario fue creado, pero no se pudo enviar el correo. Configura SMTP y reenvía la recuperación de contraseña.',
    },
};

const ownershipMessages = {
    en: {
        already_owner: 'This user is already the owner.',
        owner_must_be_active: 'The new owner must be active.',
        ownership_transferred: 'Ownership transferred.',
    },
    pt_BR: {
        already_owner: 'Este usuário já é o proprietário.',
        owner_must_be_active: 'O novo proprietário precisa estar ativo.',
        ownership_transferred: 'Propriedade transferida.',
    },
    es: {
        already_owner: 'Este usuario ya es el propietario.',
        owner_must_be_active: 'El nuevo propietario debe estar activo.',
        ownership_transferred: 'Propiedad transferida.',
    },
};

const updateMessages = {
    en: {
        updated: 'User updated.',
        transfer_separately: 'Transfer ownership in a separate action.',
        cannot_disable_self: 'You cannot disable your own account.',
        use_transfer: 'Use the ownership transfer action.',
    },
    pt_BR: {
        updated: 'Usuário atualizado.',
        transfer_separately: 'Transfira a propriedade em uma ação separada.',
        cannot_disable_self: 'Você não pode desativar sua própria conta.',
        use_transfer: 'Use a ação de transferência de propriedade.',
    },
    es: {
        updated: 'Usuario actualizado.',
        transfer_separately: 'Transfiere la propiedad en una acción separada.',
        cannot_disable_self: 'No puedes desactivar tu propia cuenta.',
        use_transfer: 'Usa la acción de transferencia de propiedad.',
    },
};

@Controller()
export class UsersController {
    private readonly pages: PagesService;
    private readonly model: UsersModel;
    private readonly organizations: OrganizationsModel;
    constructor(
        @Inject(Database) database: Database,
        @Inject(UsersService) private readonly users: UsersService,
    ) {
        this.model = new UsersModel(database);
        this.pages = new PagesService(database);
        this.organizations = new OrganizationsModel(database);
    }

    private async authorized(
        request: Request,
        response: Response,
    ): Promise<boolean> {
        response.setHeader('Cache-Control', 'no-store, private');

        if (!request.authUser) {
            request.session.intended = '/users';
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

    @Patch('/users/:id')
    async patch(
        @Param('id') id: string,
        @Req() request: Request,
        @Res() response: Response,
    ): Promise<void> {
        await this.update(id, request, response);
    }

    @Put('/users/:id')
    async update(
        @Param('id') id: string,
        @Req() request: Request,
        @Res() response: Response,
    ): Promise<void> {
        if (!(await this.authorized(request, response))) {
            return;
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
                !request.get('X-Inertia') &&
                request.accepts(['html', 'json']) === 'json'
            ) {
                response
                    .status(423)
                    .json({ message: 'Password confirmation required.' });
            } else {
                request.session.intended = '/users';
                response.redirect(303, '/user/confirm-password');
            }

            return;
        }

        if (!/^[1-9]\d{0,18}$/.test(id) || BigInt(id) > 9223372036854775807n) {
            response.sendStatus(404);

            return;
        }

        const target = await this.model.findById(id);

        if (!target) {
            response.sendStatus(404);

            return;
        }

        const locale = this.pages.locale(request);
        const text =
            updateMessages[locale as keyof typeof updateMessages] ??
            updateMessages.en;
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
                response.redirect(303, '/users');
            }
        };
        const body = request.body as Record<string, unknown> | undefined;
        const name = typeof body?.name === 'string' ? body.name.trim() : '';
        const email =
            body?.email === undefined
                ? target.email
                : typeof body.email === 'string'
                  ? body.email.trim().toLowerCase()
                  : '';

        if (!name || [...name].length > 255) {
            fail(
                'name',
                validationMessage(
                    locale,
                    'name',
                    name ? 'max' : 'required',
                    255,
                ),
            );

            return;
        }

        if (
            email.length > 255 ||
            /\s/u.test(email) ||
            !validator.isEmail(email)
        ) {
            fail('email', validationMessage(locale, 'email', 'email'));

            return;
        }

        if (
            typeof body?.role !== 'string' ||
            !['owner', 'administrator', 'operator', 'viewer'].includes(
                body.role,
            )
        ) {
            fail('role', validationMessage(locale, 'role', 'exists'));

            return;
        }

        if (
            typeof body?.locale !== 'string' ||
            !['en', 'pt_BR', 'es'].includes(body.locale)
        ) {
            fail('locale', validationMessage(locale, 'locale', 'exists'));

            return;
        }

        if (
            ![true, false, 0, 1, '0', '1'].includes(body.is_active as boolean)
        ) {
            fail(
                'is_active',
                validationMessage(locale, 'is_active', 'boolean'),
            );

            return;
        }

        const result = await this.users.update(
            request.authUser!,
            id,
            {
                name,
                email,
                role: body.role as UserUpdateInput['role'],
                locale: body.locale,
                is_active: [true, 1, '1'].includes(body.is_active as boolean),
            },
            {
                ip: request.ip ?? null,
                userAgent: request.get('User-Agent') ?? '',
            },
        );

        if ('error' in result) {
            if (result.error === 'forbidden' || result.error === 'missing') {
                response.sendStatus(result.error === 'forbidden' ? 403 : 404);
            } else {
                fail(
                    result.error === 'duplicate' ? 'email' : 'role',
                    result.error === 'duplicate'
                        ? validationMessage(locale, 'email', 'unique')
                        : text[result.error],
                );
            }

            return;
        }

        await new AccountEmailMailer().changed(
            result.oldEmail,
            result.newEmail,
            result.locale,
        );
        request.session.flash = {
            toast: { type: 'success', message: text.updated },
        };
        response.redirect(303, '/users');
    }

    @Post('/users/:id/transfer-ownership')
    async transfer(
        @Param('id') id: string,
        @Req() request: Request,
        @Res() response: Response,
    ): Promise<void> {
        if (!(await this.authorized(request, response))) {
            return;
        }

        if (!isAuthorized(request.authUser, 'ownership')) {
            response.sendStatus(403);

            return;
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
                !request.get('X-Inertia') &&
                request.accepts(['html', 'json']) === 'json'
            ) {
                response
                    .status(423)
                    .json({ message: 'Password confirmation required.' });
            } else {
                request.session.intended = '/users';
                response.redirect(303, '/user/confirm-password');
            }

            return;
        }

        if (!/^[1-9]\d{0,18}$/.test(id) || BigInt(id) > 9223372036854775807n) {
            response.sendStatus(404);

            return;
        }

        const result = await this.users.transferOwnership(
            request.authUser!,
            id,
            {
                ip: request.ip ?? null,
                userAgent: request.get('User-Agent') ?? '',
            },
        );

        if (result === 'forbidden' || result === 'missing') {
            response.sendStatus(result === 'forbidden' ? 403 : 404);

            return;
        }

        const locale = this.pages.locale(request);
        const text =
            ownershipMessages[locale as keyof typeof ownershipMessages] ??
            ownershipMessages.en;

        if (result !== 'transferred') {
            response.status(422).json({ message: text[result] });

            return;
        }

        request.session.flash = {
            toast: { type: 'success', message: text.ownership_transferred },
        };
        response.redirect(303, '/users');
    }

    @Post('/users')
    async invite(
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
                response.redirect(303, '/users');
            }
        };
        const body = request.body as Record<string, unknown> | undefined;
        const name = typeof body?.name === 'string' ? body.name.trim() : '';
        const email =
            typeof body?.email === 'string'
                ? body.email.trim().toLowerCase()
                : '';

        if (!name || [...name].length > 255) {
            fail(
                'name',
                validationMessage(
                    locale,
                    'name',
                    name ? 'max' : 'required',
                    255,
                ),
            );

            return;
        }

        if (
            email.length > 255 ||
            /\s/u.test(email) ||
            !validator.isEmail(email)
        ) {
            fail(
                'email',
                validationMessage(
                    locale,
                    'email',
                    email ? 'email' : 'required',
                ),
            );

            return;
        }

        if (
            typeof body?.role !== 'string' ||
            !['administrator', 'operator', 'viewer'].includes(body.role)
        ) {
            fail('role', validationMessage(locale, 'role', 'exists'));

            return;
        }

        if (
            typeof body?.locale !== 'string' ||
            !['en', 'pt_BR', 'es'].includes(body.locale)
        ) {
            fail('locale', validationMessage(locale, 'locale', 'exists'));

            return;
        }

        const result = await this.users.invite(
            request.authUser!,
            {
                name,
                email,
                role: body.role as InvitationInput['role'],
                locale: body.locale,
            },
            request.canonicalOrigin,
            {
                ip: request.ip ?? null,
                userAgent: request.get('User-Agent') ?? '',
            },
        );

        if (result === 'forbidden') {
            response.sendStatus(403);

            return;
        }

        if (result === 'duplicate') {
            fail('email', validationMessage(locale, 'email', 'unique'));

            return;
        }

        const text =
            invitationMessages[locale as keyof typeof invitationMessages] ??
            invitationMessages.en;
        request.session.flash = {
            toast: {
                type: result === 'sent' ? 'success' : 'warning',
                message:
                    result === 'sent' ? text.invite_sent : text.invite_manual,
            },
        };
        response.redirect(303, '/users');
    }

    @Get('/users')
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
            'users/index',
            await this.users.data(this.pages.locale(request)),
        );
    }
}
