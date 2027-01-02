import { createHmac } from 'node:crypto';
import session from 'express-session';
import type { RequestHandler } from 'express';
import type { Database } from '../database/database.js';
import type { WebConfiguration } from './authentication-context.js';
import { SessionStore } from './session-store.js';

export function sessionMiddleware(
    database: Database,
    configuration: WebConfiguration,
): RequestHandler {
    const keys = [
        configuration.appKey,
        ...(configuration.previousAppKeys ?? []),
    ];
    const secret = (purpose: string): string[] =>
        keys.map((key) =>
            createHmac('sha256', key).update(purpose).digest('base64'),
        );
    const normal = session({
        name: 'netkeep_session',
        secret: secret('netkeep:session:normal:v1'),
        store: new SessionStore(database, configuration.sessionLifetime),
        resave: false,
        saveUninitialized: false,
        rolling: true,
        cookie: (request) => ({
            httpOnly: true,
            secure: request.canonicalAuthentication
                ? true
                : configuration.secureCookies,
            sameSite: 'lax',
            path: '/',
            maxAge: configuration.sessionLifetime,
        }),
    });
    const recovery = session({
        name: 'netkeep_recovery_session',
        secret: secret('netkeep:session:recovery:v1'),
        store: new SessionStore(database, 300000),
        resave: false,
        saveUninitialized: false,
        rolling: true,
        cookie: {
            httpOnly: true,
            secure: false,
            sameSite: 'lax',
            path: '/',
        },
    });

    return (request, response, next) => {
        if (request.unsafeHttpIpLogin) {
            recovery(request, response, next);
        } else {
            normal(request, response, next);
        }
    };
}
