<?php

namespace App\Services;

use App\Enums\CollectionRunStatus;
use App\Enums\CollectionTrigger;
use App\Enums\DeviceApprovalStatus;
use App\Enums\DeviceStatus;
use App\Jobs\SendAlert;
use App\Models\CollectionRun;
use App\Models\Device;
use Carbon\CarbonInterface;
use Illuminate\Http\Client\ConnectionException;
use Illuminate\Support\Facades\DB;
use Illuminate\Validation\ValidationException;

class CollectionRunService
{
    public function dispatch(CollectionRun $run): void
    {
        if ($run->status !== CollectionRunStatus::Dispatched) {
            return;
        }
        app(CollectionRunEventService::class)->record($run, 'target_validation_started');
        $device = $run->device;
        if (! $device->enabled || $device->trashed() || $device->approval_status !== DeviceApprovalStatus::Approved) {
            $this->cancel($run, 'device_not_collectable');

            return;
        }
        if (
            ! app(DeviceApprovalService::class)->isCurrent($device)
            || ! app(DeviceSafetyPolicy::class)->allows($device)
        ) {
            app(DeviceApprovalService::class)->invalidate($device);
            app(KnownHostsWriter::class)->write();
            $this->cancel($run, 'device_safety_changed');

            return;
        }

        try {
            app(NetworkTargetGuard::class)->assertApprovedResolution(
                $device->hostname ?: $device->ip_address,
                $device->approved_resolved_addresses ?? [],
            );
            app(CollectionRunEventService::class)->record($run, 'target_validation_passed');
            if ($device->transport === 'ssh') {
                $scan = app(SshHostKeyScanner::class)->scan(
                    $device->hostname ?: $device->ip_address,
                    $device->port,
                );
            }
        } catch (\Throwable) {
            app(DeviceApprovalService::class)->invalidate($device);
            app(KnownHostsWriter::class)->write();
            $this->cancel($run, 'target_validation_failed');

            return;
        }

        if (isset($scan)) {
            if (! hash_equals((string) $device->ssh_host_key_fingerprint, (string) $scan['fingerprint'])) {
                app(DeviceApprovalService::class)->hostKeyChanged($device);
                $this->cancel($run, 'ssh_host_key_changed');
                app(KnownHostsWriter::class)->write();

                return;
            }
            app(CollectionRunEventService::class)->record(
                $run,
                'ssh_validation_passed',
                context: ['fingerprint_verified' => true],
            );
        }

        $accepted = DB::transaction(function () use ($run, $device): bool {
            $current = Device::withTrashed()->lockForUpdate()->findOrFail($device->id);
            $locked = $current->collectionRuns()->lockForUpdate()->findOrFail($run->id);

            if ($locked->status !== CollectionRunStatus::Dispatched) {
                return false;
            }

            if (
                ! $current->enabled || $current->trashed()
                || $current->approval_status !== DeviceApprovalStatus::Approved
                || $current->approval_fingerprint !== $device->approval_fingerprint
                || $current->ssh_host_key_fingerprint !== $device->ssh_host_key_fingerprint
            ) {
                $this->cancel($locked, 'device_not_collectable');

                return false;
            }

            $locked->update([
                'status' => CollectionRunStatus::Running,
                'started_at' => now(),
                'engine_reference' => $current->uuid,
            ]);

            return true;
        });

        if (! $accepted) {
            return;
        }

        app(CollectionRunEventService::class)->record($run->refresh(), 'started');

        try {
            $collected = app(OxidizedClient::class)->collect($run->device->uuid, $run->uuid);
        } catch (ConnectionException) {
            $collected = false;
        }
        if (! $collected) {
            $this->fail($run->refresh(), 'engine_failure');

            return;
        }
        app(CollectionRunEventService::class)->record($run->refresh(), 'engine_accepted');
    }

    /** Returns whether a production incident was resolved. */
    public function succeed(CollectionRun $run, ?CarbonInterface $verifiedAt = null): bool
    {
        return DB::transaction(function () use ($run, $verifiedAt): bool {
            $device = Device::withTrashed()->lockForUpdate()->findOrFail($run->device_id);
            $locked = $device->collectionRuns()->lockForUpdate()->findOrFail($run->id);
            if ($locked->status !== CollectionRunStatus::Running) {
                return false;
            }

            $locked->update([
                'status' => CollectionRunStatus::Succeeded,
                'finished_at' => now(),
                'error_code' => null,
            ]);
            app(CollectionRunEventService::class)->record($locked, 'success');
            $recovered = false;
            if ($locked->trigger !== CollectionTrigger::Diagnostic && $device->enabled && ! $device->trashed()) {
                $recovered = $device->status === DeviceStatus::Failing;
                $device->update([
                    'status' => DeviceStatus::Healthy,
                    'consecutive_failures' => 0,
                    'last_error' => null,
                    'last_backup_at' => $verifiedAt ?? now(),
                    'last_success_at' => $verifiedAt ?? now(),
                    'overdue_alerted_at' => null,
                ]);
                if ($recovered) {
                    SendAlert::dispatch('recovery', 'netkeep.alerts.device_recovered', [
                        'device_id' => $device->id, 'device' => $device->name,
                    ])->afterCommit();
                }
            }
            app(CollectionOrchestrator::class)->refillAfterCommit();

            return $recovered;
        });
    }

    /** Returns whether a new production incident was opened. */
    public function fail(
        CollectionRun $run,
        string $errorCode,
        ?string $technicalMessage = null,
        bool $recordEvent = true,
    ): bool {
        return DB::transaction(function () use ($run, $errorCode, $technicalMessage, $recordEvent): bool {
            $device = Device::withTrashed()->lockForUpdate()->findOrFail($run->device_id);
            $locked = $device->collectionRuns()->lockForUpdate()->findOrFail($run->id);
            if (! in_array($locked->status, [CollectionRunStatus::Running, CollectionRunStatus::Dispatched], true)) {
                return false;
            }

            $locked->update([
                'status' => CollectionRunStatus::Failed,
                'finished_at' => now(),
                'error_code' => $errorCode,
            ]);
            if ($recordEvent) {
                app(CollectionRunEventService::class)->record(
                    $locked,
                    'failure',
                    level: 'error',
                    technicalMessage: $technicalMessage,
                    context: ['error_code' => $errorCode],
                );
            }
            if ($locked->trigger === CollectionTrigger::Diagnostic || $device->trashed() || ! $device->enabled) {
                app(CollectionOrchestrator::class)->refillAfterCommit();

                return false;
            }

            $newIncident = $device->status !== DeviceStatus::Failing;
            $device->update([
                'consecutive_failures' => $device->consecutive_failures + 1,
                'status' => DeviceStatus::Failing,
                'last_error' => __('netkeep.devices.collection_failed_safe'),
            ]);
            if ($newIncident) {
                SendAlert::dispatch('failure', 'netkeep.alerts.device_failed', [
                    'device_id' => $device->id, 'device' => $device->name,
                ])->afterCommit();
            }

            $delays = config('netkeep.collections.retry_delays', [60, 300, 900]);
            $delay = $delays[$locked->attempt - 1] ?? null;
            if ($delay !== null && $device->approval_status === DeviceApprovalStatus::Approved) {
                try {
                    app(CollectionRequestService::class)->request(
                        $device,
                        CollectionTrigger::Retry,
                        attempt: $locked->attempt + 1,
                        parent: $locked,
                        scheduledFor: now()->addSeconds((int) $delay),
                    );
                } catch (ValidationException) {
                    // A rejected retry must not roll back the completed attempt.
                    app(DeviceApprovalService::class)->invalidate($device);
                    DB::afterCommit(fn () => app(KnownHostsWriter::class)->write());
                }
            }
            app(CollectionOrchestrator::class)->refillAfterCommit();

            return $newIncident;
        });
    }

    public function cancel(CollectionRun $run, string $errorCode): void
    {
        $cancelled = CollectionRun::query()
            ->whereKey($run->id)
            ->whereIn('status', [CollectionRunStatus::Dispatched, CollectionRunStatus::Running])
            ->update([
                'status' => CollectionRunStatus::Cancelled,
                'finished_at' => now(),
                'error_code' => $errorCode,
                'updated_at' => now(),
            ]);
        if ($cancelled > 0) {
            app(CollectionOrchestrator::class)->refillAfterCommit();
            app(CollectionRunEventService::class)->record(
                $run->refresh(),
                'cancelled',
                level: 'warning',
                context: ['error_code' => $errorCode],
            );
        }
    }
}
