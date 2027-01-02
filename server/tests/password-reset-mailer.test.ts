import assert from 'node:assert/strict';
import { test } from 'node:test';
import nodemailer from 'nodemailer';
import { PasswordResetMailer } from '../mail/password-reset-mailer.js';

test('reset mail uses canonical HTTPS links and does not expose transport errors', async (t) => {
    const transport = nodemailer.createTransport({
        streamTransport: true,
        buffer: true,
    });
    const sent: Record<string, unknown>[] = [];
    t.mock.method(
        transport,
        'sendMail',
        async (message: Record<string, unknown>) => {
            sent.push(message);

            return { rejected: [] };
        },
    );
    const mailer = new PasswordResetMailer(transport, {
        MAIL_FROM_ADDRESS: 'noreply@example.test',
    });
    const input = {
        email: 'owner@example.test',
        token: 'a'.repeat(64),
        locale: 'pt_BR',
    };
    await mailer.send(input, 'https://example.test');
    assert.equal(sent.length, 1);
    assert.equal(sent[0]!.to, input.email);
    assert.match(
        String(sent[0]!.text),
        /https:\/\/example.test\/reset-password\/a{64}\?email=owner%40example.test/,
    );
    assert.equal(sent[0]!.disableFileAccess, true);
    await assert.rejects(mailer.send(input, 'http://example.test'), {
        message: 'password_reset_delivery_failed',
    });
    t.mock.method(transport, 'sendMail', async () => {
        throw new Error('fictional-sensitive-transport-detail');
    });
    await assert.rejects(mailer.send(input, 'https://example.test'), {
        message: 'password_reset_delivery_failed',
    });
    await assert.rejects(
        new PasswordResetMailer(undefined, { MAIL_MAILER: 'log' }).send(
            input,
            'https://example.test',
        ),
        { message: 'password_reset_delivery_failed' },
    );
});
