<?php

use App\Http\Middleware\Api\AuthenticateApi;
use App\Http\Middleware\Api\EnsureApiScope;
use App\Http\Middleware\Api\IdempotentRequest;
use App\Http\Middleware\Api\PrepareApiRequest;
use App\Http\Middleware\ConfigureRequestSecurity;
use App\Http\Middleware\ConfigureSessionSecurity;
use App\Http\Middleware\EnsureActiveUser;
use App\Http\Middleware\EnsureCanonicalPasskeys;
use App\Http\Middleware\EnsureInternalToken;
use App\Http\Middleware\EnsureOxidizedReporter;
use App\Http\Middleware\EnsureRecentPassword;
use App\Http\Middleware\EnsureRole;
use App\Http\Middleware\EnsureSetupComplete;
use App\Http\Middleware\EnsureTrustedHost;
use App\Http\Middleware\GuardApiAccess;
use App\Http\Middleware\HandleAppearance;
use App\Http\Middleware\HandleInertiaRequests;
use App\Http\Middleware\SecurityHeaders;
use App\Http\Middleware\SetLocale;
use App\Support\Api\ProblemRenderer;
use App\Support\RuntimeEnvironment;
use Illuminate\Foundation\Application;
use Illuminate\Foundation\Configuration\Exceptions;
use Illuminate\Foundation\Configuration\Middleware;
use Illuminate\Http\Exceptions\ThrottleRequestsException;
use Illuminate\Http\Middleware\AddLinkHeadersForPreloadedAssets;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Route;

RuntimeEnvironment::load('/run/netkeep-secrets/app.env');

return Application::configure(basePath: dirname(__DIR__))
    ->withRouting(
        web: __DIR__.'/../routes/web.php',
        api: __DIR__.'/../routes/api.php',
        apiPrefix: 'api/v1',
        commands: __DIR__.'/../routes/console.php',
        health: '/up',
        then: static function (): void {
            Route::group([], base_path('routes/oauth.php'));
        },
    )
    ->withMiddleware(function (Middleware $middleware): void {
        $middleware->prepend(ConfigureSessionSecurity::class);
        $middleware->append(GuardApiAccess::class);
        $middleware->encryptCookies(except: ['appearance', 'netkeep_locale', 'sidebar_state']);
        $middleware->validateCsrfTokens(except: [
            'internal/oxidized/events',
            'internal/oxidized/diagnostics/*/trace',
        ]);

        $middleware->web(
            prepend: [EnsureTrustedHost::class, ConfigureRequestSecurity::class, EnsureCanonicalPasskeys::class],
            append: [
                EnsureActiveUser::class,
                HandleAppearance::class,
                SetLocale::class,
                HandleInertiaRequests::class,
                AddLinkHeadersForPreloadedAssets::class,
                SecurityHeaders::class,
            ],
        );

        $middleware->alias([
            'api.authenticate' => AuthenticateApi::class,
            'api.idempotent' => IdempotentRequest::class,
            'api.prepare' => PrepareApiRequest::class,
            'api.scope' => EnsureApiScope::class,
            'internal.token' => EnsureInternalToken::class,
            'internal.oxidized.reporter' => EnsureOxidizedReporter::class,
            'password.recent' => EnsureRecentPassword::class,
            'role' => EnsureRole::class,
            'setup.complete' => EnsureSetupComplete::class,
        ]);
    })
    ->withExceptions(function (Exceptions $exceptions): void {
        $exceptions->dontFlash(['config', 'replacement', 'api_key', 'bot_token', 'private_key', 'passphrase', 'secret']);
        $exceptions->render(fn (Throwable $exception, Request $request) => ProblemRenderer::render($exception, $request));
        $exceptions->render(function (ThrottleRequestsException $exception, Request $request) {
            if (! $request->header('X-Inertia') || ! $request->user() || ! $request->hasSession()) {
                return null;
            }

            $seconds = max(1, (int) ($exception->getHeaders()['Retry-After'] ?? 60));

            return back(fallback: '/')->with('error', __('netkeep.security.rate_limited', ['seconds' => $seconds]));
        });
        $exceptions->shouldRenderJsonWhen(
            fn (Request $request) => $request->is('api/*') || $request->expectsJson(),
        );
    })->create();
