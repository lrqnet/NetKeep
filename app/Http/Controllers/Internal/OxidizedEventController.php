<?php

namespace App\Http\Controllers\Internal;

use App\Enums\CollectionRunStatus;
use App\Enums\CollectionTrigger;
use App\Http\Controllers\Controller;
use App\Jobs\ReconcileCollectionRun;
use App\Models\CollectionRunEvent;
use App\Models\Device;
use App\Services\CollectionErrorClassifier;
use App\Services\CollectionRunEventService;
use App\Services\CollectionRunService;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\DB;
use Illuminate\Validation\Rule;

class OxidizedEventController extends Controller
{
    public function __invoke(
        Request $request,
        CollectionRunEventService $events,
        CollectionErrorClassifier $errors,
        CollectionRunService $runs,
    ): JsonResponse {
        abort_if(
            (int) $request->server('CONTENT_LENGTH', 0) > 8192
            || strlen($request->getContent()) > 8192,
            413,
        );
        $data = $request->validate([
            'event_id' => ['required', 'uuid'],
            'run_uuid' => ['nullable', 'uuid'],
            'occurred_at' => ['required', 'date'],
            'event' => ['required', Rule::in(['node_success', 'node_fail', 'post_store'])],
            'node_name' => ['required', 'uuid'],
            'node_ip' => ['nullable', 'string', 'max:255'],
            'node_group' => ['nullable', 'string', 'max:255'],
            'node_model' => ['nullable', 'string', 'max:255'],
            'job_status' => ['nullable', 'string', 'max:64'],
            'job_time' => ['nullable', 'string', 'max:64'],
            'error_type' => ['nullable', 'string', 'max:512'],
            'error_reason' => ['nullable', 'string', 'max:4096'],
        ]);
        $code = match ((string) $data['event']) {
            'node_success' => 'engine_succeeded',
            'node_fail' => 'failure',
            'post_store' => 'configuration_stored',
            default => 'engine_event',
        };
        $accepted = DB::transaction(function () use ($data, $code, $events, $errors, $runs): bool {
            $device = Device::query()->where('uuid', $data['node_name'])->lockForUpdate()->firstOrFail();
            $existing = CollectionRunEvent::query()->with('run')->where('event_id', $data['event_id'])->first();
            if ($existing) {
                abort_unless(
                    $existing->run->device_id === $device->id
                    && $existing->code === $code
                    && (! isset($data['run_uuid']) || $existing->run->uuid === $data['run_uuid']),
                    409,
                );

                return true;
            }

            $occurredAt = Carbon::parse($data['occurred_at'])->utc();
            abort_if($occurredAt->isBefore(now()->subMinutes(5)) || $occurredAt->isAfter(now()->addMinute()), 422);
            // Legacy reporters only provide the device UUID. Never fall back to an older attempt.
            $run = $device->collectionRuns()
                ->whereNotNull('started_at')
                ->latest('id')
                ->lockForUpdate()
                ->first();
            if (! $run || ! $run->started_at || $occurredAt->isBefore($run->started_at)
                || (isset($data['run_uuid']) && $data['run_uuid'] !== $run->uuid)) {
                return false;
            }
            if ($run->status !== CollectionRunStatus::Running) {
                $expected = $data['event'] === 'node_fail' ? CollectionRunStatus::Failed : CollectionRunStatus::Succeeded;
                if ($run->status !== $expected || ! $run->finished_at
                    || $occurredAt->isAfter($run->finished_at->copy()->endOfSecond())) {
                    return false;
                }
            }
            $source = $run->trigger === CollectionTrigger::Diagnostic ? 'sandbox' : 'oxidized';
            $errorCode = $data['event'] === 'node_fail'
                ? $errors->classify($data['error_type'] ?? null, $data['error_reason'] ?? null, $data['job_status'] ?? null)
                : null;
            $events->record(
                $run,
                $code,
                $source,
                $data['event'] === 'node_fail' ? 'error' : 'info',
                $data['event'] === 'node_fail'
                    ? trim(($data['error_type'] ?? '').' '.($data['error_reason'] ?? ''))
                    : null,
                array_filter([
                    'job_status' => $data['job_status'] ?? null,
                    'job_time' => $data['job_time'] ?? null,
                    'model' => $data['node_model'] ?? null,
                    'group' => $data['node_group'] ?? null,
                    'error_code' => $errorCode,
                ], static fn (mixed $value): bool => $value !== null && $value !== ''),
                $data['event_id'],
                $occurredAt,
            );
            if ($errorCode !== null) {
                $runs->fail($run, $errorCode, recordEvent: false);
            } elseif ($run->status === CollectionRunStatus::Running
                && $data['event'] === 'post_store' && $run->trigger !== CollectionTrigger::Diagnostic) {
                ReconcileCollectionRun::dispatch($run->id)->afterCommit();
            }

            return true;
        });

        return response()->json(['accepted' => $accepted, 'event_id' => $data['event_id']], 202)
            ->header('Cache-Control', 'no-store');
    }
}
