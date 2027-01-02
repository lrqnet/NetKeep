import validator from 'validator';
import type { CatalogKind } from '../models/catalog.model.js';
import type { ValidationRule } from '../auth/validation-messages.js';

export type CatalogInput = { name: string } & Record<
    string,
    string | boolean | null
>;
export type CatalogFailure = {
    field: string;
    rule: ValidationRule;
    bound?: number;
};

export function catalogInput(
    kind: CatalogKind,
    body: Record<string, unknown>,
): { value: CatalogInput } | { error: CatalogFailure } {
    const value: CatalogInput = { name: '' };
    const limits: Record<string, number> = { name: kind === 'tag' ? 64 : 120 };

    if (kind === 'site') {
        Object.assign(limits, { location: 255, description: 2000 });
    }

    if (kind === 'group') {
        limits.description = 2000;
    }

    if (kind === 'manufacturer') {
        limits.website = 1000;
    }

    if (kind === 'hardware_model') {
        limits.oxidized_model = 120;
    }

    for (const [field, limit] of Object.entries(limits)) {
        const raw = body[field];

        if (raw !== undefined && raw !== null && typeof raw !== 'string') {
            return { error: { field, rule: 'string' } };
        }

        const text = typeof raw === 'string' ? raw.trim() : '';

        if (field === 'name' && !text) {
            return { error: { field, rule: 'required' } };
        }

        if ([...text].length > limit) {
            return { error: { field, rule: 'max', bound: limit } };
        }

        value[field] = text || null;
    }

    if (
        kind === 'manufacturer' &&
        value.website &&
        !validator.isURL(String(value.website), {
            protocols: ['http', 'https'],
            require_protocol: true,
            require_tld: false,
            disallow_auth: true,
        })
    ) {
        return { error: { field: 'website', rule: 'url' } };
    }

    if (kind === 'group') {
        const flag = body.remove_secrets ?? false;

        if (![true, false, 0, 1, '0', '1'].includes(flag as boolean)) {
            return { error: { field: 'remove_secrets', rule: 'boolean' } };
        }

        value.remove_secrets = flag === true || flag === 1 || flag === '1';
    }

    if (kind === 'tag') {
        if (
            typeof body.color !== 'string' ||
            !/^#[0-9a-fA-F]{6}$/.test(body.color)
        ) {
            return { error: { field: 'color', rule: 'regex' } };
        }

        value.color = body.color;
    }

    if (kind === 'hardware_model') {
        if (
            value.oxidized_model &&
            !/^[a-zA-Z0-9_-]+$/.test(String(value.oxidized_model))
        ) {
            return { error: { field: 'oxidized_model', rule: 'alpha_dash' } };
        }

        const id = body.manufacturer_id;
        value.manufacturer_id =
            id === undefined || id === null || id === '' ? null : String(id);

        if (
            value.manufacturer_id !== null &&
            (!/^[1-9]\d{0,18}$/.test(String(value.manufacturer_id)) ||
                BigInt(String(value.manufacturer_id)) > 9223372036854775807n)
        ) {
            return { error: { field: 'manufacturer_id', rule: 'exists' } };
        }
    }

    return { value };
}
