<?php

namespace App\Jobs;

use App\Models\NotificationChannel;
use App\Models\NotificationDelivery;
use Illuminate\Contracts\Queue\ShouldQueue;
use Illuminate\Foundation\Queue\Queueable;
use Illuminate\Support\Facades\Bus;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;

class SendAlert implements ShouldQueue
{
    use Queueable;

    public ?string $alertId = null;

    public int $tries = 5;

    /**
     * @param  array<string, mixed>  $context
     */
    public function __construct(
        public string $event,
        public string $messageKey,
        public array $context = [],
    ) {
        $this->alertId = (string) Str::uuid();
        $this->onQueue('notifications');
    }

    /**
     * @return array<int, int>
     */
    public function backoff(): array
    {
        return [10, 30, 120, 600];
    }

    public function handle(): void
    {
        $this->alertId ??= $this->job?->uuid() ?? (string) Str::uuid();
        $failed = false;
        NotificationChannel::query()
            ->where('enabled', true)
            ->get()
            ->filter(fn (NotificationChannel $channel): bool => in_array($this->event, $channel->events ?? [], true))
            ->each(function (NotificationChannel $channel) use (&$failed): void {
                try {
                    DB::transaction(function () use ($channel): void {
                        $delivery = NotificationDelivery::query()->firstOrCreate(
                            ['notification_channel_id' => $channel->id, 'alert_id' => $this->alertId],
                            ['event' => $this->event],
                        );
                        if ($delivery->wasRecentlyCreated) {
                            Bus::dispatch((new SendChannelAlert(
                                $channel->id, $this->event, $this->messageKey, $this->context, $this->alertId,
                            ))->beforeCommit());
                        }
                    });
                } catch (\Throwable) {
                    $failed = true;
                }
            });
        if ($failed) {
            throw new \RuntimeException('notification_dispatch_failed');
        }
    }
}
