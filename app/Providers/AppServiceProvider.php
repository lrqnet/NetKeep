<?php

namespace App\Providers;

use App\Http\Middleware\ThrottleRequestsPerRoute;
use App\Models\ApiToken;
use App\Models\OAuthClient;
use App\Models\User;
use App\Services\AccountMailTransport;
use App\Services\AuditLogger;
use App\Services\CanonicalUrlService;
use App\Services\ProviderMail;
use App\Support\OAuth\OAuthScopes;
use Carbon\CarbonImmutable;
use Carbon\CarbonInterval;
use Illuminate\Auth\Events\Failed;
use Illuminate\Auth\Events\Login;
use Illuminate\Auth\Events\Logout;
use Illuminate\Auth\Events\PasswordReset;
use Illuminate\Auth\Events\Registered;
use Illuminate\Cache\RateLimiting\Limit;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Http\Request;
use Illuminate\Queue\Worker;
use Illuminate\Routing\Middleware\ThrottleRequests;
use Illuminate\Support\Facades\Date;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Event;
use Illuminate\Support\Facades\Mail;
use Illuminate\Support\Facades\RateLimiter;
use Illuminate\Support\Facades\Vite;
use Illuminate\Support\ServiceProvider;
use Illuminate\Validation\Rules\Password;
use Inertia\Inertia;
use Laravel\Mcp\Server\Middleware\AddWwwAuthenticateHeader;
use Laravel\Passport\Passport;
use Laravel\Passport\Scope;
use Laravel\Sanctum\Sanctum;
use Symfony\Component\HttpFoundation\Response as SymfonyResponse;

class AppServiceProvider extends ServiceProvider
{
    /**
     * Register any application services.
     */
    public function register(): void
    {
        $this->app->scoped(CanonicalUrlService::class);
        $this->app->bind(ThrottleRequests::class, ThrottleRequestsPerRoute::class);
        Passport::ignoreRoutes();
    }

    /**
     * Bootstrap any application services.
     */
    public function boot(): void
    {
        // Workers restart through their supervisor loop and container restarts, never queue:restart or queue:pause.
        // Disabling both signals avoids two cache reads per idle polling cycle in each worker.
        Worker::$restartable = false;
        Worker::$pausable = false;

        foreach (array_keys(ProviderMail::ENDPOINTS) as $provider) {
            Mail::extend($provider, static fn () => new AccountMailTransport(
                app(ProviderMail::class), $provider, (string) config("services.{$provider}.key")
            ));
        }
        $this->configureDefaults();
        $this->configureApiTokens();
        $this->configureOAuth();
        $this->configureRateLimiting();
    }

    /**
     * Configure default behaviors for production-ready applications.
     */
    protected function configureDefaults(): void
    {
        Date::use(CarbonImmutable::class);

        // Root-relative asset paths keep recovery pages opened by IP on the same origin as their styles and scripts.
        Vite::createAssetPathsUsing(static fn (string $path): string => '/'.ltrim($path, '/'));

        DB::prohibitDestructiveCommands(
            app()->isProduction(),
        );

        Password::defaults(fn (): ?Password => app()->isProduction()
            ? Password::min(12)
                ->mixedCase()
                ->letters()
                ->numbers()
                ->symbols()
                ->uncompromised()
            : null,
        );

        Event::listen(Login::class, function (Login $event): void {
            $event->user->forceFill(['last_login_at' => now()])->saveQuietly();
            app(AuditLogger::class)->record(
                'auth.login',
                $event->user instanceof Model ? $event->user : null,
            );
        });
        Event::listen(Logout::class, function (Logout $event): void {
            app(AuditLogger::class)->record(
                'auth.logout',
                $event->user instanceof Model ? $event->user : null,
            );
        });
        Event::listen(Failed::class, function (Failed $event): void {
            app(AuditLogger::class)->record(
                'auth.failed',
                $event->user instanceof Model ? $event->user : null,
                ['identity_hash' => hash('sha256', strtolower((string) ($event->credentials['email'] ?? '')))],
            );
        });
        Event::listen(PasswordReset::class, function (PasswordReset $event): void {
            app(AuditLogger::class)->record(
                'auth.password_reset',
                $event->user instanceof Model ? $event->user : null,
            );
        });
        Event::listen(Registered::class, function (Registered $event): void {
            app(AuditLogger::class)->record(
                'auth.owner_registered',
                $event->user instanceof Model ? $event->user : null,
            );
        });
    }

    private function configureApiTokens(): void
    {
        Sanctum::usePersonalAccessTokenModel(ApiToken::class);
        Sanctum::authenticateAccessTokensUsing(static function (ApiToken $token, bool $isValid): bool {
            $user = $token->tokenable;
            $ip = request()->ip();
            if (! $isValid || ! $user instanceof User || ! $user->is_active || ! $token->allowsIp($ip)) {
                return false;
            }
            if ($token->last_used_ip !== $ip) {
                $token->forceFill(['last_used_ip' => $ip])->save();
            }

            return true;
        });
    }

    private function configureOAuth(): void
    {
        Passport::useClientModel(OAuthClient::class);
        Passport::tokensCan(OAuthScopes::definitions());
        Passport::setDefaultScope([OAuthScopes::MCP]);
        Passport::tokensExpireIn(CarbonInterval::hour());
        Passport::refreshTokensExpireIn(CarbonInterval::days(30));
        Passport::authorizationView(static function (array $parameters): SymfonyResponse {
            /** @var OAuthClient $client */
            $client = $parameters['client'];
            /** @var list<Scope> $scopes */
            $scopes = $parameters['scopes'];
            /** @var Request $request */
            $request = $parameters['request'];

            return Inertia::render('oauth/authorize', [
                'client' => [
                    'id' => $client->id,
                    'name' => $client->name,
                    'redirectUri' => $request->query('redirect_uri') ?? ($client->redirect_uris[0] ?? null),
                ],
                'scopes' => array_map(static fn (Scope $scope): string => $scope->id, $scopes),
                'csrfToken' => csrf_token(),
                'authToken' => $parameters['authToken'],
                'state' => $request->query('state'),
            ])->toResponse($request);
        });
        AddWwwAuthenticateHeader::resolveResourceMetadataUrlUsing(
            static fn (Request $request): string => $request->getSchemeAndHttpHost().'/.well-known/oauth-protected-resource/mcp',
        );
    }

    private function configureRateLimiting(): void
    {
        RateLimiter::for('api', function (Request $request): Limit {
            return Limit::perMinute(120)->by('api|'.$this->apiRateKey($request));
        });
        RateLimiter::for('oauth-token', static fn (Request $request): Limit => Limit::perMinute(30)->by('oauth-token|'.$request->ip()));
        RateLimiter::for('oauth-register', static fn (Request $request): Limit => Limit::perHour(10)->by('oauth-register|'.$request->ip()));
        RateLimiter::for('api-write', function (Request $request): Limit {
            return Limit::perMinute(30)->by('api-write|'.$this->apiRateKey($request));
        });
        RateLimiter::for('device-diagnostics', function (Request $request): Limit {
            $identifier = (string) $request->user()?->getAuthIdentifier();

            return Limit::perMinutes(10, 3)->by(hash('sha256', 'device-diagnostics|'.$identifier));
        });
        RateLimiter::for('update-reauthentication', function (Request $request): Limit {
            $identifier = (string) $request->user()?->getAuthIdentifier();

            return Limit::perMinutes(10, 6)->by(hash('sha256', 'update-reauthentication|'.$identifier));
        });
        RateLimiter::for('update-run', function (Request $request): Limit {
            $identifier = (string) $request->user()?->getAuthIdentifier();

            return Limit::perMinutes(10, 3)->by(hash('sha256', 'update-run|'.$identifier));
        });
        RateLimiter::for('update-operation-status', function (Request $request): Limit {
            $identifier = (string) $request->user()?->getAuthIdentifier();

            return Limit::perMinute(120)->by(hash('sha256', 'update-operation-status|'.$identifier));
        });
    }

    private function apiRateKey(Request $request): string
    {
        $token = $request->user()?->currentAccessToken();
        $client = $request->attributes->get('netkeep.oauth_client_id');
        $key = match (true) {
            $token instanceof ApiToken => 'token|'.$token->getKey(),
            is_string($client) => 'oauth|'.$client.'|'.$request->user()?->getAuthIdentifier(),
            default => 'ip|'.$request->ip(),
        };

        return hash('sha256', $key);
    }
}
