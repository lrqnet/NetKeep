import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { request as httpRequest } from 'node:http';
import type { Database } from '../database/database.js';
import { Migrator } from '../database/migrator.js';
import { createApplication } from '../application.js';
import { ApprovalFingerprint } from '../devices/approval-fingerprint.js';
import type { ApprovalIdentity } from '../devices/approval-fingerprint.js';
import { CredentialCipher } from '../security/credential-cipher.js';
import { CollectionRequestService } from '../collections/collection-request.service.js';
import { CollectionFailureService } from '../collections/collection-failure.service.js';
import { OxidizedEventsService } from '../internal/oxidized-events.service.js';
import { oxidizedEventInput } from '../internal/oxidized-event-input.js';
import { isolatedDatabase } from './helpers/database.js';

const cipher = new CredentialCipher('f'.repeat(32));
const options = { skip: !process.env.NETKEEP_TEST_DATABASE_URL };
async function seed(database: Database) {
    await new Migrator(database).run();
    const node = randomUUID();
    const device = (
        await database.query<ApprovalIdentity & { id: string }>(
            "INSERT INTO devices (uuid,name,ip_address,oxidized_model,enabled,approval_status,approved_resolved_addresses) VALUES ($1,'Example Router','192.0.2.10','ios',true,'approved','[\"192.0.2.10\"]') RETURNING *",
            [node],
        )
    ).rows[0]!;
    await database.query('UPDATE devices SET approval_fingerprint=$1', [
        new ApprovalFingerprint(cipher).calculate(device),
    ]);
    const run = (
        await database.query<{ id: string }>(
            "INSERT INTO collection_runs (uuid,device_id,trigger,status,scheduled_for,started_at,created_at) VALUES ($1,$2,'manual','running',clock_timestamp() AT TIME ZONE 'UTC',clock_timestamp() AT TIME ZONE 'UTC',clock_timestamp() AT TIME ZONE 'UTC') RETURNING id",
            [randomUUID(), device.id],
        )
    ).rows[0]!;
    const sync = { refreshHosts: async () => true };
    const requests = new CollectionRequestService(database, cipher, sync, {
        assertApprovedResolution: async () => ['192.0.2.10'],
    });
    const service = new OxidizedEventsService(
        database,
        new CollectionFailureService(database, requests, sync),
        sync,
    );
    const payload = {
        event_id: randomUUID(),
        occurred_at: new Date().toISOString(),
        event: 'node_fail',
        node_name: node,
        error_type: 'Timeout',
        error_reason: 'password=fictional-sensitive-value',
    };

    return { node, run, service, payload };
}

test('reporter validation rejects malformed dates, shapes and fields', () => {
    const data = {
        event_id: randomUUID(),
        node_name: randomUUID(),
        event: 'node_success',
        occurred_at: new Date().toISOString(),
    };
    assert.ok(oxidizedEventInput(data));

    for (const value of [
        null,
        [],
        { ...data, event: ['node_fail'] },
        { ...data, occurred_at: '2026-02-31T00:00:00Z' },
        { ...data, occurred_at: '2026-01-01T24:00:00Z' },
        { ...data, node_model: 1 },
        { ...data, error_reason: 'x'.repeat(4097) },
    ]) {
        assert.equal(oxidizedEventInput(value), null);
    }

    assert.equal(
        oxidizedEventInput({
            ...data,
            node_ip: '192.0.2.10',
            secret: 'fictional',
        })?.node_name,
        data.node_name,
    );
});

test(
    'reporter failure is atomic and idempotent across concurrent duplicate notifications',
    options,
    async () => {
        await isolatedDatabase(async (database) => {
            const { service, payload, run } = await seed(database);
            const input = oxidizedEventInput(payload)!;
            const results = await Promise.all(
                Array.from({ length: 8 }, () => service.receive(input)),
            );
            assert.ok(
                results.every(
                    (result) => result.status === 202 && result.accepted,
                ),
            );
            assert.equal(
                (
                    await database.query(
                        'SELECT count(*) FROM collection_runs WHERE parent_id=$1',
                        [run.id],
                    )
                ).rows[0]!.count,
                '1',
            );
            assert.equal(
                (
                    await database.query(
                        "SELECT count(*) FROM collection_run_events WHERE code='failure'",
                    )
                ).rows[0]!.count,
                '1',
            );
            assert.equal(
                (
                    await database.query(
                        'SELECT consecutive_failures FROM devices',
                    )
                ).rows[0]!.consecutive_failures,
                1,
            );
            const events = (
                await database.query(
                    'SELECT technical_message,context FROM collection_run_events',
                )
            ).rows;
            assert.ok(
                !JSON.stringify(events).includes('fictional-sensitive-value'),
            );
            assert.equal(
                (await service.receive({ ...input, node_name: randomUUID() }))
                    .status,
                409,
            );
            assert.equal(
                (await service.receive({ ...input, occurred_at: new Date(0) }))
                    .status,
                202,
            );
            assert.equal(
                (
                    await service.receive({
                        ...input,
                        event_id: randomUUID(),
                        occurred_at: new Date(0),
                    })
                ).status,
                422,
            );
            assert.equal(
                (
                    await service.receive({
                        ...input,
                        event_id: randomUUID(),
                        node_name: randomUUID(),
                    })
                ).status,
                404,
            );
        });
    },
);

test(
    'reporter rolls back incoming event if retry persistence fails',
    options,
    async () => {
        await isolatedDatabase(async (database) => {
            const { service, payload, run } = await seed(database);
            await database.query(
                "ALTER TABLE collection_run_events ADD CONSTRAINT reject_retry CHECK (code <> 'retry_scheduled')",
            );
            await assert.rejects(
                service.receive(oxidizedEventInput(payload)!),
                { message: 'database_operation_failed', code: '23514' },
            );
            assert.equal(
                (
                    await database.query(
                        'SELECT count(*) FROM collection_run_events',
                    )
                ).rows[0]!.count,
                '0',
            );
            assert.equal(
                (
                    await database.query(
                        'SELECT status FROM collection_runs WHERE id=$1',
                        [run.id],
                    )
                ).rows[0]!.status,
                'running',
            );
            assert.equal(
                (await database.query('SELECT count(*) FROM collection_runs'))
                    .rows[0]!.count,
                '1',
            );
        });
    },
);

test(
    'reporter HTTP authenticates raw host and token, bounds JSON and preserves pending reconciliation',
    options,
    async () => {
        await isolatedDatabase(async (database) => {
            const { payload, run } = await seed(database);
            const token = 'fictional-reporter-token';
            const app = await createApplication(database, {
                appKey: 'f'.repeat(32),
                sessionLifetime: 7200000,
                secureCookies: false,
                trustedProxies: ['loopback'],
                oxidizedInternalToken: token,
            });
            await app.listen(0, '127.0.0.1');

            try {
                const url = `${await app.getUrl()}/internal/oxidized/events`;
                const send = (
                    body: unknown,
                    headers: Record<string, string> = {},
                ) =>
                    new Promise<Response>((resolve, reject) => {
                        const request = httpRequest(
                            url,
                            {
                                method: 'POST',
                                headers: {
                                    Host: 'app',
                                    'Content-Type': 'application/json',
                                    'X-NetKeep-Token': token,
                                    ...headers,
                                },
                            },
                            (response) => {
                                const chunks: Buffer[] = [];
                                response.on('data', (chunk: Buffer) =>
                                    chunks.push(chunk),
                                );
                                response.on('error', reject);
                                response.on('end', () =>
                                    resolve(
                                        new Response(Buffer.concat(chunks), {
                                            status: response.statusCode,
                                            headers: response.headers as Record<
                                                string,
                                                string
                                            >,
                                        }),
                                    ),
                                );
                            },
                        );
                        request.on('error', reject);
                        request.end(
                            typeof body === 'string'
                                ? body
                                : JSON.stringify(body),
                        );
                    });
                assert.equal(
                    (await send(payload, { 'X-NetKeep-Token': 'wrong' }))
                        .status,
                    403,
                );
                assert.equal(
                    (
                        await send(payload, {
                            Host: 'public.example.test',
                            'X-Forwarded-Host': 'app',
                        })
                    ).status,
                    403,
                );
                assert.equal(
                    (await send(payload, { 'Content-Type': 'text/plain' }))
                        .status,
                    415,
                );
                assert.equal((await send('{')).status, 400);
                assert.equal(
                    (await send({ padding: 'x'.repeat(8193) })).status,
                    413,
                );
                assert.equal(
                    (await send({ ...payload, event: 'unsupported' })).status,
                    422,
                );
                const stored = { ...payload, event: 'post_store' };
                const response = await send(stored);
                assert.equal(response.status, 202);
                assert.equal(response.headers.get('cache-control'), 'no-store');
                assert.equal(response.headers.get('set-cookie'), null);
                assert.deepEqual(await response.json(), {
                    accepted: true,
                    event_id: stored.event_id,
                });
                assert.equal(
                    (
                        await database.query(
                            'SELECT status FROM collection_runs WHERE id=$1',
                            [run.id],
                        )
                    ).rows[0]!.status,
                    'running',
                );
                assert.equal(
                    (
                        await database.query(
                            'SELECT code,source FROM collection_run_events',
                        )
                    ).rows[0]!.code,
                    'configuration_stored',
                );
                await database.query(
                    "UPDATE collection_runs SET status='cancelled'",
                );
                const ignoredId = randomUUID();
                const ignored = await send({
                    ...payload,
                    event_id: ignoredId,
                    event: 'node_success',
                });
                assert.deepEqual(await ignored.json(), {
                    accepted: false,
                    event_id: ignoredId,
                });
                await database.query(
                    'UPDATE auth_rate_limits SET attempts=240',
                );
                assert.equal((await send(stored)).status, 429);
            } finally {
                await app.close();
            }
        });
    },
);
