export function localRedirect(candidate: unknown, fallback = '/'): string {
    if (
        typeof candidate !== 'string' ||
        !candidate.startsWith('/') ||
        candidate.startsWith('//') ||
        candidate.includes('\\') ||
        [...candidate].some(
            (character) =>
                character.charCodeAt(0) < 32 || character.charCodeAt(0) === 127,
        )
    ) {
        return fallback;
    }

    return candidate;
}
