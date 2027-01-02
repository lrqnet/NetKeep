export function storedString(plaintext: string): string {
    if (!plaintext.startsWith('s:')) {
        return plaintext;
    }

    const match = /^s:(\d+):"([\s\S]*)";$/.exec(plaintext);

    if (!match || Buffer.byteLength(match[2]!) !== Number(match[1])) {
        throw new Error('encrypted_string_invalid');
    }

    return match[2]!;
}

export function serializeString(value: string): string {
    return `s:${Buffer.byteLength(value)}:"${value}";`;
}
