import type { AuthUser } from '../models/users.model.js';

declare module 'express-serve-static-core' {
    interface Request {
        authUser?: AuthUser | null;
        organizationLocale?: string;
        canonicalAuthentication?: boolean;
        canonicalOrigin?: string;
        unsafeHttpIpLogin?: boolean;
    }
}

declare module 'express-session' {
    interface SessionData {
        passwordResetStatus?: string;
        passwordResetLinkStatus?: string;
        authenticationVersion?: string;
        pendingAuthenticationVersion?: string;
    }
}

export type WebConfiguration = {
    oxidizedInternalToken?: string;
    installationClaimPath?: string;
    appKey: string;
    passkeyUserHandleSecret?: string;
    previousAppKeys?: string[];
    sessionLifetime: number;
    secureCookies: boolean | 'auto';
    trustedProxies: string[];
};
