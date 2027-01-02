import { isIP } from 'node:net';
import type { ValidationRule } from '../auth/validation-messages.js';

export type DeviceInput = {
    name: string;
    ip_address: string;
    transport: string;
    oxidized_model: string;
    port: number;
    backup_interval: number;
    timeout: number;
    tags: string[];
    remove_secrets?: boolean | null;
} & Partial<
    Record<
        | 'hostname'
        | 'manufacturer'
        | 'hardware_model'
        | 'username_override'
        | 'password_override'
        | 'enable_secret_override'
        | 'site_id'
        | 'device_group_id'
        | 'credential_profile_id',
        string | null
    >
>;
export type DeviceFailure = {
    field: string;
    rule: ValidationRule;
    bound?: number;
    upperBound?: number;
};

export function deviceInput(
    body: Record<string, unknown>,
): { value: DeviceInput } | { error: DeviceFailure } {
    const fail = (
        field: string,
        rule: ValidationRule,
        bound?: number,
        upperBound?: number,
    ): { error: DeviceFailure } => ({
        error: { field, rule, bound, upperBound },
    });
    const value: DeviceInput = {
        name: '',
        ip_address: '',
        transport: '',
        oxidized_model: '',
        port: 0,
        backup_interval: 0,
        timeout: 0,
        tags: [],
    };
    const limits = {
        name: 255,
        hostname: 255,
        ip_address: 45,
        transport: 16,
        manufacturer: 120,
        hardware_model: 120,
        oxidized_model: 120,
        username_override: 255,
        password_override: 10000,
        enable_secret_override: 10000,
    } as const;

    for (const field of Object.keys(limits) as Array<keyof typeof limits>) {
        const raw = body[field];
        const required =
            field === 'name' ||
            field === 'ip_address' ||
            field === 'transport' ||
            field === 'oxidized_model';

        if (raw !== undefined && raw !== null && typeof raw !== 'string') {
            return fail(field, 'string');
        }

        const text =
            typeof raw === 'string'
                ? field === 'password_override' ||
                  field === 'enable_secret_override'
                    ? raw
                    : raw.trim()
                : '';

        if (required && !text) {
            return fail(field, 'required');
        }

        if ([...text].length > limits[field]) {
            return fail(field, 'max', limits[field]);
        }

        if (required) {
            value[field] = text;
        } else if (raw !== undefined) {
            value[field] = text || null;
        }
    }

    if (!isIP(value.ip_address)) {
        return fail('ip_address', 'ip');
    }

    if (!['ssh', 'telnet'].includes(value.transport)) {
        return fail('transport', 'regex');
    }

    if (!/^[A-Za-z0-9_-]+$/u.test(value.oxidized_model)) {
        return fail('oxidized_model', 'alpha_dash');
    }

    for (const [field, min, max] of [
        ['port', 1, 65535],
        ['backup_interval', 300, 604800],
        ['timeout', 5, 300],
    ] as const) {
        const raw = body[field];

        if (raw === undefined || raw === null || raw === '') {
            return fail(field, 'required');
        }

        if (
            (typeof raw !== 'number' &&
                (typeof raw !== 'string' || !/^[+-]?\d+$/u.test(raw))) ||
            !Number.isSafeInteger(Number(raw))
        ) {
            return fail(field, 'integer');
        }

        const number = Number(raw);

        if (number < min || number > max) {
            return fail(field, 'between', min, max);
        }

        value[field] = number;
    }

    for (const field of [
        'site_id',
        'device_group_id',
        'credential_profile_id',
    ] as const) {
        const raw = body[field];

        if (raw === undefined) {
            continue;
        }

        if (raw === null || raw === '') {
            value[field] = null;
            continue;
        }

        if (
            (typeof raw !== 'string' && typeof raw !== 'number') ||
            (typeof raw === 'number' && !Number.isSafeInteger(raw)) ||
            !/^[1-9]\d{0,18}$/u.test(String(raw)) ||
            BigInt(String(raw)) > 9223372036854775807n
        ) {
            return fail(field, 'exists');
        }

        value[field] = String(raw);
    }

    for (const field of ['enabled', 'remove_secrets'] as const) {
        const raw = body[field];

        if (raw === undefined) {
            continue;
        }

        if (field === 'remove_secrets' && (raw === null || raw === '')) {
            value.remove_secrets = null;
            continue;
        }

        if (![true, false, 1, 0, '1', '0'].includes(raw as boolean)) {
            return fail(field, 'boolean');
        }

        if (field === 'remove_secrets') {
            value.remove_secrets = raw === true || raw === 1 || raw === '1';
        }
    }

    if (body.tags !== undefined) {
        if (!Array.isArray(body.tags) || body.tags.length > 30) {
            return fail('tags', 'regex');
        }

        for (const [index, tag] of body.tags.entries()) {
            if (tag !== null && typeof tag !== 'string') {
                return fail(`tags.${index}`, 'string');
            }

            if (typeof tag === 'string' && [...tag].length > 64) {
                return fail(`tags.${index}`, 'max', 64);
            }
        }

        value.tags = [
            ...new Set(
                (body.tags as Array<string | null>)
                    .map((tag) => tag?.trim() ?? '')
                    .filter(Boolean),
            ),
        ];
    }

    if (Object.hasOwn(body, 'tag_list')) {
        const raw = body.tag_list;

        if (raw !== null && typeof raw !== 'string') {
            return fail('tag_list', 'string');
        }

        if (typeof raw === 'string' && [...raw].length > 2000) {
            return fail('tag_list', 'max', 2000);
        }

        value.tags = [
            ...new Set(
                (typeof raw === 'string' ? raw : '')
                    .split(',')
                    .map((tag) => tag.trim())
                    .filter(Boolean),
            ),
        ].slice(0, 30);

        if (value.tags.some((tag) => [...tag].length > 64)) {
            return fail('tag_list', 'max', 64);
        }
    }

    return { value };
}
