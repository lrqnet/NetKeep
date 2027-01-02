import { SmtpMailer } from './smtp-mailer.js';
const messages = {
    en: {
        subject: 'Your NetKeep account email changed',
        body: 'An administrator changed the email address used by your NetKeep account.',
        from: 'Previous address: :email',
        to: 'New address: :email',
        action: 'If you did not expect this change, contact the NetKeep owner immediately.',
    },
    pt_BR: {
        subject: 'O e-mail da sua conta NetKeep foi alterado',
        body: 'Um administrador alterou o endereço usado pela sua conta NetKeep.',
        from: 'Endereço anterior: :email',
        to: 'Novo endereço: :email',
        action: 'Se você não esperava essa alteração, contate o proprietário do NetKeep imediatamente.',
    },
    es: {
        subject: 'El correo de tu cuenta NetKeep cambió',
        body: 'Un administrador cambió la dirección usada por tu cuenta NetKeep.',
        from: 'Dirección anterior: :email',
        to: 'Nueva dirección: :email',
        action: 'Si no esperabas este cambio, contacta al propietario de NetKeep inmediatamente.',
    },
};

export class AccountEmailMailer {
    constructor(private readonly mailer = new SmtpMailer()) {}

    async changed(
        oldEmail: string,
        newEmail: string,
        locale: string,
    ): Promise<void> {
        if (oldEmail === newEmail) {
            return;
        }

        const text = messages[locale as keyof typeof messages] ?? messages.en;
        const body = [
            text.body,
            text.from.replace(':email', oldEmail),
            text.to.replace(':email', newEmail),
            text.action,
        ].join('\n\n');
        await Promise.allSettled(
            [oldEmail, newEmail].map((to) =>
                this.mailer.send(to, text.subject, body),
            ),
        );
    }
}
