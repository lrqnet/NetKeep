import assert from 'node:assert/strict';
import { test } from 'node:test';
import { CredentialCipher } from '../security/credential-cipher.js';

const fixtureKey = 'base64:ZmZmZmZmZmZmZmZmZmZmZmZmZmZmZmZmZmZmZmZmZmY=';
const fixturePlaintext = 'fictional-example-ação-🔒';
const fixtureCiphertext =
    'eyJpdiI6IkZOTkxieGJBdm5BcDJWNk1kREdSTnc9PSIsInZhbHVlIjoiUVBLaW5mNWR0Nmw5aGRxZDNCUVNKM0VLNThpbmZaajN3TnNhRndDNkl4UT0iLCJtYWMiOiJhNjY3ZTY1Zjg0OWEyZDZjMmUxYjZhMzJjZWJjNjMwYzZmMDUxZmJiM2U3NjIzMTdmZmY5YWNlZWNhNDg3ZTE0IiwidGFnIjoiIn0=';

test('decrypts a fixture produced by the previous credential implementation', () => {
    assert.equal(
        new CredentialCipher(fixtureKey).decrypt(fixtureCiphertext),
        fixturePlaintext,
    );
});

test('encrypts with fresh IVs and supports empty and Unicode values', () => {
    const cipher = new CredentialCipher(fixtureKey);

    for (const value of ['', fixturePlaintext, 'a'.repeat(20000)]) {
        const first = cipher.encrypt(value);
        const second = cipher.encrypt(value);
        assert.notEqual(first, second);
        assert.equal(cipher.decrypt(first), value);
        assert.equal(cipher.decrypt(second), value);
    }
});

test('reads previous keys while encrypting exclusively with the current key', () => {
    const current = 'n'.repeat(32);
    const cipher = new CredentialCipher(current, [fixtureKey]);
    assert.equal(cipher.decrypt(fixtureCiphertext), fixturePlaintext);
    const encrypted = cipher.encrypt('fictional-example');
    assert.equal(
        new CredentialCipher(current).decrypt(encrypted),
        'fictional-example',
    );
    assert.throws(
        () => new CredentialCipher(fixtureKey).decrypt(encrypted),
        /^Error: credential_decryption_failed$/,
    );
});

test('rejects malformed keys without reflecting the provided value', () => {
    for (const key of [
        '',
        'fictional-invalid-key',
        'base64:!invalid',
        'x'.repeat(33),
    ]) {
        assert.throws(
            () => new CredentialCipher(key),
            /^Error: app_key_invalid$/,
        );
    }
});

test('rejects altered payload fields and wrong keys with a uniform error', () => {
    const cipher = new CredentialCipher(fixtureKey);
    const payload = JSON.parse(
        Buffer.from(fixtureCiphertext, 'base64').toString(),
    );
    const altered = [
        '',
        'not-base64',
        'bnVsbA==',
        'e30=',
        ...Object.entries({
            iv: Buffer.alloc(16).toString('base64'),
            value: Buffer.alloc(32).toString('base64'),
            mac: '0'.repeat(64),
            tag: 'unsupported',
        }).map(([field, value]) =>
            Buffer.from(
                JSON.stringify({ ...payload, [field]: value }),
            ).toString('base64'),
        ),
    ];

    for (const value of altered) {
        assert.throws(
            () => cipher.decrypt(value),
            /^Error: credential_decryption_failed$/,
        );
    }

    assert.throws(
        () => new CredentialCipher('x'.repeat(32)).decrypt(fixtureCiphertext),
        /^Error: credential_decryption_failed$/,
    );
});
