import type { ValidationRule } from '../auth/validation-messages.js';

const limits = {
    name: 120,
    username: 255,
    password: 10000,
    enable_secret: 10000,
    private_key: 65535,
    private_key_passphrase: 10000,
    notes: 2000,
} as const;
const secrets = new Set([
    'password',
    'enable_secret',
    'private_key',
    'private_key_passphrase',
]);
export type CredentialInput = Partial<
    Record<keyof typeof limits, string | null>
> & { name: string };
type Failure = { field: string; rule: ValidationRule; bound?: number };

export function credentialInput(
    body: Record<string, unknown>,
    updating = false,
): { value: CredentialInput } | { error: Failure } {
    const value: CredentialInput = { name: '' };

    for (const field of Object.keys(limits) as Array<keyof typeof limits>) {
        const raw = body[field];

        if (raw !== undefined && raw !== null && typeof raw !== 'string') {
            return { error: { field, rule: 'string' } };
        }

        const text =
            typeof raw === 'string'
                ? secrets.has(field)
                    ? raw
                    : raw.trim()
                : '';

        if (field === 'name' && !text) {
            return { error: { field, rule: 'required' } };
        }

        if ([...text].length > limits[field]) {
            return { error: { field, rule: 'max', bound: limits[field] } };
        }

        if (updating && secrets.has(field) && !text) {
            continue;
        }

        if (field === 'name') {
            value.name = text;
        } else if (raw !== undefined) {
            value[field] = text || null;
        }
    }

    if (!updating && !value.password?.trim() && !value.private_key?.trim()) {
        return { error: { field: 'password', rule: 'required' } };
    }

    return { value };
}
