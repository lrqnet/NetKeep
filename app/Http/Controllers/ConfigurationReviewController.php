<?php

namespace App\Http\Controllers;

use App\Actions\Configurations\ConfigurationReviews;
use App\Models\Device;
use App\Models\User;
use Illuminate\Http\RedirectResponse;
use Illuminate\Http\Request;

class ConfigurationReviewController extends Controller
{
    public function schedule(Request $request, Device $device, ConfigurationReviews $reviews): RedirectResponse
    {
        /** @var array{ticket: string, starts_at: string, ends_at: string} $data */
        $data = $request->validate(ConfigurationReviews::windowRules());
        $reviews->schedule($device, $this->actor($request), $data);

        return back();
    }

    public function cancel(Device $device, int $window, ConfigurationReviews $reviews): RedirectResponse
    {
        $reviews->cancel($device, $window);

        return back();
    }

    public function acknowledge(Request $request, Device $device, ConfigurationReviews $reviews): RedirectResponse
    {
        /** @var array{from: string, to: string, ticket?: string|null} $data */
        $data = $request->validate(ConfigurationReviews::acknowledgeRules());
        $reviews->acknowledge($device, $this->actor($request), $data);

        return back();
    }

    private function actor(Request $request): ?User
    {
        $user = $request->user();

        return $user instanceof User ? $user : null;
    }
}
