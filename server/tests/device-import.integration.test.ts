import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { createApplication } from '../application.js';
import { hashPassword } from '../auth/passwords.js';
import { Migrator } from '../database/migrator.js';
import { DevicesService } from '../devices/devices.service.js';
import { CredentialSyncService } from '../credentials/credential-sync.service.js';
import { UsersModel } from '../models/users.model.js';
import { CredentialCipher } from '../security/credential-cipher.js';
import { isolatedDatabase } from './helpers/database.js';
import { HttpClient } from './helpers/http-client.js';

test(
    'CSV import upserts inactive devices, preserves credentials and rolls back with audit',
    { skip: !process.env.NETKEEP_TEST_DATABASE_URL },
    async () => {
        await isolatedDatabase(async (database) => {
            await new Migrator(database).run();
            await database.query(
                "INSERT INTO users (name,email,password,role) VALUES ('Example Operator','operator@example.test','fictional-hash','operator')",
            );
            const actor = await new UsersModel(database).findByEmail(
                'operator@example.test',
            );
            assert.ok(actor);
            const cipher = new CredentialCipher('f'.repeat(32));
            const secret = cipher.encrypt('fictional-existing-secret');
            const id = (
                await database.query(
                    "INSERT INTO devices (uuid,name,ip_address,oxidized_model,password_override,backup_interval,enabled,approval_status,approval_fingerprint,next_collection_at) VALUES ($1,'Example Existing','192.0.2.1','ios',$2,7200,true,'approved','fictional-fingerprint',CURRENT_TIMESTAMP) RETURNING id",
                    [randomUUID(), secret],
                )
            ).rows[0]!.id;
            await database.query(
                "INSERT INTO backup_runs (device_id,status,started_at) VALUES ($1,'success',CURRENT_TIMESTAMP)",
                [id],
            );
            const service = new DevicesService(database, cipher);
            const context = { ip: '127.0.0.1', userAgent: 'Example Test' };
            const result = await service.importCsv(
                actor,
                'nome,endereco_ip,modelo_oxidized,grupo,site,ativo\nExample Existing,192.0.2.2,ios,Example Group,Example Site,1\nExample New,192.0.2.3,eos,Example Group,Example Site,0\nExample Invalid,not-an-ip,ios,,,0\n',
                context,
            );
            assert.ok('imported' in result);
            assert.equal(result.rows, 3);
            assert.equal(result.imported, 2);
            assert.deepEqual(result.errors, [{ row: 4, error: 'ip_address' }]);
            const rows = (
                await database.query('SELECT * FROM devices ORDER BY id')
            ).rows;
            assert.equal(rows.length, 2);
            assert.equal(rows[0]!.id, id);
            assert.equal(rows[0]!.ip_address, '192.0.2.2');
            assert.equal(rows[0]!.password_override, secret);
            assert.equal(rows[0]!.backup_interval, 7200);

            for (const row of rows) {
                assert.equal(row.enabled, false);
                assert.equal(row.approval_status, 'pending');
                assert.equal(row.approval_fingerprint, null);
                assert.equal(row.next_collection_at, null);
            }

            assert.equal(rows[1]!.port, 22);
            assert.equal(rows[1]!.transport, 'ssh');
            assert.equal(
                (await database.query('SELECT id FROM device_groups')).rowCount,
                1,
            );
            assert.equal(
                (await database.query('SELECT id FROM sites')).rowCount,
                1,
            );
            assert.equal(
                (await database.query('SELECT id FROM backup_runs')).rowCount,
                1,
            );
            assert.deepEqual(
                (
                    await database.query(
                        "SELECT metadata FROM audit_events WHERE action='devices.imported'",
                    )
                ).rows[0]!.metadata,
                {
                    format: 'csv',
                    count: 3,
                    imported: 2,
                    invalid_rows: 1,
                    enabled: false,
                },
            );
            await database.query(
                "ALTER TABLE audit_events ADD CONSTRAINT fictional_import_failure CHECK (action <> 'devices.imported') NOT VALID",
            );
            await assert.rejects(
                service.importCsv(
                    actor,
                    'name,ip_address,oxidized_model,site\nExample Rollback,192.0.2.4,ios,Example Rollback Site\n',
                    context,
                ),
                { message: 'database_operation_failed' },
            );
            assert.equal(
                (
                    await database.query(
                        "SELECT id FROM devices WHERE name='Example Rollback'",
                    )
                ).rowCount,
                0,
            );
            assert.equal(
                (
                    await database.query(
                        "SELECT id FROM sites WHERE name='Example Rollback Site'",
                    )
                ).rowCount,
                0,
            );
            await database.query("UPDATE users SET role='viewer'");
            assert.deepEqual(
                await service.importCsv(
                    actor,
                    'name,ip_address,oxidized_model\nExample Forbidden,192.0.2.4,ios\n',
                    context,
                ),
                { forbidden: true },
            );
        });
    },
);

test(
    'multipart CSV upload validates access, structure, size and reports partial import errors',
    { skip: !process.env.NETKEEP_TEST_DATABASE_URL },
    async (t) => {
        await isolatedDatabase(async (database) => {
            await new Migrator(database).run();
            const password = 'Fictional-Import-Password-42!';
            await database.query(
                "INSERT INTO users (name,email,password,role) VALUES ('Example Operator','operator@example.test',$1,'operator'),('Example Viewer','viewer@example.test',$1,'viewer')",
                [await hashPassword(password)],
            );
            await database.query(
                "INSERT INTO organizations (name,slug,setup_completed_at) VALUES ('Example Organization','example',CURRENT_TIMESTAMP)",
            );
            const app = await createApplication(database, {
                appKey: 'f'.repeat(32),
                sessionLifetime: 7200000,
                secureCookies: false,
                trustedProxies: ['loopback'],
            });
            const sync = t.mock.method(
                app.get(CredentialSyncService),
                'refreshHosts',
                async () => true,
            );
            await app.listen(0, '127.0.0.1');
            const upload = async (
                client: HttpClient,
                content: string,
                csrf = true,
            ) => {
                const form = new FormData();
                form.append(
                    'file',
                    new Blob([content], { type: 'text/csv' }),
                    'example.csv',
                );
                const headers: Record<string, string> = {
                    Cookie: [...client.cookies]
                        .map(([key, value]) => `${key}=${value}`)
                        .join('; '),
                    Accept: 'text/html',
                    'X-Inertia': 'true',
                };

                if (csrf) {
                    headers['X-XSRF-TOKEN'] = decodeURIComponent(
                        client.cookies.get('XSRF-TOKEN')!,
                    );
                }

                return fetch(client.origin + '/devices/import', {
                    method: 'POST',
                    body: form,
                    headers,
                    redirect: 'manual',
                });
            };

            try {
                const client = new HttpClient(await app.getUrl());
                await client.request('/login');
                await client.request('/login', {
                    method: 'POST',
                    body: { email: 'operator@example.test', password },
                });
                const csv =
                    'name,ip_address,oxidized_model\nExample Imported,192.0.2.10,ios\n';
                assert.equal((await upload(client, csv, false)).status, 419);
                assert.equal(
                    (
                        await upload(
                            client,
                            'name,nome,ip_address,oxidized_model\n',
                        )
                    ).status,
                    422,
                );
                assert.equal(
                    (await upload(client, 'x'.repeat(5 * 1024 * 1024 + 1)))
                        .status,
                    413,
                );
                assert.equal(sync.mock.callCount(), 0);
                assert.equal((await upload(client, csv)).status, 303);
                assert.equal(
                    (await (await client.request('/devices')).json()).flash
                        .toast.type,
                    'success',
                );
                assert.equal(sync.mock.callCount(), 1);
                assert.equal(
                    (
                        await upload(
                            client,
                            csv + 'Example Invalid,invalid,ios\n',
                        )
                    ).status,
                    303,
                );
                const page = await (await client.request('/devices')).json();
                assert.ok(page.props.errors.file);
                assert.equal(page.props.devices.total, 1);
                assert.equal(page.props.devices.data[0].enabled, false);
                sync.mock.mockImplementation(async () => false);
                assert.equal((await upload(client, csv)).status, 303);
                assert.equal(
                    (await (await client.request('/devices')).json()).flash
                        .toast.type,
                    'warning',
                );
                const viewer = new HttpClient(await app.getUrl());
                await viewer.request('/login');
                await viewer.request('/login', {
                    method: 'POST',
                    body: { email: 'viewer@example.test', password },
                });
                assert.equal((await upload(viewer, csv)).status, 403);
            } finally {
                await app.close();
            }
        });
    },
);
