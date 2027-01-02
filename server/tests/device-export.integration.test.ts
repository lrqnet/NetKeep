import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { createApplication } from '../application.js';
import { hashPassword } from '../auth/passwords.js';
import { Migrator } from '../database/migrator.js';
import { DevicesService } from '../devices/devices.service.js';
import { csvRow } from '../devices/device-csv.js';
import { UsersModel } from '../models/users.model.js';
import { CredentialCipher } from '../security/credential-cipher.js';
import { isolatedDatabase } from './helpers/database.js';
import { HttpClient } from './helpers/http-client.js';

test('CSV escapes separators, quotes and newlines and neutralizes formula cells', () => {
    assert.equal(
        csvRow(['Example, "Router"', 'line\nbreak', null, 22]),
        '"Example, ""Router""","line\nbreak",,22\n',
    );

    for (const value of [
        '=1+1',
        '+SUM(1)',
        '@example',
        '-1+1',
        '\t=1+1',
        ' \n=1+1',
    ]) {
        assert.ok(csvRow([value]).includes("'" + value));
    }
});

test(
    'device CSV iterates bounded batches, omits deleted records and audits before output',
    { skip: !process.env.NETKEEP_TEST_DATABASE_URL },
    async () => {
        await isolatedDatabase(async (database) => {
            await new Migrator(database).run();
            await database.query(
                "INSERT INTO users (name,email,password,role) VALUES ('Example Viewer','viewer@example.test','fictional-hash','viewer')",
            );
            const actor = await new UsersModel(database).findByEmail(
                'viewer@example.test',
            );
            assert.ok(actor);
            await database.query(
                "INSERT INTO devices (uuid,name,ip_address,oxidized_model,password_override) SELECT md5('fictional-device-'||n)::uuid,'Example Router '||n,'192.0.2.10','ios','fictional-sensitive-ciphertext' FROM generate_series(1,501) n",
            );
            const service = new DevicesService(
                database,
                new CredentialCipher('f'.repeat(32)),
            );
            const context = { ip: '127.0.0.1', userAgent: 'Example Test' };
            const generator = service.exportCsv(actor, 'en', context);
            const header = await generator.next();
            assert.equal(
                header.value,
                '\uFEFFname,hostname,ip_address,port,transport,manufacturer,hardware_model,oxidized_model,group,site,enabled\n',
            );
            await database.query(
                "INSERT INTO devices (uuid,name,ip_address,oxidized_model) VALUES ($1,'Example Later','192.0.2.11','ios')",
                [randomUUID()],
            );
            await database.query(
                'UPDATE devices SET deleted_at=CURRENT_TIMESTAMP WHERE name=$1',
                ['Example Router 2'],
            );
            const lines = [];

            for await (const line of generator) {
                lines.push(line);
            }

            assert.equal(lines.length, 500);
            assert.match(lines[0]!, /^"Example Router 1",/u);
            assert.match(lines.at(-1)!, /^"Example Router 501",/u);
            assert.equal(lines.join('').includes('Example Router 2,'), false);
            assert.equal(lines.join('').includes('Example Later'), false);
            assert.equal(lines.join('').includes('fictional-sensitive'), false);
            assert.deepEqual(
                (
                    await database.query(
                        "SELECT metadata FROM audit_events WHERE action='devices.exported'",
                    )
                ).rows[0]!.metadata,
                { format: 'csv' },
            );
            await database.query(
                "ALTER TABLE audit_events ADD CONSTRAINT fictional_export_failure CHECK (action <> 'devices.exported') NOT VALID",
            );
            await assert.rejects(
                service.exportCsv(actor, 'en', context).next(),
                { message: 'database_operation_failed' },
            );
        });
    },
);

test(
    'CSV download preserves filename, localization, access and excludes secrets',
    { skip: !process.env.NETKEEP_TEST_DATABASE_URL },
    async () => {
        await isolatedDatabase(async (database) => {
            await new Migrator(database).run();
            const password = 'Fictional-Export-Password-42!';
            await database.query(
                "INSERT INTO users (name,email,password,role,locale) VALUES ('Example Viewer','viewer@example.test',$1,'viewer','pt_BR')",
                [await hashPassword(password)],
            );
            await database.query(
                "INSERT INTO devices (uuid,name,ip_address,oxidized_model,password_override,enabled) VALUES ($1,'=1+1','192.0.2.10','ios','fictional-sensitive-secret',false)",
                [randomUUID()],
            );
            const app = await createApplication(database, {
                appKey: 'f'.repeat(32),
                sessionLifetime: 7200000,
                secureCookies: false,
                trustedProxies: ['loopback'],
            });
            await app.listen(0, '127.0.0.1');

            try {
                const client = new HttpClient(await app.getUrl());
                assert.equal(
                    (await client.request('/devices/export')).headers.get(
                        'location',
                    ),
                    '/login',
                );
                await client.request('/login', {
                    method: 'POST',
                    body: { email: 'viewer@example.test', password },
                });
                assert.equal(
                    (await client.request('/devices/export')).headers.get(
                        'location',
                    ),
                    '/setup',
                );
                await database.query(
                    "INSERT INTO organizations (name,slug,setup_completed_at) VALUES ('Example Organization','example',CURRENT_TIMESTAMP)",
                );

                for (const [locale, first, last] of [
                    ['pt_BR', 'nome', 'ativo'],
                    ['es', 'nombre', 'activo'],
                    ['en', 'name', 'enabled'],
                ]) {
                    await database.query('UPDATE users SET locale=$1', [
                        locale,
                    ]);
                    const response = await client.request('/devices/export');
                    assert.equal(response.status, 200);
                    assert.equal(
                        response.headers.get('content-disposition'),
                        'attachment; filename="netkeep-devices.csv"',
                    );
                    assert.equal(
                        response.headers.get('cache-control'),
                        'no-store, private',
                    );
                    assert.match(
                        response.headers.get('content-type')!,
                        /^text\/csv/u,
                    );
                    const bytes = new Uint8Array(await response.arrayBuffer());
                    assert.deepEqual([...bytes.slice(0, 3)], [239, 187, 191]);
                    const text = new TextDecoder().decode(bytes);
                    assert.ok(text.startsWith(first + ','));
                    assert.ok(text.split('\n')[0]!.endsWith(',' + last));
                    assert.ok(text.includes("'=1+1,"));
                    assert.equal(text.includes('fictional-sensitive'), false);
                }
            } finally {
                await app.close();
            }
        });
    },
);
