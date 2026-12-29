<?php

namespace App\Actions\Admin;

use App\Exceptions\ActionFailed;
use App\Models\NotificationChannel;
use App\Models\Organization;
use App\Services\AuditLogger;
use App\Services\NotificationSender;
use Illuminate\Support\Facades\Lang;

class TestChannel
{
    public function __construct(private readonly AuditLogger $audit, private readonly NotificationSender $sender) {}

    public function handle(NotificationChannel $channel): void
    {
        try {
            $locale = Organization::query()->value('locale') ?? 'en';
            $this->sender->send(
                $channel,
                'netkeep.test',
                (string) Lang::get('netkeep.notifications.test_message', [], $locale),
                ['test' => true],
            );
            $channel->update(['last_tested_at' => now(), 'last_error' => null]);
            $this->audit->record('notification.channel_tested', $channel, ['ok' => true]);
        } catch (\Throwable) {
            $channel->update(['last_tested_at' => now(), 'last_error' => 'delivery_failed']);
            $this->audit->record('notification.channel_tested', $channel, ['ok' => false]);

            throw new ActionFailed(__('netkeep.notifications.test_failed'), 422, 'action_failed', true);
        }
    }
}
