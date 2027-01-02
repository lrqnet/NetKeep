import { createHash, timingSafeEqual } from 'node:crypto';
import express from 'express';
import type { Request, Response, NextFunction } from 'express';

export function reporterMiddleware(token: string) {
    const router = express.Router();
    router.post(
        '/internal/oxidized/events',
        (request: Request, response: Response, next: NextFunction) => {
            response.setHeader('Cache-Control', 'no-store');
            const supplied = request.get('X-NetKeep-Token') ?? '';

            if (
                !/^app(?::\d{1,5})?$/iu.test(request.headers.host ?? '') ||
                !token ||
                !supplied ||
                !timingSafeEqual(
                    createHash('sha256').update(token).digest(),
                    createHash('sha256').update(supplied).digest(),
                )
            ) {
                response.status(403).json({ message: 'Forbidden' });

                return;
            }

            if (!request.is('application/json')) {
                response
                    .status(415)
                    .json({ message: 'Unsupported Media Type' });

                return;
            }

            next();
        },
        express.json({ limit: 8192, inflate: false }),
    );
    router.use(
        (
            error: unknown,
            _request: Request,
            response: Response,
            next: NextFunction,
        ) => {
            if (response.headersSent) {
                next(error);

                return;
            }

            const status =
                error &&
                typeof error === 'object' &&
                'status' in error &&
                [413, 415].includes(Number(error.status))
                    ? Number(error.status)
                    : 400;
            response.status(status).json({ message: 'Invalid request body' });
        },
    );

    return router;
}
