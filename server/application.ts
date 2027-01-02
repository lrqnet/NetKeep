import 'reflect-metadata';
import { resolve } from 'node:path';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import helmet from 'helmet';
import express from 'express';
import { Database } from './database/database.js';
import { databaseConfiguration } from './database/configuration.js';
import { webConfiguration } from './auth/configuration.js';
import type { WebConfiguration } from './auth/authentication-context.js';
import { sessionMiddleware } from './auth/session-middleware.js';
import { csrfProtection } from './auth/csrf.js';
import {
    loadAuthenticatedUser,
    requestSecurity,
} from './auth/request-security.js';
import { reporterMiddleware } from './internal/reporter-middleware.js';
import { AppModule } from './app.module.js';

export async function createApplication(
    database: Database = new Database(databaseConfiguration()),
    configuration: WebConfiguration = webConfiguration(),
): Promise<NestExpressApplication> {
    const app = await NestFactory.create<NestExpressApplication>(
        AppModule.register(database, configuration),
        {
            logger: false,
            bodyParser: false,
        },
    );
    app.disable('x-powered-by');
    app.set('trust proxy', configuration.trustedProxies);
    app.use(
        helmet({
            contentSecurityPolicy: {
                directives: { upgradeInsecureRequests: null },
            },
        }),
    );
    app.use(
        '/build',
        express.static(resolve('public/build'), {
            index: false,
            dotfiles: 'deny',
            fallthrough: false,
            maxAge: '1y',
            immutable: true,
        }),
    );
    const icons = new Set([
        '/favicon.ico',
        '/favicon.svg',
        '/apple-touch-icon.png',
        '/robots.txt',
    ]);
    app.use(
        (
            request: express.Request,
            response: express.Response,
            next: express.NextFunction,
        ) => {
            if (
                ['GET', 'HEAD'].includes(request.method) &&
                icons.has(request.path)
            ) {
                response.sendFile(resolve('public', request.path.slice(1)));

                return;
            }

            next();
        },
    );
    app.use(
        reporterMiddleware(
            configuration.oxidizedInternalToken ??
                process.env.OXIDIZED_INTERNAL_TOKEN ??
                '',
        ),
    );
    const web = express.Router();
    web.use(requestSecurity(database));
    web.use(
        express.json({ limit: '1mb' }),
        express.urlencoded({ extended: false, limit: '1mb' }),
    );
    web.use(sessionMiddleware(database, configuration));
    web.use(loadAuthenticatedUser(database));
    web.use(csrfProtection);
    app.use(
        (
            request: express.Request,
            response: express.Response,
            next: express.NextFunction,
        ) =>
            request.path === '/up' ||
            (request.path === '/internal/oxidized/events' &&
                request.method === 'POST')
                ? next()
                : web(request, response, next),
    );
    app.enableShutdownHooks();

    return app;
}
