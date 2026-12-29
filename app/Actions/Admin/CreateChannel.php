<?php

namespace App\Actions\Admin;

use App\Models\NotificationChannel;
use App\Services\AuditLogger;
use App\Services\NetworkTargetGuard;
use App\Services\OutboundUrlGuard;
use App\Services\ProviderMail;
use App\Support\RecentPassword;
use Illuminate\Http\Request;
use Illuminate\Validation\Rule;

class CreateChannel
{
    public const EVENTS = ['change', 'failure', 'recovery', 'overdue', 'change_outside_window', 'ssh_host_key_changed', 'backup', 'update'];

    public function __construct(private readonly AuditLogger $audit, private readonly OutboundUrlGuard $urls, private readonly NetworkTargetGuard $targets) {}

    public function handle(Request $request): NotificationChannel
    {
        $data = $request->validate([
            'type' => ['required', Rule::in(['smtp', 'webhook', 'telegram', ...array_keys(ProviderMail::ENDPOINTS)])],
            'name' => ['required', 'string', 'max:120'],
            'enabled' => ['boolean'],
            'events' => ['required', 'array', 'min:1'],
            'events.*' => ['string', 'distinct', Rule::in(self::EVENTS)],
            'config' => ['required', 'array'],
            'config.api_key' => ['required_if:type,resend,sendgrid,mandrill', 'nullable', 'string', 'max:4096', 'not_regex:/\s/'],
            'config.url' => ['required_if:type,webhook', 'nullable', 'url:http,https', 'max:1000'],
            'config.secret' => ['nullable', 'string', 'max:10000'],
            'config.bot_token' => ['required_if:type,telegram', 'nullable', 'regex:/^[0-9]{5,20}:[A-Za-z0-9_-]{20,}$/'],
            'config.chat_id' => ['required_if:type,telegram', 'nullable', 'string', 'max:100'],
            'config.host' => ['required_if:type,smtp', 'nullable', 'string', 'max:255'],
            'config.port' => ['required_if:type,smtp', 'nullable', 'integer', 'between:1,65535'],
            'config.encryption' => ['nullable', Rule::in(['', 'tls', 'ssl'])],
            'config.username' => ['nullable', 'string', 'max:255'],
            'config.password' => ['nullable', 'string', 'max:10000'],
            'config.from' => ['required_if:type,smtp,resend,sendgrid,mandrill', 'nullable', 'email', 'max:255'],
            'config.to' => ['required_if:type,smtp,resend,sendgrid,mandrill', 'nullable', 'email', 'max:255'],
            'config.port_confirmation' => ['nullable', 'string', 'max:80'],
        ]);
        if ($data['type'] === 'webhook') {
            $this->urls->assertAllowed((string) $data['config']['url']);
        }
        if ($data['type'] === 'smtp') {
            $this->targets->resolve((string) $data['config']['host']);
            $port = (int) $data['config']['port'];
            if (! in_array($port, [25, 465, 587], true)) {
                abort_unless($request->user()->role->canManageOwnership(), 403);
                abort_unless($request->hasSession(), 423, __('auth.password'));
                RecentPassword::require($request);
                abort_unless(
                    hash_equals("I ACCEPT SMTP PORT {$port}", (string) ($data['config']['port_confirmation'] ?? '')),
                    422,
                    __('netkeep.notifications.smtp_port_confirmation_invalid'),
                );
            }
        }
        $allowedConfigKeys = match ($data['type']) {
            'resend', 'sendgrid', 'mandrill' => ['api_key', 'from', 'to'],
            'webhook' => ['url', 'secret'],
            'telegram' => ['bot_token', 'chat_id'],
            'smtp' => ['host', 'port', 'encryption', 'username', 'password', 'from', 'to'],
            default => throw new \LogicException('Unsupported notification channel type.'),
        };
        $data['config'] = array_intersect_key($data['config'], array_flip($allowedConfigKeys));
        $channel = NotificationChannel::query()->create($data);
        $this->audit->record('notification.channel_created', $channel, ['type' => $channel->type, 'events' => $channel->events]);

        return $channel;
    }
}
