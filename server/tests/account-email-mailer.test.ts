import assert from 'node:assert/strict';
import { test } from 'node:test';
import { AccountEmailMailer } from '../mail/account-email-mailer.js';
import { SmtpMailer } from '../mail/smtp-mailer.js';

test('email changes notify both addresses independently and skip unchanged addresses', async (t) => {
    const transport = new SmtpMailer();
    const sent: Array<{ to: string; subject: string; body: string }> = [];
    t.mock.method(
        transport,
        'send',
        async (to: string, subject: string, body: string) => {
            sent.push({ to, subject, body });

            if (to === 'old@example.test') {
                throw new Error('fictional-transport-failure');
            }
        },
    );
    const mailer = new AccountEmailMailer(transport);
    await mailer.changed('old@example.test', 'new@example.test', 'pt_BR');
    assert.deepEqual(
        sent.map((entry) => entry.to),
        ['old@example.test', 'new@example.test'],
    );
    assert.match(sent[1]!.body, /Endereço anterior: old@example.test/);
    assert.match(sent[1]!.body, /Novo endereço: new@example.test/);
    await mailer.changed('new@example.test', 'new@example.test', 'en');
    assert.equal(sent.length, 2);
});
