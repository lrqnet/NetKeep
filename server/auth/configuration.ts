import { readFileSync } from 'node:fs';
import type { WebConfiguration } from './authentication-context.js';

export function webConfiguration(
    environment: NodeJS.ProcessEnv = process.env,
): WebConfiguration {
    let appKey = environment.APP_KEY;

    if (!appKey) {
        try {
            appKey = readFileSync(
                environment.NETKEEP_APP_KEY_PATH ??
                    '/run/netkeep-secrets/app_key',
                'utf8',
            ).trim();
        } catch {
            throw new Error('app_key_unavailable');
        }
    }

    const lifetime = Number(environment.SESSION_LIFETIME ?? 120);

    if (!Number.isInteger(lifetime) || lifetime < 1 || lifetime > 1440) {
        throw new Error('session_lifetime_invalid');
    }

    return {
        installationClaimPath: environment.NETKEEP_INSTALLATION_CLAIM_PATH,
        appKey,
        previousAppKeys: (environment.APP_PREVIOUS_KEYS ?? '')
            .split(',')
            .map((value) => value.trim())
            .filter(Boolean),
        sessionLifetime: lifetime * 60000,
        secureCookies: 'auto',
        trustedProxies: (environment.TRUSTED_PROXIES ?? 'loopback')
            .split(',')
            .map((value) => value.trim()),
    };
}
