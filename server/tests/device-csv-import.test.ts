import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
    parseDeviceCsv,
    csvRow,
    deviceCsvHeader,
} from '../devices/device-csv.js';

test('CSV import recognizes localized and normalized headers and quoted multiline fields', () => {
    for (const header of [
        'name,ip_address,oxidized_model',
        'nome,endereco_ip,modelo_oxidized',
        'nombre,direccion_ip,modelo_oxidized',
        'Name,IP-Address,Oxidized Model',
    ]) {
        const result = parseDeviceCsv(
            '\uFEFF' +
                header +
                '\r\n"Example, ""Router""\nMultiline",192.0.2.10,ios\r\n',
        );
        assert.ok('records' in result);
        assert.equal(result.rows, 1);
        assert.deepEqual(result.rowErrors, []);
        assert.equal(
            result.records[0]!.values.name,
            'Example, "Router"\nMultiline',
        );
        assert.equal(result.records[0]!.values.ip_address, '192.0.2.10');
    }

    assert.ok(
        'records' in
            parseDeviceCsv(
                '\uFEFF"name",ip_address,oxidized_model\nExample,192.0.2.10,ios',
            ),
    );
});

test('CSV import rejects duplicate aliases, invalid structure and bounded resource abuse', () => {
    assert.deepEqual(parseDeviceCsv('name,nome,ip_address,oxidized_model\n'), {
        error: 'duplicate_columns',
    });
    assert.deepEqual(parseDeviceCsv('name,ip_address\n'), {
        error: 'missing_columns',
    });

    for (const text of [
        'name,ip_address,oxidized_model\n"unfinished',
        'name,ip_address,oxidized_model\n"closed"invalid,192.0.2.10,ios',
        'name,ip_address,oxidized_model\nnull\0byte,192.0.2.10,ios',
        ','.repeat(128),
    ]) {
        assert.deepEqual(parseDeviceCsv(text), { error: 'malformed' });
    }

    assert.deepEqual(parseDeviceCsv('x'.repeat(5 * 1024 * 1024 + 1)), {
        error: 'file_size',
    });
    assert.deepEqual(
        parseDeviceCsv(
            'name,ip_address,oxidized_model\n' +
                'Example,192.0.2.10,ios\n'.repeat(10001),
        ),
        { error: 'record_limit' },
    );
});

test('CSV import handles short and oversized rows and discards unrecognized columns safely', () => {
    const result = parseDeviceCsv(
        'name,ip_address,oxidized_model,__proto__,password_override\nExample,192.0.2.10,ios,unsafe,fictional-secret\nShort\nToo,many,columns,in,this,row\n',
    );
    assert.ok('records' in result);
    assert.equal(result.rows, 3);
    assert.equal(result.records.length, 2);
    assert.deepEqual(
        result.records.map((record) => record.row),
        [2, 3],
    );
    assert.equal(result.records[1]!.values.ip_address, null);
    assert.deepEqual(result.rowErrors, [{ row: 4, error: 'column_count' }]);
    assert.equal(Object.hasOwn(result.records[0]!.values, '__proto__'), false);
    assert.equal(
        Object.hasOwn(result.records[0]!.values, 'password_override'),
        false,
    );
    assert.equal(JSON.stringify(result).includes('fictional-secret'), false);
});

test('CSV import reads the generated localized export and retains formula protection', () => {
    const result = parseDeviceCsv(
        deviceCsvHeader('pt_BR') +
            csvRow([
                '=1+1',
                null,
                '192.0.2.10',
                22,
                'ssh',
                null,
                null,
                'ios',
                null,
                null,
                '0',
            ]),
    );
    assert.ok('records' in result);
    assert.equal(result.records[0]!.values.name, "'=1+1");
    assert.equal(result.records[0]!.values.enabled, '0');
});
