<?php

namespace App\Jobs;

use App\Models\NotificationChannel;
use App\Models\NotificationDelivery;
use App\Models\Organization;
use App\Services\NotificationSender;
use Illuminate\Contracts\Queue\ShouldQueue;
use Illuminate\Foundation\Queue\Queueable;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\Lang;
use Illuminate\Support\Str;

class SendChannelAlert implements ShouldQueue
{
    use Queueable;

    public ?string $alertId = null;

    public int $tries = 5;

    /** @param array<string, mixed> $context */
    public function __construct(
        public int $channelId,
        public string $event,
        public string $messageKey,
        public array $context = [],
        ?string $alertId = null,
    ) {
        $this->alertId = $alertId;
        $this->onQueue('notifications');
    }

    /** @return array<int, int> */
    public function backoff(): array
    {
        return [10, 30, 120, 600];
    }

    public function handle(NotificationSender $sender): void
    {
        $this->alertId ??= $this->job?->uuid() ?? (string) Str::uuid();
        $lock = Cache::lock("notification:{$this->channelId}:{$this->alertId}", 180);
        if (! $lock->get()) {
            $this->release(30);

            return;
        }
        try {
            $channel = NotificationChannel::query()->find($this->channelId);
            if (! $channel) {
                return;
            }
            $delivery = NotificationDelivery::query()->firstOrCreate(
                ['notification_channel_id' => $channel->id, 'alert_id' => $this->alertId],
                ['event' => $this->event, 'status' => 'queued', 'attempts' => 0],
            );
            if (in_array($delivery->status, ['accepted', 'cancelled'], true)) {
                return;
            }
            if (! $channel->enabled || ! in_array($this->event, $channel->events ?? [], true)) {
                $delivery->update(['status' => 'cancelled']);

                return;
            }

            $delivery->update(['status' => 'sending', 'attempts' => $delivery->attempts + 1, 'reason' => null]);
            $locale = Organization::query()->value('locale') ?? 'en';
            $message = (string) Lang::get($this->messageKey, $this->context, $locale);
            try {
                $sender->send($channel, $this->event, $message, $this->context, $this->alertId.'-'.$channel->id);
            } catch (\Throwable $error) {
                $reason = in_array($error->getMessage(), [
                    'mail_authentication', 'mail_rate_limited', 'mail_unavailable', 'mail_rejected',
                ], true) ? $error->getMessage() : 'delivery_failed';
                $delivery->update(['status' => 'retrying', 'reason' => $reason]);

                throw new \RuntimeException($reason);
            }
            $delivery->update(['status' => 'accepted']);
        } finally {
            $lock->release();
        }
    }

    public function failed(?\Throwable $error): void
    {
        NotificationDelivery::query()->where('notification_channel_id', $this->channelId)
            ->where('alert_id', $this->alertId)
            ->whereNotIn('status', ['accepted', 'cancelled'])
            ->update(['status' => 'failed']);
    }
}
