import { createHash } from 'node:crypto';
import type { ValidationRule } from './validation-messages.js';

export class PasswordPolicy {
    constructor(
        readonly production = process.env.APP_ENV === 'production' ||
            process.env.NODE_ENV === 'production',
        private readonly request: typeof fetch = fetch,
    ) {}

    rules(): string {
        return this.production
            ? 'minlength: 12; required: lower; required: upper; required: digit; required: special;'
            : 'minlength: 8;';
    }

    async accepts(password: string): Promise<boolean> {
        return (await this.failure(password)) === null;
    }

    async failure(password: string): Promise<ValidationRule | null> {
        const length = [...password].length;

        if (!password) {
            return 'required';
        }

        if (length > 128) {
            return 'max';
        }

        if (length < (this.production ? 12 : 8)) {
            return 'min';
        }

        if (!this.production) {
            return null;
        }

        if (!/\p{Ll}/u.test(password) || !/\p{Lu}/u.test(password)) {
            return 'password.mixed';
        }

        if (!/\p{L}/u.test(password)) {
            return 'password.letters';
        }

        if (!/[\p{Z}\p{S}\p{P}]/u.test(password)) {
            return 'password.symbols';
        }

        if (!/\p{N}/u.test(password)) {
            return 'password.numbers';
        }

        const hash = createHash('sha1')
            .update(password)
            .digest('hex')
            .toUpperCase();

        try {
            const response = await this.request(
                `https://api.pwnedpasswords.com/range/${hash.slice(0, 5)}`,
                {
                    headers: { 'Add-Padding': 'true' },
                    signal: AbortSignal.timeout(30000),
                    redirect: 'error',
                },
            );

            if (!response.ok) {
                return null;
            }

            const compromised = (await response.text())
                .split('\n')
                .some((line) => {
                    const [suffix, count] = line.trim().split(':');

                    return suffix === hash.slice(5) && Number(count) > 0;
                });

            return compromised ? 'password.uncompromised' : null;
        } catch {
            return null;
        }
    }
}
