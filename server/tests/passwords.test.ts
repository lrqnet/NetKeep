import assert from 'node:assert/strict';
import { test } from 'node:test';
import { hashPassword, verifyPassword } from '../auth/passwords.js';

test('hashes long Unicode passwords without bcrypt truncation and verifies Argon2', async () => {
    const password = 'Fictional-Example-🔒'.repeat(5);
    const encoded = await hashPassword(password);
    assert.match(encoded, /^\$argon2id\$/);
    assert.equal(await verifyPassword(password, encoded), true);
    assert.equal(await verifyPassword(password + 'different', encoded), false);
    assert.equal(await verifyPassword(password, 'invalid-hash'), false);
});
