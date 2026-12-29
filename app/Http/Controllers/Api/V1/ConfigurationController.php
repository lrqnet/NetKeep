<?php

namespace App\Http\Controllers\Api\V1;

use App\Actions\Configurations\ConfigurationReviews;
use App\Actions\Configurations\ReadConfiguration;
use App\Exceptions\ActionFailed;
use App\Exceptions\GitRepositoryUnavailable;
use App\Http\Controllers\Controller;
use App\Models\ConfigurationWindow;
use App\Models\Device;
use App\Models\User;
use App\Services\ConfigurationChanges;
use App\Services\GitHistory;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Http\Response;

class ConfigurationController extends Controller
{
    public function versions(Request $request, Device $device, GitHistory $history, ConfigurationChanges $changes, ReadConfiguration $configuration): JsonResponse
    {
        $configuration->historyOwner($device);
        $limit = (int) ($request->validate(['limit' => ['nullable', 'integer', 'between:1,200']])['limit'] ?? 50);
        $versions = $this->guard(fn (): array => $history->versions($device, $limit));
        /** @var User $user */
        $user = $request->user();
        $summary = $changes->summary($device, array_column($versions, 'hash'), $user->role->canManageSystem());
        $reviews = $summary['reviews'];

        return response()->json([
            'data' => array_map(fn (array $version): array => [
                ...$version,
                'review' => $this->review($reviews[$version['hash']] ?? null),
            ], $versions),
        ]);
    }

    public function show(Request $request, Device $device, ReadConfiguration $configuration): JsonResponse
    {
        $revision = $request->validate(['revision' => ['nullable', ReadConfiguration::REVISION]])['revision'] ?? null;
        $export = $this->guard(fn (): array => $configuration->export($device, $revision));

        return response()->json(['data' => [
            'device_id' => $device->id,
            'revision' => $export['revision'],
            'content' => $export['content'],
        ]]);
    }

    public function diff(Request $request, Device $device, GitHistory $history, ReadConfiguration $configuration): Response
    {
        $configuration->historyOwner($device);
        $validated = $request->validate([
            'from' => ['required', ReadConfiguration::REVISION],
            'to' => ['required', ReadConfiguration::REVISION],
        ]);
        $diff = $this->guard(fn (): string => $history->diff($device, $validated['from'], $validated['to']));

        return response($diff, 200, ['Content-Type' => 'text/x-diff; charset=UTF-8']);
    }

    public function windows(Device $device): JsonResponse
    {
        $windows = ConfigurationWindow::query()
            ->where('device_id', $device->id)
            ->whereNull('cancelled_at')
            ->orderByDesc('starts_at')
            ->get();

        return response()->json(['data' => $windows->map(fn (ConfigurationWindow $window): array => $this->window($window))->values()]);
    }

    public function schedule(Request $request, Device $device, ConfigurationReviews $reviews): JsonResponse
    {
        /** @var array{ticket: string, starts_at: string, ends_at: string} $data */
        $data = $request->validate(ConfigurationReviews::windowRules());
        /** @var User $user */
        $user = $request->user();

        return response()->json(['data' => $this->window($reviews->schedule($device, $user, $data))], 201);
    }

    public function cancel(Device $device, int $window, ConfigurationReviews $reviews): Response
    {
        $reviews->cancel($device, $window);

        return response()->noContent();
    }

    public function acknowledge(Request $request, Device $device, ConfigurationReviews $reviews): JsonResponse
    {
        /** @var array{from: string, to: string, ticket?: string|null} $data */
        $data = $request->validate(ConfigurationReviews::acknowledgeRules());
        /** @var User $user */
        $user = $request->user();
        $review = $reviews->acknowledge($device, $user, $data);

        return response()->json(['data' => [
            'git_commit' => $review->git_commit,
            'from_commit' => $review->from_commit,
            'ticket' => $review->ticket,
            'outside_window' => $review->outside_window,
            'acknowledged_at' => $review->acknowledged_at?->toIso8601String(),
        ]]);
    }

    /**
     * @template T
     *
     * @param  callable(): T  $read
     * @return T
     */
    private function guard(callable $read): mixed
    {
        try {
            return $read();
        } catch (GitRepositoryUnavailable) {
            throw new ActionFailed(__('netkeep.config.history_unavailable'), 503, 'history_unavailable');
        }
    }

    /** @return array<string, mixed> */
    private function window(ConfigurationWindow $window): array
    {
        return [
            'id' => $window->id,
            'ticket' => $window->ticket,
            'starts_at' => $window->starts_at->toIso8601String(),
            'ends_at' => $window->ends_at->toIso8601String(),
        ];
    }

    /**
     * @param  array<string, mixed>|null  $review
     * @return array<string, mixed>|null
     */
    private function review(?array $review): ?array
    {
        if ($review === null) {
            return null;
        }
        $window = $review['window'] ?? null;
        $acknowledgedAt = $review['acknowledged_at'] ?? null;

        return [
            'outside_window' => $review['outside_window'],
            'from_commit' => $review['from_commit'],
            'acknowledged_at' => $acknowledgedAt instanceof \DateTimeInterface ? $acknowledgedAt->format(DATE_ATOM) : null,
            'reviewer' => $review['reviewer'],
            'ticket' => $review['ticket'],
            'window_id' => $window instanceof ConfigurationWindow ? $window->id : null,
        ];
    }
}
