import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createApplication } from '../application.js';
import { Database } from '../database/database.js';

test('serves health without framework headers or cache', async () => {
    const app = await createApplication(
        new Database({
            host: '127.0.0.1',
            port: 1,
            password: 'fictional-example',
        }),
        {
            appKey: 'f'.repeat(32),
            sessionLifetime: 7200000,
            secureCookies: false,
            trustedProxies: [],
        },
    );
    await app.listen(0, '127.0.0.1');

    try {
        const response = await fetch(`${await app.getUrl()}/up`);
        assert.equal(response.status, 200);
        assert.deepEqual(await response.json(), { status: 'ok' });
        assert.equal(response.headers.get('x-powered-by'), null);
        assert.equal(response.headers.get('cache-control'), 'no-store');
        assert.equal(response.headers.get('x-content-type-options'), 'nosniff');
    } finally {
        await app.close();
    }
});
