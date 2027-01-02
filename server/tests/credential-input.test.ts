import assert from 'node:assert/strict';
import { test } from 'node:test';
import { credentialInput } from '../credentials/credential-input.js';

test('credential input requires an authentication secret for new profiles and preserves secret bytes', () => {
    assert.ok('error' in credentialInput({ name: 'Example' }));
    assert.ok(
        'error' in
            credentialInput({
                name: 'Example',
                password: ' ',
                private_key: ' ',
            }),
    );
    assert.deepEqual(
        credentialInput({
            name: ' Example ',
            username: ' example ',
            password: ' fictional password ',
            role: 'owner',
        }),
        {
            value: {
                name: 'Example',
                username: 'example',
                password: ' fictional password ',
            },
        },
    );
    assert.ok(
        'value' in
            credentialInput({ name: 'Example', private_key: 'fictional-key' }),
    );
});

test('credential updates omit blank secret replacements and validate types and bounds', () => {
    assert.deepEqual(
        credentialInput(
            {
                name: 'Example',
                password: '',
                enable_secret: null,
                private_key: '',
                private_key_passphrase: '',
                notes: '',
            },
            true,
        ),
        { value: { name: 'Example', notes: null } },
    );

    for (const field of [
        'password',
        'enable_secret',
        'private_key',
        'private_key_passphrase',
        'username',
        'notes',
    ]) {
        const result = credentialInput({ name: 'Example', [field]: {} }, true);
        assert.deepEqual(result, { error: { field, rule: 'string' } });
    }

    assert.deepEqual(
        credentialInput({ name: 'Example', password: 'a'.repeat(10001) }),
        { error: { field: 'password', rule: 'max', bound: 10000 } },
    );
    assert.deepEqual(
        credentialInput({ name: 'Example', private_key: 'a'.repeat(65536) }),
        { error: { field: 'private_key', rule: 'max', bound: 65535 } },
    );
    assert.ok(
        'value' in
            credentialInput({ name: 'Example', password: 'a'.repeat(10000) }),
    );
});
