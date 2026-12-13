<?php

namespace App\Http\Controllers;

use App\Exceptions\GitRepositoryUnavailable;
use App\Models\ConfigurationReview;
use App\Models\ConfigurationWindow;
use App\Models\Device;
use App\Services\AuditLogger;
use App\Services\GitHistory;
use Illuminate\Http\RedirectResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\DB;
use Illuminate\Validation\ValidationException;

class ConfigurationReviewController extends Controller
{
    private const TICKET = 'regex:/^[a-zA-Z0-9#][a-zA-Z0-9.#_\/-]{0,79}$/D';

    public function schedule(Request $request, Device $device, AuditLogger $audit): RedirectResponse
    {
        $data = $request->validate([
            'ticket' => ['required', 'string', self::TICKET],
            'starts_at' => ['required', 'date', 'after_or_equal:now'],
            'ends_at' => ['required', 'date', 'after:starts_at'],
        ]);

        DB::transaction(function () use ($request, $device, $data, $audit): void {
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
                'device_id' => $locked->id, 'created_by' => $request->user()?->id,
                'starts_at' => $start, 'ends_at' => $end, 'ticket' => $data['ticket'],
            ]);
            $audit->record('configuration.window_scheduled', $locked, [
                'window_id' => $window->id, 'ticket' => $window->ticket,
                'starts_at' => $start->toIso8601String(), 'ends_at' => $end->toIso8601String(),
            ]);
        });

        return back();
    }

    public function cancel(Device $device, int $window, AuditLogger $audit): RedirectResponse
    {
        DB::transaction(function () use ($device, $window, $audit): void {
            $locked = Device::query()->lockForUpdate()->findOrFail($device->id);
            $active = ConfigurationWindow::query()
                ->where('device_id', $locked->id)->whereNull('cancelled_at')->findOrFail($window);
            $active->update(['cancelled_at' => now()]);
            $audit->record('configuration.window_cancelled', $locked, [
                'window_id' => $active->id, 'ticket' => $active->ticket,
            ]);
        });

        return back();
    }

    public function acknowledge(Request $request, Device $device, AuditLogger $audit, GitHistory $history): RedirectResponse
    {
        $data = $request->validate([
            'from' => ['required', 'string', 'regex:/^[a-f0-9]{40}$/D'],
            'to' => ['required', 'string', 'regex:/^[a-f0-9]{40}$/D', 'different:from'],
            'ticket' => ['nullable', 'string', self::TICKET],
        ]);
        try {
            $hashes = array_column($history->versions($device), 'hash');
            $index = array_search($data['to'], $hashes, true);
            if ($index === false || ($hashes[$index + 1] ?? null) !== $data['from']
                || $history->diff($device, $data['from'], $data['to']) === '') {
                throw ValidationException::withMessages(['to' => __('netkeep.config.invalid_change')]);
            }
        } catch (GitRepositoryUnavailable) {
            throw ValidationException::withMessages(['to' => __('netkeep.config.history_unavailable')]);
        }

        DB::transaction(function () use ($request, $device, $data, $audit): void {
            $locked = Device::query()->lockForUpdate()->findOrFail($device->id);
            $review = ConfigurationReview::query()->firstOrNew(['device_id' => $locked->id, 'git_commit' => $data['to']]);
            if ($review->acknowledged_at !== null) {
                return;
            }

            $ticket = $data['ticket'] ?? $review->window?->ticket;
            if (! $ticket) {
                throw ValidationException::withMessages(['ticket' => __('netkeep.config.ticket_required')]);
            }
            $review->fill([
                'from_commit' => $data['from'], 'ticket' => $ticket,
                'acknowledged_by' => $request->user()?->id, 'acknowledged_at' => now(),
            ])->save();
            $audit->record('configuration.change_acknowledged', $locked, [
                'from' => $review->from_commit, 'to' => $review->git_commit,
                'ticket' => $review->ticket, 'window_id' => $review->configuration_window_id,
                'outside_window' => $review->outside_window,
            ]);
        });

        return back();
    }
}
