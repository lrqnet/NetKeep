import { randomBytes, timingSafeEqual } from 'node:crypto';
import type { Request, Response, NextFunction } from 'express';

export function csrfProtection(
    request: Request,
    response: Response,
    next: NextFunction,
): void {
    const safe = ['GET', 'HEAD', 'OPTIONS'].includes(request.method);
    const expected = request.session.csrf;
    const header = request.get('X-XSRF-TOKEN') ?? request.get('X-CSRF-TOKEN');
    const candidate: unknown = header ?? request.body?._token;

    if (
        !safe &&
        (request.get('Sec-Fetch-Site') === 'cross-site' ||
            !expected ||
            typeof candidate !== 'string' ||
            candidate.length !== expected.length ||
            Buffer.byteLength(candidate) !== Buffer.byteLength(expected) ||
            !timingSafeEqual(Buffer.from(candidate), Buffer.from(expected)))
    ) {
        response.status(419).json({ message: 'Page Expired' });

        return;
    }

    request.session.csrf ??= randomBytes(32).toString('hex');
    response.cookie('XSRF-TOKEN', request.session.csrf, {
        sameSite: 'lax',
        secure: request.session.cookie.secure === true,
        httpOnly: false,
        path: '/',
    });
    next();
}
