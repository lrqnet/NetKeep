import type { Transporter } from 'nodemailer';
import { SmtpMailer } from './smtp-mailer.js';

const messages: Record<string, { subject: string; body: string }> = {
    en: {
        subject: 'Reset Password Notification',
        body: 'You are receiving this email because we received a password reset request for your account. This password reset link will expire in 60 minutes. If you did not request a password reset, no further action is required.',
    },
    pt_BR: {
        subject: 'Redefinição de senha',
        body: 'Recebemos uma solicitação para redefinir a senha da sua conta. Este link expira em 60 minutos. Se você não solicitou a redefinição, nenhuma ação é necessária.',
    },
    es: {
        subject: 'Restablecer contraseña',
        body: 'Recibimos una solicitud para restablecer la contraseña de tu cuenta. Este enlace caduca en 60 minutos. Si no solicitaste el cambio, no necesitas hacer nada.',
    },
};

export class PasswordResetMailer {
    constructor(
        private readonly transport?: Transporter,
        private readonly environment: NodeJS.ProcessEnv = process.env,
    ) {}

    async send(
        input: { email: string; token: string; locale: string },
        origin: string,
    ): Promise<void> {
        try {
            const base = new URL(origin);

            if (
                base.protocol !== 'https:' ||
                base.username ||
                base.password ||
                base.search ||
                base.hash ||
                base.pathname !== '/'
            ) {
                throw new Error('mail_origin_invalid');
            }

            const url = new URL(`/reset-password/${input.token}`, base);
            url.searchParams.set('email', input.email);
            const text = messages[input.locale] ?? messages.en!;
            await new SmtpMailer(this.transport, this.environment).send(
                input.email,
                text.subject,
                `${text.body}\n\n${url.href}\n\nNetKeep`,
            );
        } catch {
            throw new Error('password_reset_delivery_failed');
        }
    }
}
