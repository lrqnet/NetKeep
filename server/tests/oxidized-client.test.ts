import assert from 'node:assert/strict';
import { test } from 'node:test';
import { OxidizedClient } from '../integrations/oxidized-client.js';

test('collection accepts only UUID nodes and never retries an uncertain request', async () => {
    const node = '12345678-1234-4234-8234-123456789abc';

    for (const outcome of ['accepted', 'rejected', 'disconnected']) {
        let calls = 0;
        const client = new OxidizedClient(
            'http://collector.example.test/base',
            2,
            async (input, options) => {
                calls++;
                assert.equal(
                    String(input),
                    `http://collector.example.test/base/node/next/${node}`,
                );
                assert.equal(options?.redirect, 'error');
                assert.ok(options?.signal instanceof AbortSignal);

                if (outcome === 'disconnected') {
                    throw new Error('fictional-network-error');
                }

                return new Response('', {
                    status: outcome === 'accepted' ? 200 : 503,
                });
            },
        );

        for (const invalid of [
            '',
            '../reload',
            'example-router',
            `${node}/reload`,
        ]) {
            assert.equal(await client.collect(invalid), false);
        }

        assert.equal(calls, 0);
        assert.equal(await client.collect(node), outcome === 'accepted');
        assert.equal(calls, 1);
    }
});

test('collector reload uses the configured origin, timeout and refuses redirects', async () => {
    let calls = 0;
    const client = new OxidizedClient(
        'http://collector.example.test/base',
        2,
        async (input, options) => {
            calls++;
            assert.equal(
                String(input),
                'http://collector.example.test/base/reload',
            );
            assert.equal(options?.redirect, 'error');
            assert.ok(options?.signal instanceof AbortSignal);

            return new Response('', { status: 200 });
        },
    );
    assert.equal(await client.reload(), true);
    assert.equal(calls, 1);
    assert.equal(
        await new OxidizedClient('file:///example', 2, async () => {
            throw new Error('must_not_request');
        }).reload(),
        false,
    );
    assert.equal(
        await new OxidizedClient(
            'http://collector.example.test',
            2,
            async () => new Response('', { status: 503 }),
        ).reload(),
        false,
    );
    assert.equal(
        await new OxidizedClient(
            'http://collector.example.test',
            2,
            async () => {
                throw new Error('fictional-sensitive-upstream-error');
            },
        ).reload(),
        false,
    );
});

test('collector snapshots expose only bounded state and reject unavailable or oversized responses', async () => {
    const uuid = '12345678-1234-4234-8234-123456789abc';
    const ended = '2026-10-21T12:30:00+00:00';
    const snapshots = await new OxidizedClient(
        'http://collector.example.test',
        2,
        async (input, options) => {
            assert.equal(
                String(input),
                'http://collector.example.test/nodes.json',
            );
            assert.equal(options?.redirect, 'error');

            return Response.json([
                {
                    name: uuid,
                    last: { status: 'SUCCESS', end: ended },
                    password: 'fictional-sensitive-value',
                    vars: { secret: 'fictional' },
                },
                {
                    name: '__netkeep_bootstrap__',
                    last: { status: 'success', end: ended },
                },
                { name: 'not-a-uuid', status: 'failed', last: { end: ended } },
                {
                    name: '22345678-1234-4234-8234-123456789abc',
                    status: 'no_connection',
                    last: { end: '2026-10-21 12:30:00 +0000' },
                },
                {
                    name: '32345678-1234-4234-8234-123456789abc',
                    last: { status: 'success', end: '2026-10-21T12:30:00' },
                },
                {
                    name: '42345678-1234-4234-8234-123456789abc',
                    last: { status: 'running', end: ended },
                },
                null,
            ]);
        },
    ).collectionStates();
    assert.deepEqual(snapshots, [
        { uuid, status: 'success', ended: new Date(ended) },
        {
            uuid: '22345678-1234-4234-8234-123456789abc',
            status: 'no_connection',
            ended: new Date(ended),
        },
    ]);
    assert.ok(!JSON.stringify(snapshots).includes('fictional-sensitive-value'));

    for (const response of [
        new Response('', { status: 503 }),
        new Response('{'),
        Response.json({ nodes: [] }),
        Response.json(Array(50001).fill(null)),
        new Response(' '.repeat(8 * 1024 * 1024 + 1)),
    ]) {
        assert.equal(
            await new OxidizedClient(
                'http://collector.example.test',
                2,
                async () => response,
            ).collectionStates(),
            null,
        );
    }

    assert.deepEqual(
        await new OxidizedClient('http://collector.example.test', 2, async () =>
            Response.json([]),
        ).collectionStates(),
        [],
    );
});
