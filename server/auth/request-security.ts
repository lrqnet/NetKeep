import { isIP } from 'node:net';
import type { NextFunction, Request, Response } from 'express';
import type { Database } from '../database/database.js';
import { UsersModel } from '../models/users.model.js';
import { authenticationVersion } from './authentication.service.js';

export function requestSecurity(
    database: Database,
): (request: Request, response: Response, next: NextFunction) => void {
    return (request, response, next) => {
        void (async () => {
            const organization = (
                await database.query<{
                    canonical_url: string | null;
                    domain: string | null;
                    locale: string;
                    http_ip_login: boolean;
                }>(
                    "SELECT canonical_url, domain, locale, COALESCE(settings #>> '{dangerous_features,http_ip_login,enabled}', 'false') = 'true' AS http_ip_login FROM organizations ORDER BY id LIMIT 1",
                )
            ).rows[0];
            request.organizationLocale = organization?.locale;
            const canonicalUrl =
                organization?.canonical_url ||
                (organization?.domain
                    ? `https://${organization.domain.toLowerCase()}`
                    : null);
            const canonical = canonicalUrl ? new URL(canonicalUrl) : null;
            const canonicalHost = canonical?.hostname
                .toLowerCase()
                .replace(/^\[|\]$/g, '');
            const host = request.hostname.toLowerCase().replace(/^\[|\]$/g, '');
            request.canonicalAuthentication = canonical !== null;
            request.canonicalOrigin = canonical?.origin;
            request.unsafeHttpIpLogin = Boolean(
                isIP(host) && !request.secure && organization?.http_ip_login,
            );

            if (
                !['localhost', 'app'].includes(host) &&
                !isIP(host) &&
                host !== canonicalHost
            ) {
                response.status(400).json({ message: 'Invalid host.' });

                return;
            }

            if (
                (request.path.startsWith('/passkeys/') ||
                    request.path.startsWith('/user/passkeys')) &&
                (canonical?.protocol !== 'https:' ||
                    !request.secure ||
                    host !== canonicalHost)
            ) {
                response.status(403).json({ message: 'Forbidden.' });

                return;
            }

            if (
                canonical &&
                !request.secure &&
                !request.unsafeHttpIpLogin &&
                !['/', '/locale'].includes(request.path)
            ) {
                response.redirect(
                    308,
                    host === canonicalHost
                        ? `${canonical.origin}${request.originalUrl}`
                        : '/',
                );

                return;
            }

            next();
        })().catch(() => next(new Error('request_security_unavailable')));
    };
}

export function loadAuthenticatedUser(
    database: Database,
): (request: Request, response: Response, next: NextFunction) => void {
    return (request, response, next) => {
        void (async () => {
            request.authUser = request.session.userId
                ? await new UsersModel(database).findById(
                      request.session.userId,
                  )
                : null;

            if (
                request.session.userId &&
                (!request.authUser?.is_active ||
                    request.session.authenticationVersion !==
                        authenticationVersion(request.authUser))
            ) {
                await new Promise<void>((resolve, reject) =>
                    request.session.regenerate((error: unknown) =>
                        error
                            ? reject(new Error('session_rotation_failed'))
                            : resolve(),
                    ),
                );
                request.authUser = null;
                response.redirect(303, '/login');

                return;
            }

            next();
        })().catch(() => next(new Error('authentication_unavailable')));
    };
}
