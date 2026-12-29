<?php

namespace App\Actions\Admin;

use App\Models\NotificationChannel;
use App\Services\AuditLogger;
use App\Support\RecentPassword;
use Illuminate\Http\Request;
use Illuminate\Validation\Rule;

class UpdateChannel
{
    public function __construct(private readonly AuditLogger $audit) {}

    public function handle(Request $request, NotificationChannel $channel): bool
    {
        $field = match ($channel->type) {
            'webhook' => 'secret',
            'telegram' => 'bot_token',
            'smtp' => 'password',
            'resend', 'sendgrid', 'mandrill' => 'api_key',
            default => abort(422),
        };
        $secretRules = match ($field) {
            'bot_token' => ['regex:/^[0-9]{5,20}:[A-Za-z0-9_-]{20,}$/'],
            'api_key' => ['not_regex:/\s/', 'max:4096'],
            default => [],
        };
        $data = $request->validate([
            'enabled' => ['required_without_all:events,replacement', 'boolean'],
            'events' => ['sometimes', 'array', 'list', 'min:1'],
            'events.*' => ['string', 'distinct', Rule::in(CreateChannel::EVENTS)],
            'replacement' => ['nullable', 'string', 'max:10000', ...$secretRules],
        ]);
        $rotated = filled($data['replacement'] ?? null);
        if ($rotated) {
            abort_unless($request->hasSession(), 423, __('auth.password'));
            RecentPassword::require($request, route('notifications.index'));
            $channel->config = array_replace($channel->config, [$field => $data['replacement']]);
            $channel->forceFill(['last_tested_at' => null, 'last_error' => null]);
        }
        unset($data['replacement']);
        $channel->fill($data)->save();
        if ($rotated || isset($data['events'])) {
            $this->audit->record('notification.channel_updated', $channel, [
                'events' => $channel->events, 'active' => $channel->enabled, 'credential_rotated' => $rotated,
            ]);

            return true;
        }
        $this->audit->record('notification.channel_status_updated', $channel, ['active' => $channel->enabled]);

        return false;
    }
}
