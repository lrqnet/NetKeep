<?php

namespace App\Services;

use App\Jobs\SendAlert;
use App\Models\ConfigurationReview;
use App\Models\ConfigurationWindow;
use App\Models\Device;
use Carbon\CarbonInterface;

class ConfigurationChanges
{
    /** Called under the device lock, only for newly collected changes. */
    public function classify(Device $device, string $hash, CarbonInterface $committedAt): void
    {
        $time = $committedAt->copy()->utc();
        $windows = ConfigurationWindow::query()
            ->where('device_id', $device->id)
            ->where('created_at', '<=', $time)
            ->where(fn ($query) => $query->whereNull('cancelled_at')->orWhere('cancelled_at', '>', $time));
        if (! $windows->exists()) {
            return;
        }

        $review = ConfigurationReview::query()->firstOrNew(['device_id' => $device->id, 'git_commit' => $hash]);
        if ($review->outside_window !== null) {
            return;
        }
        $window = $windows->where('starts_at', '<=', $time)->where('ends_at', '>', $time)->first();
        $review->fill(['configuration_window_id' => $window?->id, 'outside_window' => ! $window])->save();
        if (! $window) {
            SendAlert::dispatch('change_outside_window', 'netkeep.alerts.change_outside_window', [
                'device_id' => $device->id,
                'device' => $device->name,
                'git_commit' => $hash,
                'occurred_at' => $time->toIso8601String(),
            ])->afterCommit();
        }
    }

    /**
     * @param  list<string>  $hashes
     * @return array<string, mixed>
     */
    public function summary(Device $device, array $hashes, bool $canManage): array
    {
        $reviews = ConfigurationReview::query()
            ->where('device_id', $device->id)->whereIn('git_commit', $hashes)
            ->with(['window:id,ticket,starts_at,ends_at', 'reviewer:id,name'])
            ->get()->mapWithKeys(fn (ConfigurationReview $review): array => [
                $review->git_commit => [
                    'outside_window' => $review->outside_window,
                    'from_commit' => $review->from_commit,
                    'acknowledged_at' => $review->acknowledged_at,
                    'reviewer' => $review->reviewer?->name,
                    'ticket' => $review->ticket,
                    'window' => $review->window,
                ],
            ]);

        return [
            'canManage' => $canManage && ! $device->trashed(),
            'windows' => ConfigurationWindow::query()
                ->where('device_id', $device->id)->whereNull('cancelled_at')
                ->orderByDesc('starts_at')->get(['id', 'ticket', 'starts_at', 'ends_at']),
            'reviews' => $reviews,
        ];
    }
}
