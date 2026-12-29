<?php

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
use App\Support\RuntimeEnvironment;
use Illuminate\Foundation\Application;
use Illuminate\Foundation\Configuration\Exceptions;
use Illuminate\Foundation\Configuration\Middleware;
use Illuminate\Http\Middleware\AddLinkHeadersForPreloadedAssets;
use Illuminate\Http\Request;

RuntimeEnvironment::load('/run/netkeep-secrets/app.env');

return Application::configure(basePath: dirname(__DIR__))
    ->withRouting(
        web: __DIR__.'/../routes/web.php',
        commands: __DIR__.'/../routes/console.php',
        health: '/up',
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
            'internal.token' => EnsureInternalToken::class,
            'internal.oxidized.reporter' => EnsureOxidizedReporter::class,
            'password.recent' => EnsureRecentPassword::class,
            'role' => EnsureRole::class,
            'setup.complete' => EnsureSetupComplete::class,
        ]);
    })
    ->withExceptions(function (Exceptions $exceptions): void {
        $exceptions->dontFlash(['config', 'replacement', 'api_key', 'bot_token', 'private_key', 'passphrase', 'secret']);
        $exceptions->shouldRenderJsonWhen(
            fn (Request $request) => $request->is('api/*') || $request->expectsJson(),
        );
    })->create();
