import assert from 'node:assert/strict';
import { test } from 'node:test';
import { localRedirect } from '../http/local-redirect.js';

test('keeps local destinations and rejects external or ambiguous redirects', () => {
    assert.equal(
        localRedirect('/dashboard?tab=devices#active'),
        '/dashboard?tab=devices#active',
    );

    for (const candidate of [
        undefined,
        null,
        {},
        'https://example.test',
        '//example.test',
        '/\\example.test',
        '/\n/example.test',
        '/\t/example.test',
        '/\u007fexample.test',
    ]) {
        assert.equal(localRedirect(candidate, '/login'), '/login');
    }
});
