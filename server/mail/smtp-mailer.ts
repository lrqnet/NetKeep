import nodemailer from 'nodemailer';
import type { Transporter } from 'nodemailer';

export class SmtpMailer {
    constructor(
        private readonly transport?: Transporter,
        private readonly environment: NodeJS.ProcessEnv = process.env,
    ) {}

    async send(to: string, subject: string, text: string): Promise<void> {
        try {
            const result = await (
                this.transport ?? this.createTransport()
            ).sendMail({
                from: {
                    name: this.environment.MAIL_FROM_NAME ?? 'NetKeep',
                    address:
                        this.environment.MAIL_FROM_ADDRESS ??
                        'hello@example.com',
                },
                to,
                subject,
                text,
                disableFileAccess: true,
                disableUrlAccess: true,
            });

            if (Array.isArray(result.rejected) && result.rejected.length) {
                throw new Error('mail_recipient_rejected');
            }
        } catch {
            throw new Error('mail_delivery_failed');
        }
    }

    private createTransport(): Transporter {
        const env = this.environment;

        if (
            env.MAIL_MAILER !== 'smtp' ||
            !env.MAIL_HOST ||
            !env.MAIL_FROM_ADDRESS ||
            env.MAIL_URL
        ) {
            throw new Error('mail_configuration_invalid');
        }

        const scheme = env.MAIL_SCHEME ?? 'smtp';
        const port = Number(env.MAIL_PORT ?? (scheme === 'smtps' ? 465 : 587));

        if (
            !['smtp', 'smtps'].includes(scheme) ||
            !Number.isInteger(port) ||
            port < 1 ||
            port > 65535
        ) {
            throw new Error('mail_configuration_invalid');
        }

        return nodemailer.createTransport({
            host: env.MAIL_HOST,
            port,
            secure: scheme === 'smtps',
            requireTLS: true,
            auth: env.MAIL_USERNAME
                ? { user: env.MAIL_USERNAME, pass: env.MAIL_PASSWORD ?? '' }
                : undefined,
            name: env.MAIL_EHLO_DOMAIN,
            connectionTimeout: 10000,
            greetingTimeout: 10000,
            socketTimeout: 30000,
            logger: false,
            debug: false,
            tls: { rejectUnauthorized: true, minVersion: 'TLSv1.2' },
        });
    }
}
