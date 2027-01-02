const headers = {
    en: [
        'name',
        'hostname',
        'ip_address',
        'port',
        'transport',
        'manufacturer',
        'hardware_model',
        'oxidized_model',
        'group',
        'site',
        'enabled',
    ],
    pt_BR: [
        'nome',
        'hostname',
        'endereco_ip',
        'porta',
        'transporte',
        'fabricante',
        'modelo_fisico',
        'modelo_oxidized',
        'grupo',
        'site',
        'ativo',
    ],
    es: [
        'nombre',
        'hostname',
        'direccion_ip',
        'puerto',
        'transporte',
        'fabricante',
        'modelo_fisico',
        'modelo_oxidized',
        'grupo',
        'sitio',
        'activo',
    ],
};

export function deviceCsvHeader(locale: string): string {
    return (
        '\uFEFF' +
        csvRow(headers[locale === 'pt_BR' || locale === 'es' ? locale : 'en'])
    );
}

export function csvRow(values: Array<string | number | null>): string {
    return (
        values
            .map((value) => {
                let text = String(value ?? '');

                if (/^[\s]*[=+@-]/u.test(text) || /^[\t\r]/u.test(text)) {
                    text = "'" + text;
                }

                return /[,"\r\n\s]/u.test(text)
                    ? '"' + text.replaceAll('"', '""') + '"'
                    : text;
            })
            .join(',') + '\n'
    );
}

export type CsvParseResult =
    | {
          records: Array<{
              row: number;
              values: Record<string, string | null>;
          }>;
          rowErrors: Array<{ row: number; error: string }>;
          rows: number;
      }
    | {
          error:
              | 'file_size'
              | 'malformed'
              | 'duplicate_columns'
              | 'missing_columns'
              | 'record_limit';
      };

function normalizeHeader(value: string): string {
    return value
        .trim()
        .replace(/^\uFEFF/u, '')
        .toLowerCase()
        .replace(/[\s-]+/gu, '_');
}

export function parseDeviceCsv(content: string): CsvParseResult {
    if (Buffer.byteLength(content, 'utf8') > 5 * 1024 * 1024) {
        return { error: 'file_size' };
    }

    if (content.includes('\0')) {
        return { error: 'malformed' };
    }

    content = content.replace(/^\uFEFF/u, '');
    const table: string[][] = [];
    let row: string[] = [];
    let field = '';
    let state: 'start' | 'plain' | 'quoted' | 'closed' = 'start';
    const finishField = () => {
        row.push(field);
        field = '';
        state = 'start';
    };
    const finishRow = () => {
        finishField();
        table.push(row);
        row = [];
    };

    for (let index = 0; index < content.length; index++) {
        const character = content[index]!;

        if (state === 'quoted') {
            if (character === '"') {
                if (content[index + 1] === '"') {
                    field += '"';
                    index++;
                } else {
                    state = 'closed';
                }
            } else {
                field += character;
            }

            continue;
        }

        if (character === ',') {
            if (row.length >= 127) {
                return { error: 'malformed' };
            }

            finishField();
            continue;
        }

        if (character === '\n' || character === '\r') {
            finishRow();

            if (character === '\r' && content[index + 1] === '\n') {
                index++;
            }

            if (table.length > 10001) {
                return { error: 'record_limit' };
            }

            continue;
        }

        if (state === 'closed') {
            if (character === ' ' || character === '\t') {
                continue;
            }

            return { error: 'malformed' };
        }

        if (character === '"') {
            if (state !== 'start') {
                return { error: 'malformed' };
            }

            state = 'quoted';
        } else {
            field += character;
            state = 'plain';
        }
    }

    if (state === 'quoted') {
        return { error: 'malformed' };
    }

    if (field || row.length || state !== 'start') {
        finishRow();
    }

    if (table.length > 10001) {
        return { error: 'record_limit' };
    }

    const aliases = new Map<string, string>();

    for (const translated of Object.values(headers)) {
        for (const [index, header] of translated.entries()) {
            aliases.set(normalizeHeader(header), headers.en[index]!);
        }
    }

    const columns = (table.shift() ?? []).map(
        (header) =>
            aliases.get(normalizeHeader(header)) ?? normalizeHeader(header),
    );

    if (new Set(columns).size !== columns.length) {
        return { error: 'duplicate_columns' };
    }

    if (
        !['name', 'ip_address', 'oxidized_model'].every((column) =>
            columns.includes(column),
        )
    ) {
        return { error: 'missing_columns' };
    }

    const records: Array<{
        row: number;
        values: Record<string, string | null>;
    }> = [];
    const rowErrors: Array<{ row: number; error: string }> = [];

    for (const [index, values] of table.entries()) {
        if (values.length > columns.length) {
            rowErrors.push({ row: index + 2, error: 'column_count' });
            continue;
        }

        const record: Record<string, string | null> = Object.create(
            null,
        ) as Record<string, string | null>;

        for (const [columnIndex, column] of columns.entries()) {
            if (headers.en.includes(column)) {
                record[column] = values[columnIndex] ?? null;
            }
        }

        records.push({ row: index + 2, values: record });
    }

    return { records, rowErrors, rows: table.length };
}
