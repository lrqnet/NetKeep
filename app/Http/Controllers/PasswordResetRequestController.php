<?php

namespace App\Http\Controllers;

use App\Services\MailDelivery;
use Illuminate\Contracts\Support\Responsable;
use Illuminate\Support\Facades\RateLimiter;
use Illuminate\Support\Str;
use Laravel\Fortify\Contracts\SuccessfulPasswordResetLinkRequestResponse;
use Laravel\Fortify\Fortify;
use Laravel\Fortify\Http\Controllers\PasswordResetLinkController;
use Laravel\Fortify\Http\Requests\SendPasswordResetLinkRequest;

class PasswordResetRequestController extends PasswordResetLinkController
{
    public function store(SendPasswordResetLinkRequest $request): Responsable
    {
        $address = Str::lower(trim((string) $request->input(Fortify::email())));
        $limit = 'reset-request:'.hash('sha256', (string) $request->ip());
        if (app(MailDelivery::class)->available() && ! RateLimiter::tooManyAttempts($limit, 10)) {
            RateLimiter::hit($limit, 60);
            try {
                $this->broker()->sendResetLink([Fortify::email() => $address, 'is_active' => true]);
            } catch (\Throwable) {
                logger()->warning('account_reset_transport_failed');
            }
        }

        return app(SuccessfulPasswordResetLinkRequestResponse::class, ['status' => 'netkeep.users.reset_requested']);
    }
}
