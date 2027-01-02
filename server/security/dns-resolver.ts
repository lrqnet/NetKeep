import { Resolver } from 'node:dns/promises';

type AddressResolver = {
    resolve4(host: string): Promise<string[]>;
    resolve6(host: string): Promise<string[]>;
};

export class DnsResolver {
    constructor(
        private readonly resolver: AddressResolver = new Resolver({
            timeout: 2000,
            tries: 2,
        }),
    ) {}

    async resolve(host: string): Promise<string[]> {
        const results = await Promise.allSettled([
            this.resolver.resolve4(host),
            this.resolver.resolve6(host),
        ]);
        const addresses: string[] = [];

        for (const result of results) {
            if (result.status === 'fulfilled') {
                addresses.push(...result.value);
            } else {
                const error: unknown = result.reason;
                const code =
                    typeof error === 'object' &&
                    error !== null &&
                    'code' in error
                        ? error.code
                        : undefined;

                if (code !== 'ENODATA' && code !== 'ENOTFOUND') {
                    throw new Error('network_resolution_failed');
                }
            }
        }

        return [...new Set(addresses.map((address) => address.toLowerCase()))];
    }
}
