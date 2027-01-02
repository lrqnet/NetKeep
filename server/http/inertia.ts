import type { Request, Response } from 'express';

export type InertiaPage = {
    component: string;
    props: Record<string, unknown>;
    url: string;
    version: string;
    clearHistory: boolean;
    encryptHistory: boolean;
    flash?: Record<string, unknown>;
};

export type PageAssets = {
    scripts: string[];
    styles: string[];
};

function escapeAttribute(value: string): string {
    return value.replace(/[&<>"']/g, (character) => {
        const entities: Record<string, string> = {
            '&': '&amp;',
            '<': '&lt;',
            '>': '&gt;',
            '"': '&quot;',
            "'": '&#39;',
        };

        return entities[character]!;
    });
}

export function renderDocument(page: InertiaPage, assets: PageAssets): string {
    const serialized = JSON.stringify(page).replace(/</g, '\\u003c');
    const locale = escapeAttribute(
        typeof page.props.locale === 'string'
            ? page.props.locale.replace('_', '-')
            : 'pt-BR',
    );
    const styles = assets.styles
        .map(
            (path) => `<link rel="stylesheet" href="${escapeAttribute(path)}">`,
        )
        .join('');
    const scripts = assets.scripts
        .map(
            (path) =>
                `<script type="module" src="${escapeAttribute(path)}"></script>`,
        )
        .join('');

    return `<!DOCTYPE html><html lang="${locale}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><link rel="icon" href="/favicon.ico?v=1.0.1" sizes="any"><link rel="icon" href="/favicon.svg?v=1.0.1" type="image/svg+xml"><link rel="apple-touch-icon" href="/apple-touch-icon.png?v=1.0.1"><title data-inertia>NetKeep</title>${styles}${scripts}</head><body class="font-sans antialiased"><script data-page="app" type="application/json">${serialized}</script><div id="app"></div></body></html>`;
}

export function respondWithPage(
    request: Request,
    response: Response,
    page: InertiaPage,
    assets: PageAssets,
): void {
    response.vary('X-Inertia');
    response.setHeader('Cache-Control', 'no-store, private');

    if (request.get('X-Inertia') !== 'true') {
        response.type('html').send(renderDocument(page, assets));

        return;
    }

    const requestedVersion = request.get('X-Inertia-Version');

    if (
        request.method === 'GET' &&
        requestedVersion &&
        requestedVersion !== page.version
    ) {
        response.setHeader('X-Inertia-Location', page.url);
        response.status(409).end();

        return;
    }

    const only = request.get('X-Inertia-Partial-Data');
    const except = request.get('X-Inertia-Partial-Except');
    let props = page.props;

    if (request.get('X-Inertia-Partial-Component') === page.component) {
        const included = only?.split(',').map((key) => key.trim());
        const excluded = except?.split(',').map((key) => key.trim());
        props = Object.fromEntries(
            Object.entries(props).filter(
                ([key]) =>
                    key === 'errors' ||
                    ((!included || included.includes(key)) &&
                        !excluded?.includes(key)),
            ),
        );
    }

    response.setHeader('X-Inertia', 'true');
    response.json({ ...page, props });
}
