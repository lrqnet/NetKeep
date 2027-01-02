export class HttpClient {
    readonly cookies = new Map<string, string>();

    constructor(readonly origin: string) {}

    async request(
        path: string,
        options: {
            method?: string;
            body?: unknown;
            headers?: Record<string, string>;
            csrf?: boolean;
        } = {},
    ): Promise<Response> {
        const headers: Record<string, string> = {
            Accept: 'text/html',
            'X-Inertia': 'true',
            Cookie: [...this.cookies]
                .map(([key, value]) => `${key}=${value}`)
                .join('; '),
            ...options.headers,
        };

        if (options.csrf !== false && this.cookies.has('XSRF-TOKEN')) {
            headers['X-XSRF-TOKEN'] = decodeURIComponent(
                this.cookies.get('XSRF-TOKEN')!,
            );
        }

        if (options.body !== undefined) {
            headers['Content-Type'] = 'application/json';
        }

        const response = await fetch(`${this.origin}${path}`, {
            method: options.method ?? 'GET',
            headers,
            body:
                options.body === undefined
                    ? undefined
                    : JSON.stringify(options.body),
            redirect: 'manual',
        });

        for (const cookie of response.headers.getSetCookie()) {
            const [pair] = cookie.split(';');
            const separator = pair!.indexOf('=');
            const name = pair!.slice(0, separator);
            const value = pair!.slice(separator + 1);

            if (value) {
                this.cookies.set(name, value);
            } else {
                this.cookies.delete(name);
            }
        }

        return response;
    }
}
