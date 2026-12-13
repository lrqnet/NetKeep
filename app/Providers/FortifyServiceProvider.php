<?php

namespace App\Providers;

/* @chisel-registration */

use App\Actions\Fortify\CreateNewUser;
/* @end-chisel-registration */
use App\Actions\Fortify\ResetUserPassword;
use App\Http\Controllers\PasswordResetRequestController;
use App\Models\User;
use App\Services\MailDelivery;
use App\Support\UserInputLimits;
use Illuminate\Cache\RateLimiting\Limit;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\RateLimiter;
use Illuminate\Support\ServiceProvider;
use Illuminate\Support\Str;
use Illuminate\Support\Timebox;
use Illuminate\Validation\Rules\Password;
use Inertia\Inertia;
use Laravel\Fortify\Features;
use Laravel\Fortify\Fortify;
use Laravel\Fortify\Http\Controllers\PasswordResetLinkController;
use Laravel\Passkeys\Passkeys;

class FortifyServiceProvider extends ServiceProvider
{
    /**
     * Register any application services.
     */
    public function register(): void
    {
        $this->app->bind(
            PasswordResetLinkController::class,
            PasswordResetRequestController::class,
        );
    }

    /**
     * Bootstrap any application services.
     */
    public function boot(): void
    {
        $this->configureActions();
        $this->configureViews();
        $this->configureRateLimiting();
        Passkeys::authorizeLoginUsing(
            fn (Request $request, $user): bool => $user instanceof User && $user->is_active,
        );
    }

    /**
     * Configure Fortify actions.
     */
    private function configureActions(): void
    {
        Fortify::resetUserPasswordsUsing(ResetUserPassword::class);
        /* @chisel-registration */
        Fortify::createUsersUsing(CreateNewUser::class);
        /* @end-chisel-registration */

        Fortify::authenticateUsing(function (Request $request): ?User {
            $credentials = $request->validate([
                'email' => ['required', 'string', 'email', 'not_regex:/\s/u', 'max:'.UserInputLimits::EMAIL],
                'password' => ['required', 'string', 'max:'.UserInputLimits::PASSWORD],
            ]);

            return app(Timebox::class)->call(function () use ($credentials): ?User {
                $user = User::query()->where('email', Str::lower($credentials['email']))->first();

                return $user && $user->is_active && password_verify($credentials['password'], $user->password)
                    ? $user
                    : null;
            }, 200_000);
        });
    }

    /**
     * Configure Fortify views.
     */
    private function configureViews(): void
    {
        Fortify::loginView(fn (Request $request) => Inertia::render('auth/login', [
            'canRegister' => Features::enabled(Features::registration()) && ! User::query()->exists(),
            'canResetPassword' => Features::enabled(Features::resetPasswords()),
            'inputLimits' => UserInputLimits::authentication(),
            'status' => $request->session()->get('status'),
        ]));

        Fortify::resetPasswordView(fn (Request $request) => Inertia::render('auth/reset-password', [
            'email' => $request->email,
            'token' => $request->route('token'),
            'passwordRules' => Password::defaults()->toPasswordRulesString(),
        ]));

        Fortify::requestPasswordResetLinkView(fn (Request $request) => Inertia::render('auth/forgot-password', [
            'status' => $request->session()->get('status'),
            'mailAvailable' => app(MailDelivery::class)->available(),
        ]));

        /* @chisel-email-verification */
        Fortify::verifyEmailView(fn (Request $request) => Inertia::render('auth/verify-email', [
            'status' => $request->session()->get('status'),
        ]));
        /* @end-chisel-email-verification */

        /* @chisel-registration */
        Fortify::registerView(function () {
            abort_if(User::query()->exists(), 404);

            return Inertia::render('auth/register', [
                'inputLimits' => UserInputLimits::registration(),
                'passwordRules' => Password::defaults()->toPasswordRulesString(),
                'installationTokenRequired' => true,
            ]);
        });
        /* @end-chisel-registration */

        /* @chisel-2fa */
        Fortify::twoFactorChallengeView(fn () => Inertia::render('auth/two-factor-challenge'));
        /* @end-chisel-2fa */

        /* @chisel-password-confirmation */
        Fortify::confirmPasswordView(fn () => Inertia::render('auth/confirm-password'));
        /* @end-chisel-password-confirmation */
    }

    /**
     * Configure rate limiting.
     */
    private function configureRateLimiting(): void
    {
        /* @chisel-2fa */
        RateLimiter::for('two-factor', function (Request $request) {
            return Limit::perMinute(5)->by($request->session()->get('login.id'));
        });
        /* @end-chisel-2fa */

        RateLimiter::for('login', function (Request $request) {
            $throttleKey = Str::transliterate(Str::lower($request->input(Fortify::username())).'|'.$request->ip());

            return Limit::perMinute(5)->by($throttleKey);
        });

        /* @chisel-passkeys */
        RateLimiter::for('passkeys', function (Request $request) {
            return Limit::perMinute(10)->by(
                hash('sha256', $request->session()->getId().'|'.$request->ip()),
            );
        });
        /* @end-chisel-passkeys */
    }
}
