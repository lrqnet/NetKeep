import { Module } from '@nestjs/common';
import type { DynamicModule } from '@nestjs/common';
import { OxidizedEventsController } from './internal/oxidized-events.controller.js';
import { OxidizedEventsService } from './internal/oxidized-events.service.js';
import { CollectionRequestService } from './collections/collection-request.service.js';
import { CollectionFailureService } from './collections/collection-failure.service.js';
import { CollectionHistoryController } from './collections/collection-history.controller.js';
import { CollectionHistoryService } from './collections/collection-history.service.js';
import { CredentialSyncService } from './credentials/credential-sync.service.js';
import { DevicesController } from './devices/devices.controller.js';
import { DeviceApprovalService } from './devices/device-approval.service.js';
import { DevicesService } from './devices/devices.service.js';
import { CredentialsController } from './credentials/credentials.controller.js';
import { CredentialsService } from './credentials/credentials.service.js';
import { UsersController } from './users/users.controller.js';
import { UsersService } from './users/users.service.js';
import { AuditController } from './audit/audit.controller.js';
import { AuditService } from './audit/audit.service.js';
import { CatalogController } from './catalog/catalog.controller.js';
import { CatalogService } from './catalog/catalog.service.js';
import { DashboardController } from './dashboard/dashboard.controller.js';
import { DashboardService } from './dashboard/dashboard.service.js';
import { OxidizedClient } from './integrations/oxidized-client.js';
import { PasswordResetMailer } from './mail/password-reset-mailer.js';
import { PasswordResetController } from './auth/password-reset.controller.js';
import { Database } from './database/database.js';
import { CredentialCipher } from './security/credential-cipher.js';
import { PasswordConfirmationController } from './auth/password-confirmation.controller.js';
import { PublicPagesController } from './http/public-pages.controller.js';
import { AuthenticationController } from './auth/authentication.controller.js';
import { AuthenticationService } from './auth/authentication.service.js';
import type { WebConfiguration } from './auth/authentication-context.js';
import { HealthController } from './http/health.controller.js';
import { RegistrationController } from './auth/registration.controller.js';
import { RegistrationService } from './auth/registration.service.js';
import { PasswordPolicy } from './auth/password-policy.js';
import { AccountController } from './auth/account.controller.js';
import { AccountService } from './auth/account.service.js';
import { TwoFactorController } from './auth/two-factor.controller.js';
import { TwoFactorService } from './auth/two-factor.service.js';
import { SecurityPageService } from './auth/security-page.service.js';
import { PasskeysController } from './auth/passkeys.controller.js';
import { PasskeyRegistrationService } from './auth/passkey-registration.service.js';
import { PasskeysService } from './auth/passkeys.service.js';
import { PasskeyVerificationController } from './auth/passkey-verification.controller.js';

@Module({ controllers: [HealthController] })
export class AppModule {
    static register(
        database: Database,
        configuration: WebConfiguration,
    ): DynamicModule {
        return {
            module: AppModule,
            controllers: [
                OxidizedEventsController,
                CollectionHistoryController,
                DevicesController,
                CredentialsController,
                UsersController,
                AuditController,
                CatalogController,
                DashboardController,
                AuthenticationController,
                PasswordResetController,
                PasswordConfirmationController,
                PublicPagesController,
                RegistrationController,
                AccountController,
                PasskeysController,
                PasskeyVerificationController,
                TwoFactorController,
            ],
            providers: [
                {
                    provide: OxidizedEventsService,
                    useFactory: (synchronization: CredentialSyncService) => {
                        const cipher = new CredentialCipher(
                            configuration.appKey,
                            configuration.previousAppKeys,
                        );
                        const requests = new CollectionRequestService(
                            database,
                            cipher,
                            synchronization,
                        );

                        return new OxidizedEventsService(
                            database,
                            new CollectionFailureService(
                                database,
                                requests,
                                synchronization,
                            ),
                            synchronization,
                        );
                    },
                    inject: [CredentialSyncService],
                },
                {
                    provide: CollectionHistoryService,
                    useValue: new CollectionHistoryService(database),
                },
                {
                    provide: DeviceApprovalService,
                    useFactory: (synchronization: CredentialSyncService) =>
                        new DeviceApprovalService(
                            database,
                            new CredentialCipher(
                                configuration.appKey,
                                configuration.previousAppKeys,
                            ),
                            synchronization,
                        ),
                    inject: [CredentialSyncService],
                },
                {
                    provide: DevicesService,
                    useValue: new DevicesService(
                        database,
                        new CredentialCipher(
                            configuration.appKey,
                            configuration.previousAppKeys,
                        ),
                    ),
                },
                {
                    provide: CredentialSyncService,
                    useValue: new CredentialSyncService(
                        database,
                        new CredentialCipher(
                            configuration.appKey,
                            configuration.previousAppKeys,
                        ),
                    ),
                },
                {
                    provide: CredentialsService,
                    useValue: new CredentialsService(
                        database,
                        new CredentialCipher(
                            configuration.appKey,
                            configuration.previousAppKeys,
                        ),
                    ),
                },
                { provide: UsersService, useValue: new UsersService(database) },
                { provide: AuditService, useValue: new AuditService(database) },
                {
                    provide: CatalogService,
                    useValue: new CatalogService(database),
                },
                {
                    provide: DashboardService,
                    useValue: new DashboardService(
                        database,
                        new OxidizedClient(),
                    ),
                },
                {
                    provide: PasswordResetMailer,
                    useValue: new PasswordResetMailer(),
                },
                {
                    provide: PasskeyRegistrationService,
                    useValue: new PasskeyRegistrationService(
                        database,
                        configuration.passkeyUserHandleSecret ??
                            process.env.PASSKEYS_USER_HANDLE_SECRET ??
                            configuration.appKey,
                    ),
                },
                { provide: Database, useValue: database },
                {
                    provide: PasskeysService,
                    useValue: new PasskeysService(database),
                },
                {
                    provide: SecurityPageService,
                    useFactory: (twoFactor: TwoFactorService) =>
                        new SecurityPageService(database, twoFactor),
                    inject: [TwoFactorService],
                },
                {
                    provide: TwoFactorService,
                    useValue: new TwoFactorService(
                        database,
                        new CredentialCipher(
                            configuration.appKey,
                            configuration.previousAppKeys,
                        ),
                    ),
                },
                {
                    provide: AccountService,
                    useValue: new AccountService(database),
                },
                {
                    provide: RegistrationService,
                    useValue: new RegistrationService(
                        database,
                        configuration.installationClaimPath,
                    ),
                },
                { provide: PasswordPolicy, useValue: new PasswordPolicy() },
                {
                    provide: AuthenticationService,
                    useValue: new AuthenticationService(
                        database,
                        new CredentialCipher(
                            configuration.appKey,
                            configuration.previousAppKeys,
                        ),
                    ),
                },
            ],
        };
    }
}
