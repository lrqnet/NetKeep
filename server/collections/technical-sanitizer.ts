const sensitiveKeys = [
    'authorization',
    'community',
    'credential',
    'enable',
    'key',
    'passphrase',
    'passwd',
    'password',
    'private',
    'secret',
    'token',
];

export type SafeContext = { [key: string]: SafeValue };
type SafeValue = string | number | boolean | null | SafeContext | SafeValue[];

export function utf8Limit(value: string, bytes: number): string {
    let size = 0;
    let result = '';

    for (const character of value) {
        const next = Buffer.byteLength(character);

        if (size + next > bytes) {
            break;
        }

        size += next;
        result += character;
    }

    return result;
}

export class TechnicalSanitizer {
    message(message: string | null): string | null {
        if (message === null || !message.trim()) {
            return null;
        }

        if (Buffer.byteLength(message) > 65536) {
            return '[REDACTED OVERSIZED MESSAGE]';
        }

        const sanitized = message
            .replace(
                /-----BEGIN [^-\r\n]*PRIVATE KEY-----[\s\S]*?(?:-----END [^-\r\n]*PRIVATE KEY-----|$)/giu,
                '[REDACTED PRIVATE KEY]',
            )
            .replace(
                /\b([a-z][a-z0-9+.-]*:\/\/)[^\s/@:]+(?::[^\s/@]*)?@/giu,
                '$1[REDACTED]@',
            )
            .replace(
                /\b(password|passwd|passphrase|secret|token|community|private_key|enable(?:_secret)?)\b(?:\s+(?:password|secret))?\s*(?:[:=]|\bis\b)?[^\r\n,;]*/giu,
                '$1=[REDACTED]',
            )
            .replace(
                /\b(Bearer|Basic)\s+[A-Za-z0-9._~+/=:-]+/giu,
                '$1 [REDACTED]',
            );
        const cleaned = [...sanitized]
            .filter((character) => {
                const code = character.charCodeAt(0);

                return (
                    (code >= 32 && code !== 127) || [9, 10, 13].includes(code)
                );
            })
            .join('')
            .trim();

        return utf8Limit(cleaned, 2048);
    }

    context(context: unknown): SafeContext | null {
        const seen = new WeakSet<object>();
        let remaining = 500;
        const visit = (
            value: unknown,
            depth: number,
        ): SafeValue | undefined => {
            if (--remaining < 0 || depth > 8) {
                return '[TRUNCATED]';
            }

            if (value === null || typeof value === 'boolean') {
                return value;
            }

            if (typeof value === 'number') {
                return Number.isFinite(value) ? value : undefined;
            }

            if (typeof value === 'string') {
                return this.message(value);
            }

            if (typeof value !== 'object') {
                return undefined;
            }

            if (seen.has(value)) {
                return '[TRUNCATED]';
            }

            seen.add(value);

            if (Array.isArray(value)) {
                const result: SafeValue[] = [];

                for (
                    let index = 0;
                    index < Math.min(value.length, 50);
                    index++
                ) {
                    if (remaining <= 0) {
                        break;
                    }

                    const descriptor = Object.getOwnPropertyDescriptor(
                        value,
                        String(index),
                    );
                    const item =
                        descriptor && 'value' in descriptor
                            ? descriptor.value
                            : null;
                    result.push(visit(item, depth + 1) ?? null);
                }

                return result;
            }

            if (
                Object.getPrototypeOf(value) !== Object.prototype &&
                Object.getPrototypeOf(value) !== null
            ) {
                return undefined;
            }

            const result: SafeContext = Object.create(null) as SafeContext;

            for (const key of Object.keys(value).slice(0, 50)) {
                if (remaining <= 0) {
                    break;
                }

                const descriptor = Object.getOwnPropertyDescriptor(value, key)!;

                if (!('value' in descriptor) || Buffer.byteLength(key) > 256) {
                    continue;
                }

                const child = sensitiveKeys.some((fragment) =>
                    key.toLowerCase().includes(fragment),
                )
                    ? visit('[REDACTED]', depth + 1)
                    : visit(descriptor.value, depth + 1);

                if (child !== undefined) {
                    result[key] = child;
                }
            }

            return result;
        };

        if (
            context === null ||
            typeof context !== 'object' ||
            Array.isArray(context)
        ) {
            return null;
        }

        const result = visit(context, 0);

        return result &&
            typeof result === 'object' &&
            !Array.isArray(result) &&
            Object.keys(result).length
            ? result
            : null;
    }
}
