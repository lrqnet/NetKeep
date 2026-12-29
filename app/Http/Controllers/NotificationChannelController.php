<?php

namespace App\Http\Controllers;

use App\Actions\Admin\CreateChannel;
use App\Actions\Admin\TestChannel;
use App\Actions\Admin\UpdateChannel;
use App\Exceptions\ActionFailed;
use App\Models\NotificationChannel;
use Illuminate\Http\RedirectResponse;
use Illuminate\Http\Request;
use Inertia\Inertia;
use Inertia\Response;

class NotificationChannelController extends Controller
{
    public function index(): Response
    {
        $channels = NotificationChannel::query()->with('latestDelivery')->orderBy('name')->get()->map(fn (NotificationChannel $channel): array => [
            'id' => $channel->id,
            'type' => $channel->type,
            'name' => $channel->name,
            'enabled' => $channel->enabled,
            'events' => $channel->events,
            'delivery' => $channel->latestDelivery ? [
                'event' => $channel->latestDelivery->event,
                'status' => $channel->latestDelivery->status,
                'attempts' => $channel->latestDelivery->attempts,
                'reason' => $channel->latestDelivery->reason,
                'updated_at' => $channel->latestDelivery->updated_at,
            ] : null,
            'last_tested_at' => $channel->last_tested_at,
            'last_test_succeeded' => $channel->last_tested_at === null
                ? null
                : blank($channel->last_error),
        ]);

        return Inertia::render('notifications/index', [
            'channels' => $channels,
            'summary' => [
                'active' => $channels->filter(fn (array $channel): bool => $channel['enabled'] === true)->count(),
                'paused' => $channels->filter(fn (array $channel): bool => $channel['enabled'] === false)->count(),
                'failed' => $channels->filter(fn (array $channel): bool => $channel['last_test_succeeded'] === false)->count(),
            ],
        ]);
    }

    public function store(Request $request, CreateChannel $action): RedirectResponse
    {
        $action->handle($request);

        return back()->with('success', __('netkeep.notifications.channel_created'));
    }

    public function update(Request $request, NotificationChannel $channel, UpdateChannel $action): RedirectResponse
    {
        $updated = $action->handle($request, $channel);
        if ($updated) {
            return back()->with('success', __('netkeep.notifications.channel_updated'));
        }

        return back()->with(
            'success',
            __($channel->enabled
                ? 'netkeep.notifications.channel_enabled'
                : 'netkeep.notifications.channel_paused'),
        );
    }

    public function test(NotificationChannel $channel, TestChannel $action): RedirectResponse
    {
        try {
            $action->handle($channel);
        } catch (ActionFailed $failure) {
            return $this->refuse($failure);
        }

        return back()->with('success', __('netkeep.notifications.test_sent'));
    }
}
