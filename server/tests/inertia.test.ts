import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { test } from 'node:test';
import express from 'express';
import { renderDocument, respondWithPage } from '../http/inertia.js';
import type { InertiaPage } from '../http/inertia.js';

const page: InertiaPage = {
    component: 'devices/index',
    props: { devices: [], counts: { total: 0 }, errors: {}, locale: 'pt_BR' },
    url: '/devices',
    version: 'example-version',
    clearHistory: false,
    encryptHistory: false,
};
const assets = { scripts: ['/build/app.js'], styles: ['/build/app.css'] };

test('escapes page data and attributes without changing the initial props', () => {
    const unsafe = {
        ...page,
        props: { name: '</script><script>alert(1)</script>' },
    };
    const html = renderDocument(unsafe, assets);
    assert.ok(!html.includes('<script>alert(1)'));
    assert.ok(html.includes('class="font-sans antialiased"'));
    const serialized = html.match(
        /type="application\/json">(.*?)<\/script>/s,
    )?.[1];
    assert.ok(serialized);
    assert.deepEqual(JSON.parse(serialized), unsafe);
    assert.ok(
        !renderDocument(page, {
            scripts: ['" onload="alert(1)'],
            styles: [],
        }).includes('src="" onload='),
    );
});

test('preserves full visits, partial reloads, errors and asset version conflicts', async () => {
    const app = express();
    app.get('/devices', (request, response) =>
        respondWithPage(request, response, page, assets),
    );
    const server = createServer(app);
    await new Promise<void>((resolve) =>
        server.listen(0, '127.0.0.1', resolve),
    );
    const address = server.address();
    assert.ok(address && typeof address !== 'string');
    const url = `http://127.0.0.1:${address.port}/devices`;

    try {
        const html = await fetch(url);
        assert.match(html.headers.get('content-type')!, /text\/html/);
        assert.equal(html.headers.get('vary'), 'X-Inertia');
        assert.equal(html.headers.get('cache-control'), 'no-store, private');
        assert.ok((await html.text()).includes('data-page="app"'));

        const full = await fetch(url, { headers: { 'X-Inertia': 'true' } });
        assert.equal(full.headers.get('x-inertia'), 'true');
        assert.deepEqual(await full.json(), page);

        const partial = await fetch(url, {
            headers: {
                'X-Inertia': 'true',
                'X-Inertia-Partial-Component': page.component,
                'X-Inertia-Partial-Data': 'devices',
            },
        });
        assert.deepEqual((await partial.json()).props, {
            devices: [],
            errors: {},
        });

        const excluded = await fetch(url, {
            headers: {
                'X-Inertia': 'true',
                'X-Inertia-Partial-Component': page.component,
                'X-Inertia-Partial-Except': 'devices,errors',
            },
        });
        assert.deepEqual((await excluded.json()).props, {
            counts: { total: 0 },
            errors: {},
            locale: 'pt_BR',
        });

        const other = await fetch(url, {
            headers: {
                'X-Inertia': 'true',
                'X-Inertia-Partial-Component': 'other',
                'X-Inertia-Partial-Data': 'devices',
            },
        });
        assert.deepEqual(await other.json(), page);

        const conflict = await fetch(url, {
            headers: {
                'X-Inertia': 'true',
                'X-Inertia-Version': 'old-version',
            },
        });
        assert.equal(conflict.status, 409);
        assert.equal(conflict.headers.get('x-inertia-location'), '/devices');
    } finally {
        await new Promise<void>((resolve, reject) =>
            server.close((error) => (error ? reject(error) : resolve())),
        );
    }
});
