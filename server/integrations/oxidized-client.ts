import { oxidizedStates } from './oxidized-state.js';
import type { OxidizedState } from './oxidized-state.js';
export class OxidizedClient {
    constructor(
        private readonly origin = process.env.OXIDIZED_URL ??
            'http://oxidized:8888',
        private readonly timeout = Number(
            process.env.OXIDIZED_HTTP_TIMEOUT ?? 10,
        ),
        private readonly request: typeof fetch = fetch,
    ) {}

    async collectionStates(): Promise<OxidizedState[] | null> {
        try {
            const response = await this.get('nodes.json');

            if (!response.ok || !response.body) {
                await response.body?.cancel();

                return null;
            }

            const reader = response.body.getReader();
            const chunks: Uint8Array[] = [];
            let size = 0;

            try {
                for (;;) {
                    const part = await reader.read();

                    if (part.done) {
                        break;
                    }

                    size += part.value.byteLength;

                    if (size > 8 * 1024 * 1024) {
                        await reader.cancel();

                        return null;
                    }

                    chunks.push(part.value);
                }
            } finally {
                reader.releaseLock();
            }

            return oxidizedStates(
                JSON.parse(Buffer.concat(chunks).toString('utf8')),
            );
        } catch {
            return null;
        }
    }

    async health(): Promise<{ ok: boolean; status: number; nodes: number }> {
        try {
            const response = await this.get('nodes.json');
            const body: unknown = response.ok ? await response.json() : null;
            const nodes = Array.isArray(body)
                ? body.filter(
                      (node: unknown) =>
                          !node ||
                          typeof node !== 'object' ||
                          !('name' in node) ||
                          node.name !== '__netkeep_bootstrap__',
                  ).length
                : 0;

            return { ok: response.ok, status: response.status, nodes };
        } catch {
            return { ok: false, status: 0, nodes: 0 };
        }
    }
    async reload(): Promise<boolean> {
        try {
            const response = await this.get('reload');
            await response.body?.cancel();

            return response.ok;
        } catch {
            return false;
        }
    }

    async collect(node: string): Promise<boolean> {
        if (
            !/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/iu.test(
                node,
            )
        ) {
            return false;
        }

        try {
            const response = await this.get(
                'node/next/' + encodeURIComponent(node),
            );
            await response.body?.cancel();

            return response.ok;
        } catch {
            return false;
        }
    }

    private async get(path: string): Promise<Response> {
        const base = new URL(this.origin);

        if (
            !['http:', 'https:'].includes(base.protocol) ||
            base.username ||
            base.password ||
            !Number.isFinite(this.timeout) ||
            this.timeout <= 0 ||
            this.timeout > 300
        ) {
            throw new Error('invalid_collector_configuration');
        }

        return this.request(new URL(path, `${base.href.replace(/\/$/, '')}/`), {
            headers: { Accept: 'application/json' },
            redirect: 'error',
            signal: AbortSignal.timeout(this.timeout * 1000),
        });
    }
}
