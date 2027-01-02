import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { createApplication } from '../application.js';
import { hashPassword } from '../auth/passwords.js';
import { Migrator } from '../database/migrator.js';
import { CredentialCipher } from '../security/credential-cipher.js';
import { DevicesService } from '../devices/devices.service.js';
import { isolatedDatabase } from './helpers/database.js';
import { HttpClient } from './helpers/http-client.js';

test(
    'device listing paginates, searches and exposes only safe relations and options',
    { skip: !process.env.NETKEEP_TEST_DATABASE_URL },
    async () => {
        await isolatedDatabase(async (database) => {
            await new Migrator(database).run();
            const group = (
                await database.query(
                    "INSERT INTO device_groups (name) VALUES ('Example Group') RETURNING id",
                )
            ).rows[0]!.id;
            const site = (
                await database.query(
                    "INSERT INTO sites (name) VALUES ('Example Site') RETURNING id",
                )
            ).rows[0]!.id;
            const credential = (
                await database.query(
                    "INSERT INTO credential_profiles (name,password) VALUES ('Example Profile','fictional-sensitive-ciphertext') RETURNING id",
                )
            ).rows[0]!.id;
            const tag = (
                await database.query(
                    "INSERT INTO tags (name,color) VALUES ('Example Tag','#112233') RETURNING id",
                )
            ).rows[0]!.id;
            await database.query(
                "INSERT INTO organizations (name,slug,settings) VALUES ('Example Organization','example',$1)",
                [
                    JSON.stringify({
                        default_backup_interval: 7200,
                        default_timeout: 40,
                        dangerous_features: { telnet: { enabled: true } },
                        fictional_secret: 'fictional-sensitive-setting',
                    }),
                ],
            );
            await database.query(
                "INSERT INTO custom_models (name,slug,ruby_source,status) VALUES ('Example Published','example_published','fictional-sensitive-source','published'),('Example Draft','example_draft','fictional-sensitive-source','draft')",
            );

            for (let index = 0; index < 27; index++) {
                const device = (
                    await database.query(
                        "INSERT INTO devices (uuid,name,hostname,ip_address,oxidized_model,device_group_id,site_id,credential_profile_id,password_override,variables,created_at,deleted_at) VALUES ($1,$2,'router.example.test','192.0.2.10','ios',$3,$4,$5,'fictional-sensitive-password',$6,CURRENT_TIMESTAMP,CASE WHEN $7 THEN CURRENT_TIMESTAMP ELSE NULL END) RETURNING id",
                        [
                            randomUUID(),
                            `Example Router ${index}`,
                            group,
                            site,
                            credential,
                            JSON.stringify({
                                secret: 'fictional-sensitive-variable',
                            }),
                            index === 26,
                        ],
                    )
                ).rows[0]!.id;
                await database.query(
                    'INSERT INTO device_tag (device_id,tag_id) VALUES ($1,$2)',
                    [device, tag],
                );
            }

            const service = new DevicesService(
                database,
                new CredentialCipher('f'.repeat(32)),
            );
            const first = await service.page('', 1);
            assert.equal(first.devices.total, 26);
            assert.equal(first.devices.data.length, 25);
            assert.equal(first.devices.data[0]!.name, 'Example Router 25');
            assert.equal(first.devices.data[0]!.group.name, 'Example Group');
            assert.equal(first.devices.data[0]!.site.name, 'Example Site');
            assert.equal(
                first.devices.data[0]!.credentials.name,
                'Example Profile',
            );
            assert.equal(first.devices.data[0]!.tags[0].color, '#112233');
            assert.equal(first.devices.next_page_url, '/devices?page=2');
            assert.equal((await service.page('', 2)).devices.data.length, 1);
            assert.equal(
                (await service.page('ROUTER.EXAMPLE', 1)).devices.total,
                26,
            );
            assert.equal((await service.page('192.0.2.', 1)).devices.total, 26);
            assert.equal(
                (await service.page("' OR true --", 1)).devices.total,
                0,
            );
            assert.equal(
                (await service.page('Example Router 25', 1)).devices.total,
                1,
            );
            assert.equal(
                (await service.page('Example Router 25', 2)).devices
                    .prev_page_url,
                '/devices?search=Example+Router+25&page=1',
            );
            assert.deepEqual(first.options.defaults, {
                backup_interval: 7200,
                timeout: 40,
            });
            assert.equal(first.options.telnetEnabled, true);
            assert.ok(first.options.oxidizedModels.includes('ios'));
            assert.ok(
                first.options.oxidizedModels.includes('example_published'),
            );
            assert.equal(
                first.options.oxidizedModels.includes('example_draft'),
                false,
            );
            assert.equal(
                JSON.stringify(first).includes('fictional-sensitive'),
                false,
            );
        });
    },
);

test(
    'device page requires login and setup and preserves viewer permissions and validation',
    { skip: !process.env.NETKEEP_TEST_DATABASE_URL },
    async () => {
        await isolatedDatabase(async (database) => {
            await new Migrator(database).run();
            const password = 'Fictional-Devices-Password-42!';
            await database.query(
                "INSERT INTO users (name,email,password,role) VALUES ('Example Viewer','viewer@example.test',$1,'viewer')",
                [await hashPassword(password)],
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
                    (await client.request('/devices')).headers.get('location'),
                    '/login',
                );
                await client.request('/login', {
                    method: 'POST',
                    body: { email: 'viewer@example.test', password },
                });
                assert.equal(
                    (await client.request('/devices')).headers.get('location'),
                    '/setup',
                );
                await database.query(
                    "INSERT INTO organizations (name,slug,setup_completed_at) VALUES ('Example Organization','example',CURRENT_TIMESTAMP)",
                );
                const response = await client.request(
                    '/devices?search=%20Example%20',
                );
                const page = await response.json();
                assert.equal(response.status, 200);
                assert.equal(
                    response.headers.get('cache-control'),
                    'no-store, private',
                );
                assert.equal(page.component, 'devices/index');
                assert.equal(page.props.filters.search, 'Example');
                assert.equal(page.props.canManage, false);
                assert.equal(page.props.canApprove, false);
                assert.deepEqual(page.props.options.defaults, {
                    backup_interval: 3600,
                    timeout: 20,
                });
                assert.equal(page.props.options.telnetEnabled, false);
                assert.equal(
                    (await client.request('/devices?page=0')).status,
                    422,
                );
                assert.equal(
                    (
                        await client.request(
                            '/devices?search=first&search=second',
                        )
                    ).status,
                    422,
                );
            } finally {
                await app.close();
            }
        });
    },
);

test(
    'device edit page preserves fields and tabs without exposing encrypted overrides',
    { skip: !process.env.NETKEEP_TEST_DATABASE_URL },
    async () => {
        await isolatedDatabase(async (database) => {
            await new Migrator(database).run();
            const cipher = new CredentialCipher('f'.repeat(32));
            const secret = cipher.encrypt('fictional-device-secret');
            const password = 'Fictional-Edit-Password-42!';
            await database.query(
                "INSERT INTO users (name,email,password,role) VALUES ('Example Operator','operator@example.test',$1,'operator')",
                [await hashPassword(password)],
            );
            await database.query(
                "INSERT INTO organizations (name,slug,setup_completed_at) VALUES ('Example Organization','example',CURRENT_TIMESTAMP)",
            );
            const id = (
                await database.query(
                    "INSERT INTO devices (uuid,name,ip_address,oxidized_model,password_override,enable_secret_override,approved_at,ssh_host_key_fingerprint,variables) VALUES ($1,'Example Router','192.0.2.10','ios',$2,$3,'2026-01-01 12:00:00','fictional-fingerprint',$4) RETURNING id",
                    [
                        randomUUID(),
                        secret,
                        cipher.encrypt('  '),
                        JSON.stringify({
                            secret: 'fictional-unlisted-variable',
                        }),
                    ],
                )
            ).rows[0]!.id as string;

            for (const name of ['Zulu', 'Alpha']) {
                const tag = (
                    await database.query(
                        'INSERT INTO tags (name) VALUES ($1) RETURNING id',
                        [name],
                    )
                ).rows[0]!.id;
                await database.query(
                    'INSERT INTO device_tag (device_id,tag_id) VALUES ($1,$2)',
                    [id, tag],
                );
            }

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
                    (await client.request(`/devices/${id}/edit`)).headers.get(
                        'location',
                    ),
                    '/login',
                );
                await client.request('/login', {
                    method: 'POST',
                    body: { email: 'operator@example.test', password },
                });
                const response = await client.request(
                    `/devices/${id}/edit?tab=collections`,
                );
                assert.equal(response.status, 200);
                const page = await response.json();
                assert.equal(page.component, 'devices/edit');
                assert.equal(page.props.initialTab, 'collections');
                assert.equal(page.props.canManage, true);
                assert.equal(page.props.canApprove, false);
                assert.equal(page.props.device.has_password_override, true);
                assert.equal(
                    page.props.device.has_enable_secret_override,
                    false,
                );
                assert.equal(
                    page.props.device.approved_at,
                    '2026-01-01T12:00:00.000Z',
                );
                assert.equal(
                    page.props.device.ssh_host_key_fingerprint,
                    'fictional-fingerprint',
                );
                assert.deepEqual(page.props.device.tags, ['Alpha', 'Zulu']);
                assert.equal(
                    Object.hasOwn(page.props.device, 'password_override'),
                    false,
                );
                assert.equal(
                    Object.hasOwn(page.props.device, 'enable_secret_override'),
                    false,
                );
                assert.equal(JSON.stringify(page).includes(secret), false);
                assert.equal(
                    JSON.stringify(page).includes('fictional-device-secret'),
                    false,
                );
                assert.equal(
                    JSON.stringify(page).includes(
                        'fictional-unlisted-variable',
                    ),
                    false,
                );
                assert.equal(
                    (
                        await (
                            await client.request(
                                `/devices/${id}/edit?tab=unknown`,
                            )
                        ).json()
                    ).props.initialTab,
                    'configuration',
                );
                assert.equal(
                    (await client.request('/devices/9223372036854775808/edit'))
                        .status,
                    404,
                );
                assert.equal(
                    (await client.request('/devices/999999/edit')).status,
                    404,
                );
                await database.query(
                    'UPDATE devices SET password_override=NULL,enable_secret_override=NULL WHERE id=$1',
                    [id],
                );
                const cleared = await (
                    await client.request(`/devices/${id}/edit`)
                ).json();
                assert.equal(cleared.props.device.has_password_override, false);
                await database.query(
                    'UPDATE devices SET deleted_at=CURRENT_TIMESTAMP WHERE id=$1',
                    [id],
                );
                assert.equal(
                    (await client.request(`/devices/${id}/edit`)).status,
                    404,
                );
            } finally {
                await app.close();
            }
        });
    },
);
