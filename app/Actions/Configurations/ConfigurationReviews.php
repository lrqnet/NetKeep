<?php

namespace App\Actions\Configurations;

use App\Exceptions\GitRepositoryUnavailable;
use App\Models\ConfigurationReview;
use App\Models\ConfigurationWindow;
use App\Models\Device;
use App\Models\User;
use App\Services\AuditLogger;
use App\Services\GitHistory;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\DB;
use Illuminate\Validation\ValidationException;

class ConfigurationReviews
{
    public const TICKET = 'regex:/^[a-zA-Z0-9#][a-zA-Z0-9.#_\/-]{0,79}$/D';

    public function __construct(private readonly AuditLogger $audit, private readonly GitHistory $history) {}

    /** @return array<string, list<mixed>> */
    public static function windowRules(): array
    {
        return [
            'ticket' => ['required', 'string', self::TICKET],
            'starts_at' => ['required', 'date', 'after_or_equal:now'],
            'ends_at' => ['required', 'date', 'after:starts_at'],
        ];
    }

    /** @return array<string, list<mixed>> */
    public static function acknowledgeRules(): array
    {
        return [
            'from' => ['required', 'string', 'regex:/^[a-f0-9]{40}$/D'],
            'to' => ['required', 'string', 'regex:/^[a-f0-9]{40}$/D', 'different:from'],
            'ticket' => ['nullable', 'string', self::TICKET],
        ];
    }

    /** @param  array{ticket: string, starts_at: string, ends_at: string}  $data */
    public function schedule(Device $device, ?User $user, array $data): ConfigurationWindow
    {
        return DB::transaction(function () use ($device, $user, $data): ConfigurationWindow {
            $locked = Device::query()->lockForUpdate()->findOrFail($device->id);
            $start = Carbon::parse($data['starts_at'])->utc()->startOfSecond();
            $end = Carbon::parse($data['ends_at'])->utc()->startOfSecond();
            $overlaps = ConfigurationWindow::query()
                ->where('device_id', $locked->id)->whereNull('cancelled_at')
                ->where('starts_at', '<', $end)->where('ends_at', '>', $start)->exists();
            if ($overlaps || $start->greaterThanOrEqualTo($end)) {
                throw ValidationException::withMessages(['starts_at' => __('netkeep.config.window_conflict')]);
            }

            $window = ConfigurationWindow::query()->create([
                'device_id' => $locked->id, 'created_by' => $user?->id,
                'starts_at' => $start, 'ends_at' => $end, 'ticket' => $data['ticket'],
            ]);
            $this->audit->record('configuration.window_scheduled', $locked, [
                'window_id' => $window->id, 'ticket' => $window->ticket,
                'starts_at' => $start->toIso8601String(), 'ends_at' => $end->toIso8601String(),
            ]);

            return $window;
        });
    }

    public function cancel(Device $device, int $window): void
    {
        DB::transaction(function () use ($device, $window): void {
            $locked = Device::query()->lockForUpdate()->findOrFail($device->id);
            $active = ConfigurationWindow::query()
                ->where('device_id', $locked->id)->whereNull('cancelled_at')->findOrFail($window);
            $active->update(['cancelled_at' => now()]);
            $this->audit->record('configuration.window_cancelled', $locked, [
                'window_id' => $active->id, 'ticket' => $active->ticket,
            ]);
        });
    }

    /** @param  array{from: string, to: string, ticket?: string|null}  $data */
    public function acknowledge(Device $device, ?User $user, array $data): ConfigurationReview
    {
        try {
            $hashes = array_column($this->history->versions($device), 'hash');
            $index = array_search($data['to'], $hashes, true);
            if ($index === false || ($hashes[$index + 1] ?? null) !== $data['from']
                || $this->history->diff($device, $data['from'], $data['to']) === '') {
                throw ValidationException::withMessages(['to' => __('netkeep.config.invalid_change')]);
            }
        } catch (GitRepositoryUnavailable) {
            throw ValidationException::withMessages(['to' => __('netkeep.config.history_unavailable')]);
        }

        return DB::transaction(function () use ($device, $user, $data): ConfigurationReview {
            $locked = Device::query()->lockForUpdate()->findOrFail($device->id);
            $review = ConfigurationReview::query()->firstOrNew(['device_id' => $locked->id, 'git_commit' => $data['to']]);
            if ($review->acknowledged_at !== null) {
                return $review;
            }

            $ticket = $data['ticket'] ?? $review->window?->ticket;
            if (! $ticket) {
                throw ValidationException::withMessages(['ticket' => __('netkeep.config.ticket_required')]);
            }
            $review->fill([
                'from_commit' => $data['from'], 'ticket' => $ticket,
                'acknowledged_by' => $user?->id, 'acknowledged_at' => now(),
            ])->save();
            $this->audit->record('configuration.change_acknowledged', $locked, [
                'from' => $review->from_commit, 'to' => $review->git_commit,
                'ticket' => $review->ticket, 'window_id' => $review->configuration_window_id,
                'outside_window' => $review->outside_window,
            ]);

            return $review;
        });
    }
}
