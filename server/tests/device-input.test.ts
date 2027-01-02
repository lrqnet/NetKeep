import assert from 'node:assert/strict';
import { test } from 'node:test';
import { deviceInput } from '../devices/device-input.js';
import { validationMessage } from '../auth/validation-messages.js';

const valid = {
    name: 'Example Router',
    ip_address: '192.0.2.10',
    port: '22',
    transport: 'ssh',
    oxidized_model: 'ios',
    backup_interval: '3600',
    timeout: '20',
};

test('device input rejects malformed addresses, limits, references and tags', () => {
    for (const [field, value] of [
        ['ip_address', 'example.test'],
        ['port', true],
        ['port', '0x16'],
        ['port', 65536],
        ['backup_interval', 299],
        ['timeout', 301],
        ['oxidized_model', '../escape'],
        ['transport', 'http'],
        ['site_id', Number.MAX_SAFE_INTEGER + 1],
        ['tags', ['x'.repeat(65)]],
        ['tag_list', 'x'.repeat(65)],
        ['remove_secrets', 'false'],
    ] as const) {
        const result = deviceInput({ ...valid, [field]: value });
        assert.ok('error' in result, field);
        assert.ok(
            result.error.field.startsWith(field === 'tags' ? 'tags.' : field),
        );
    }

    assert.match(
        validationMessage('en', 'port', 'between', 1, 65535),
        /1 and 65535/u,
    );
});

test('device input preserves secret bytes, normalizes tags and discards untrusted state', () => {
    const result = deviceInput({
        ...valid,
        name: ' Example Router ',
        password_override: ' fictional secret ',
        enabled: true,
        approval_status: 'approved',
        status: 'healthy',
        tags: ['ignored'],
        tag_list: ' Alpha, Beta, Alpha, ,',
        remove_secrets: '0',
        credential_profile_id: '',
    });
    assert.ok('value' in result);
    assert.equal(result.value.name, 'Example Router');
    assert.equal(result.value.password_override, ' fictional secret ');
    assert.equal(result.value.port, 22);
    assert.equal(result.value.remove_secrets, false);
    assert.equal(result.value.credential_profile_id, null);
    assert.deepEqual(result.value.tags, ['Alpha', 'Beta']);
    assert.equal(Object.hasOwn(result.value, 'enabled'), false);
    assert.equal(Object.hasOwn(result.value, 'approval_status'), false);
    assert.equal(Object.hasOwn(result.value, 'status'), false);
});
