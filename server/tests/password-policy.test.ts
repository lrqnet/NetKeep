import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import { PasswordPolicy } from '../auth/password-policy.js';

test('checks production complexity and sends only the hash prefix for breach checks', async () => {
    const password = 'Fictional-Policy-Password-42!';
    const hash = createHash('sha1')
        .update(password)
        .digest('hex')
        .toUpperCase();
    let count = 0;
    const policy = new PasswordPolicy(true, async (url, options) => {
        count++;
        assert.equal(
            url,
            `https://api.pwnedpasswords.com/range/${hash.slice(0, 5)}`,
        );
        assert.deepEqual(options?.headers, { 'Add-Padding': 'true' });
        assert.equal(options?.redirect, 'error');

        return new Response(`${hash.slice(5)}:1\r\n`);
    });
    assert.equal(await policy.accepts('weak'), false);
    assert.equal(await policy.accepts('NoNumbersOrSymbols'), false);
    assert.equal(count, 0);
    assert.equal(await policy.accepts(password), false);
    assert.equal(count, 1);
    const unavailable = new PasswordPolicy(true, async () => {
        throw new Error('fictional_network_failure');
    });
    assert.equal(await unavailable.accepts(password), true);
    const padded = new PasswordPolicy(
        true,
        async () => new Response(`${hash.slice(5)}:0\r\n`),
    );
    assert.equal(await padded.accepts(password), true);
    assert.equal(await new PasswordPolicy(false).accepts('12345678'), true);
    assert.equal(
        await new PasswordPolicy(false).accepts('x'.repeat(129)),
        false,
    );
});
