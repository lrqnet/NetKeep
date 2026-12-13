import type { Page, Response, Route } from '@playwright/test';

function isRetryableNetworkError(error: unknown): boolean {
    return /ERR_SSL_PROTOCOL_ERROR|ERR_NETWORK_CHANGED|EPROTO|TLS error caused the secure connection to fail/.test(
        String(error),
    );
}

async function fetchWithTlsRetry(route: Route) {
    for (let attempt = 1; attempt <= 8; attempt += 1) {
        try {
            return await route.fetch({
                maxRedirects: 0,
                headers: {
                    ...route.request().headers(),
                    'accept-encoding': 'identity',
                },
            });
        } catch (error) {
            if (attempt === 8 || !isRetryableNetworkError(error)) {
                throw error;
            }

            await new Promise((resolve) =>
                setTimeout(resolve, attempt * 1_000),
            );
        }
    }

    throw new Error('Unable to fetch the intercepted request');
}

export async function gotoWithTlsRetry(
    page: Page,
    url: string,
): Promise<Response | null> {
    for (let attempt = 1; attempt <= 8; attempt += 1) {
        try {
            return await page.goto(url);
        } catch (error) {
            if (attempt === 8 || !isRetryableNetworkError(error)) {
                throw error;
            }

            await page.waitForTimeout(attempt * 1_000);
        }
    }

    return null;
}

export async function reloadWithNetworkRetry(
    page: Page,
): Promise<Response | null> {
    for (let attempt = 1; attempt <= 8; attempt += 1) {
        try {
            return await page.reload();
        } catch (error) {
            if (attempt === 8 || !isRetryableNetworkError(error)) {
                throw error;
            }

            await page.waitForTimeout(attempt * 1_000);
        }
    }

    return null;
}

export type InertiaPayload = {
    component: string;
    props: Record<string, unknown>;
};

export async function fulfillInertiaPage(
    route: Route,
    customize: (page: InertiaPayload) => void,
): Promise<void> {
    const response = await fetchWithTlsRetry(route);
    const headers = response.headers();
    const mime = headers['content-type']?.split(';')[0];
    const json = mime === 'application/json' && headers['x-inertia'] === 'true';
    const document =
        mime === 'text/html' && route.request().isNavigationRequest();

    if (response.status() !== 200 || (!json && !document)) {
        throw new Error(
            `Expected an Inertia page, received HTTP ${response.status()} (${mime ?? 'unknown'})`,
        );
    }

    const body = await response.text();
    const pageScript =
        /<script data-page="app" type="application\/json">([\s\S]*?)<\/script>/;
    const source = json ? body : pageScript.exec(body)?.[1];

    if (!source?.trimStart().startsWith('{')) {
        throw new Error('The intercepted response has no Inertia page data.');
    }

    const page: InertiaPayload = JSON.parse(source);

    if (typeof page.component !== 'string' || !page.props) {
        throw new Error('Invalid Inertia page payload.');
    }

    customize(page);
    const serialized = JSON.stringify(page).replaceAll('<', '\\u003c');
    // APIResponse exposes decoded text. The original body headers no longer apply.
    delete headers['content-length'];
    delete headers['content-encoding'];
    delete headers['transfer-encoding'];
    await route.fulfill({
        status: 200,
        headers,
        body: json
            ? serialized
            : body.replace(pageScript, (script, data: string) =>
                  script.replace(data, () => serialized),
              ),
    });
}
