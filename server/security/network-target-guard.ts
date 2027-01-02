import { isIP } from 'node:net';
import ipaddr from 'ipaddr.js';
import { DnsResolver } from './dns-resolver.js';

const blockedHosts = [
    'app',
    'postgres',
    'oxidized',
    'wud',
    'sandbox',
    'recovery',
    'init',
    'worker',
    'scheduler',
    'localhost',
    'metadata.google.internal',
];
const blockedIPv4 = [
    '0.0.0.0/8',
    '127.0.0.0/8',
    '169.254.0.0/16',
    '224.0.0.0/4',
    '240.0.0.0/4',
    '100.100.100.200/32',
].map((range) => ipaddr.IPv4.parseCIDR(range));
const blockedIPv6 = [
    '::/128',
    '::1/128',
    'fe80::/10',
    'ff00::/8',
    '::ffff:0:0/96',
].map((range) => ipaddr.IPv6.parseCIDR(range));

export class NetworkTargetError extends Error {
    constructor(readonly code: 'target_blocked' | 'target_resolution_changed') {
        super(code);
    }
}

export class NetworkTargetGuard {
    constructor(
        private readonly resolver: Pick<
            DnsResolver,
            'resolve'
        > = new DnsResolver(),
    ) {}

    async resolve(target: string): Promise<string[]> {
        const normalized = target.trim().toLowerCase().replace(/\.+$/u, '');

        if (
            !normalized ||
            blockedHosts.includes(normalized) ||
            normalized.endsWith('.localhost')
        ) {
            throw new NetworkTargetError('target_blocked');
        }

        try {
            let addresses: string[];

            if (isIP(normalized)) {
                addresses = [normalized];
            } else {
                if (!this.validHostname(normalized)) {
                    throw new NetworkTargetError('target_blocked');
                }

                addresses = await this.resolver.resolve(normalized);
            }

            if (!addresses.length) {
                throw new NetworkTargetError('target_blocked');
            }

            const canonical = [
                ...new Set(
                    addresses.map((address) => this.allowedAddress(address)),
                ),
            ];
            const internal = await this.internalAddresses();

            if (canonical.some((address) => internal.has(address))) {
                throw new NetworkTargetError('target_blocked');
            }

            return canonical;
        } catch {
            throw new NetworkTargetError('target_blocked');
        }
    }

    async assertAllowedAddress(address: string): Promise<void> {
        try {
            const canonical = this.allowedAddress(address);

            if ((await this.internalAddresses()).has(canonical)) {
                throw new NetworkTargetError('target_blocked');
            }
        } catch {
            throw new NetworkTargetError('target_blocked');
        }
    }

    async assertApprovedResolution(
        target: string,
        approved: string[],
    ): Promise<string[]> {
        const current = await this.resolve(target);
        let expected: string[];

        try {
            expected = [
                ...new Set(approved.map((address) => this.canonical(address))),
            ].sort();
        } catch {
            throw new NetworkTargetError('target_resolution_changed');
        }

        if (
            !expected.length ||
            JSON.stringify(expected) !== JSON.stringify([...current].sort())
        ) {
            throw new NetworkTargetError('target_resolution_changed');
        }

        return current;
    }

    private validHostname(host: string): boolean {
        return (
            host.length <= 253 &&
            host
                .split('.')
                .every(
                    (label) =>
                        label.length > 0 &&
                        label.length <= 63 &&
                        /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/u.test(label),
                )
        );
    }

    private canonical(address: string): string {
        if (!isIP(address) || address.includes('%')) {
            throw new NetworkTargetError('target_blocked');
        }

        return ipaddr.parse(address).toNormalizedString();
    }

    private allowedAddress(address: string): string {
        const canonical = this.canonical(address);
        const parsed = ipaddr.parse(canonical);
        const blocked =
            parsed instanceof ipaddr.IPv4
                ? blockedIPv4.some((range) => parsed.match(range))
                : blockedIPv6.some((range) => parsed.match(range));

        if (blocked) {
            throw new NetworkTargetError('target_blocked');
        }

        return canonical;
    }

    private async internalAddresses(): Promise<Set<string>> {
        const addresses = await Promise.all(
            blockedHosts.map((host) => this.resolver.resolve(host)),
        );

        return new Set(
            addresses.flat().map((address) => this.canonical(address)),
        );
    }
}
