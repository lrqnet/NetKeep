import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import {
    TechnicalSanitizer,
    utf8Limit,
} from '../collections/technical-sanitizer.js';
import { CollectionEventsService } from '../collections/collection-events.service.js';
import { Migrator } from '../database/migrator.js';
import { isolatedDatabase } from './helpers/database.js';

test('technical messages redact credentials before UTF-8 truncation and handle incomplete private keys', () => {
    const sanitizer = new TechnicalSanitizer();

    for (const input of [
        'password=fictional-sensitive-value',
        'token is fictional-sensitive-value',
        'enable secret fictional-sensitive-value',
        'Authorization: Bearer fictional-sensitive-value',
        'Basic fictional-sensitive-value',
        'ssh://example:fictional-sensitive-value@router.example',
        '-----BEGIN OPENSSH PRIVATE KEY-----\nfictional-sensitive-value\n-----END OPENSSH PRIVATE KEY-----',
        '-----BEGIN RSA PRIVATE KEY-----\nfictional-sensitive-value',
    ]) {
        const result = sanitizer.message(input);
        assert.ok(result);
        assert.ok(result.includes('REDACTED'));
        assert.ok(!result.includes('fictional-sensitive-value'));
    }

    assert.equal(sanitizer.message(null), null);
    assert.equal(sanitizer.message(' \n\t '), null);
    assert.equal(sanitizer.message('ok\u0000\u0007\u007f\nnext'), 'ok\nnext');
    const result = sanitizer.message('😀'.repeat(1000))!;
    assert.equal(Buffer.byteLength(result), 2048);
    assert.equal(result, '😀'.repeat(512));
    assert.equal(utf8Limit('a😀b', 4), 'a');
    assert.equal(
        sanitizer.message('x'.repeat(65537)),
        '[REDACTED OVERSIZED MESSAGE]',
    );
});

test('technical contexts redact nested keys and bound cycles, breadth, depth and unsupported values', () => {
    const sanitizer = new TechnicalSanitizer();
    const value: Record<string, unknown> = {
        authorization: 'fictional',
        nested: {
            private_key: 'fictional',
            normal: 'token=fictional',
            list: [{ password: 'fictional' }, true, 2, null],
        },
        invalid: Infinity,
        callback: () => undefined,
    };
    value.cycle = value;
    Object.defineProperty(value, 'getter', {
        enumerable: true,
        get: () => {
            throw new Error('getter_must_not_execute');
        },
    });
    const array: unknown[] = [];
    Object.defineProperty(array, '0', {
        get: () => {
            throw new Error('array_getter_must_not_execute');
        },
    });
    value.array = array;
    const result = sanitizer.context(value)!;
    assert.deepEqual(result.array, [null]);
    assert.ok(!JSON.stringify(result).includes('fictional'));
    assert.equal(result.authorization, '[REDACTED]');
    assert.equal(result.cycle, '[TRUNCATED]');
    assert.equal('getter' in result, false);
    assert.equal('invalid' in result, false);
    assert.equal('callback' in result, false);
    assert.equal(
        Object.keys(
            sanitizer.context(
                Object.fromEntries(
                    Array.from({ length: 100 }, (_, index) => [
                        'field' + index,
                        index,
                    ]),
                ),
            )!,
        ).length,
        50,
    );
    const broad = Object.fromEntries(
        Array.from({ length: 50 }, (_, index) => [
            'branch' + index,
            Object.fromEntries(
                Array.from({ length: 50 }, (_, child) => [
                    'token' + child,
                    'fictional',
                ]),
            ),
        ]),
    );
    const bounded = sanitizer.context(broad)!;
    const values = (value: unknown): number =>
        value !== null && typeof value === 'object'
            ? 1 +
              Object.values(value).reduce<number>(
                  (sum, child) => sum + values(child),
                  0,
              )
            : 1;
    assert.ok(values(bounded) <= 500);
    let nested: unknown = 'example';

    for (let index = 0; index < 30; index++) {
        nested = { child: nested };
    }

    assert.ok(
        JSON.stringify(sanitizer.context(nested)).includes('[TRUNCATED]'),
    );
    const proto = sanitizer.context(
        JSON.parse('{"__proto__":{"password":"fictional"},"normal":true}'),
    )!;
    assert.equal(Object.getPrototypeOf(proto), null);
    assert.equal(sanitizer.context(new Date()), null);
    assert.equal(sanitizer.context([]), null);
    assert.equal(sanitizer.context({}), null);
});

test(
    'event persistence is idempotent under concurrency, prevents cross-run replay and stores only sanitized details',
    { skip: !process.env.NETKEEP_TEST_DATABASE_URL },
    async () => {
        await isolatedDatabase(async (database) => {
            await new Migrator(database).run();
            const device = (
                await database.query<{ id: string }>(
                    "INSERT INTO devices (uuid,name,ip_address,oxidized_model) VALUES ($1,'Example Router','192.0.2.10','ios') RETURNING id",
                    [randomUUID()],
                )
            ).rows[0]!.id;
            const runs = await database.query<{ id: string }>(
                "INSERT INTO collection_runs (uuid,device_id,trigger,status,scheduled_for) VALUES ($1,$3,'manual','failed',CURRENT_TIMESTAMP),($2,$3,'manual','failed',CURRENT_TIMESTAMP) RETURNING id",
                [randomUUID(), randomUUID(), device],
            );
            const runId = runs.rows[0]!.id;
            const otherId = runs.rows[1]!.id;
            const service = new CollectionEventsService(database);
            const eventId = randomUUID();
            const options = {
                eventId,
                occurredAt: new Date('2026-01-02T03:04:05Z'),
                message: 'password=fictional-sensitive-value',
                context: { token: 'fictional-sensitive-value', retry: 3 },
            };
            const recorded = await Promise.all(
                Array.from({ length: 8 }, () =>
                    service.record(runId, 'failure', options),
                ),
            );
            assert.equal(new Set(recorded.map((event) => event.id)).size, 1);
            assert.equal(
                (await database.query('SELECT id FROM collection_run_events'))
                    .rowCount,
                1,
            );
            const stored = recorded[0]!;
            assert.equal(
                stored.occurred_at.toISOString(),
                '2026-01-02T03:04:05.000Z',
            );
            assert.equal(stored.technical_message, 'password=[REDACTED]');
            assert.deepEqual(stored.context, { token: '[REDACTED]', retry: 3 });
            assert.ok(
                !JSON.stringify(recorded).includes('fictional-sensitive-value'),
            );
            const repeated = await service.record(runId, 'changed', {
                eventId: eventId.toUpperCase(),
                message: 'different',
            });
            assert.equal(repeated.code, 'failure');
            assert.equal(repeated.id, stored.id);
            await assert.rejects(
                service.record(otherId, 'failure', { eventId }),
                { message: 'event_id_replayed' },
            );

            for (const [id, code, opts] of [
                ['0', 'failure', {}],
                [runId, 'not a code', {}],
                [runId, 'failure', { eventId: 'invalid' }],
                [runId, 'failure', { source: 'bad\nsource' }],
                [runId, 'failure', { occurredAt: new Date(NaN) }],
            ] as const) {
                await assert.rejects(service.record(id, code, opts), {
                    message: 'collection_event_invalid',
                });
            }

            const contestedId = randomUUID();
            const contested = await Promise.allSettled([
                service.record(runId, 'failure', { eventId: contestedId }),
                service.record(otherId, 'failure', { eventId: contestedId }),
            ]);
            assert.equal(
                contested.filter((result) => result.status === 'fulfilled')
                    .length,
                1,
            );
            const failure = contested.find(
                (result) => result.status === 'rejected',
            );
            assert.ok(failure?.status === 'rejected');
            assert.equal(
                (failure.reason as Error).message,
                'event_id_replayed',
            );
        });
    },
);
