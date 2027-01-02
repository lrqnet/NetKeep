import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ApprovalFingerprint } from '../devices/approval-fingerprint.js';
import type { ApprovalIdentity } from '../devices/approval-fingerprint.js';
import { CredentialCipher } from '../security/credential-cipher.js';

const fixtures: { device: ApprovalIdentity; fingerprint: string }[] = [
    {
        device: {
            hostname: null,
            ip_address: '192.0.2.10',
            port: 22,
            transport: 'ssh',
            credential_profile_id: null,
            username_override: null,
            password_override: null,
            enable_secret_override: null,
            oxidized_model: 'ios',
            custom_model_id: null,
        },
        fingerprint:
            'b235fd59382097632644e52a91866a856d2d5e2ed80146ba2cb1765af89135cc',
    },
    {
        device: {
            hostname: 'r\u00f3t\u00e9r/\ud83d\ude00.example',
            ip_address: '192.0.2.10',
            port: 2222,
            transport: 'ssh',
            credential_profile_id: '9223372036854775807',
            username_override: 'exemplo/\u00e1\t\n',
            password_override: 'fictional-password',
            enable_secret_override: ' \t\n\r\u0000\u000b',
            oxidized_model: 'ios',
            custom_model_id: '9007199254740993',
        },
        fingerprint:
            '7658ebad10ab732299112f1d0b6604b753291da64b0b8bd4409efab017805b50',
    },
    {
        device: {
            hostname: null,
            ip_address: '192.0.2.10',
            port: 22,
            transport: 'ssh',
            credential_profile_id: null,
            username_override: '\u2028\u2029\u007f',
            password_override: '\f',
            enable_secret_override: '\u00a0',
            oxidized_model: 'ios',
            custom_model_id: null,
        },
        fingerprint:
            '92db28a1c608b49ae02065636eddceb35aaf217cd7480958d58e4bb31cc421e7',
    },
];

const cipher = new CredentialCipher('f'.repeat(32));
const fingerprints = new ApprovalFingerprint(cipher);
function encrypted(device: ApprovalIdentity): ApprovalIdentity {
    return {
        ...device,
        password_override:
            device.password_override === null
                ? null
                : cipher.encrypt(device.password_override),
        enable_secret_override:
            device.enable_secret_override === null
                ? null
                : cipher.encrypt(device.enable_secret_override),
    };
}

test('approval fingerprints match PHP fixtures including Unicode, secret whitespace and bigint IDs', () => {
    for (const fixture of fixtures) {
        const stored = encrypted(fixture.device);
        assert.equal(fingerprints.calculate(stored), fixture.fingerprint);
        assert.equal(fingerprints.isCurrent(stored, fixture.fingerprint), true);
        assert.equal(
            fingerprints.calculate(encrypted(fixture.device)),
            fixture.fingerprint,
        );
    }
});

test('approval fingerprints detect changed identity and secret presence without including secret values', () => {
    const fixture = fixtures[0]!;
    const stored = encrypted(fixture.device);
    const changes: Partial<ApprovalIdentity>[] = [
        { hostname: 'router.example' },
        { ip_address: '192.0.2.11' },
        { port: 2222 },
        { transport: 'telnet' },
        { credential_profile_id: '1' },
        { username_override: 'example' },
        { password_override: cipher.encrypt('fictional-password') },
        { enable_secret_override: cipher.encrypt('fictional-enable') },
        { oxidized_model: 'junos' },
        { custom_model_id: '2' },
    ];

    for (const change of changes) {
        assert.equal(
            fingerprints.isCurrent(
                { ...stored, ...change },
                fixture.fingerprint,
            ),
            false,
        );
    }

    const first = {
        ...stored,
        password_override: cipher.encrypt('fictional-first'),
    };
    const second = {
        ...stored,
        password_override: cipher.encrypt('fictional-second'),
    };
    assert.equal(fingerprints.calculate(first), fingerprints.calculate(second));

    for (const invalid of [
        null,
        '',
        'x'.repeat(64),
        'a'.repeat(63),
        fixture.fingerprint.toUpperCase(),
        '0'.repeat(64),
    ]) {
        assert.equal(fingerprints.isCurrent(stored, invalid), false);
    }
});

test('approval identity rejects invalid identifiers, malformed strings and undecryptable credentials', () => {
    const stored = encrypted(fixtures[0]!.device);

    for (const value of [
        '0',
        '-1',
        '1.5',
        '1e3',
        '01',
        '9223372036854775808',
        '1,2',
    ]) {
        for (const field of ['credential_profile_id', 'custom_model_id']) {
            assert.throws(
                () => fingerprints.calculate({ ...stored, [field]: value }),
                { message: 'approval_identity_invalid' },
            );
        }
    }

    for (const port of [0, 65536, 1.5, NaN]) {
        assert.throws(() => fingerprints.calculate({ ...stored, port }), {
            message: 'approval_identity_invalid',
        });
    }

    assert.throws(
        () => fingerprints.calculate({ ...stored, hostname: '\ud800' }),
        { message: 'approval_identity_invalid' },
    );
    assert.throws(
        () =>
            fingerprints.calculate({
                ...stored,
                password_override: 'fictional-invalid-ciphertext',
            }),
        { message: 'credential_decryption_failed' },
    );
});
