<?php

namespace App\Console\Commands;

use App\Jobs\SendAlert;
use App\Models\Device;
use App\Services\CollectionDeadline;
use Illuminate\Console\Command;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Log;

class CheckOverdueDevicesCommand extends Command
{
    protected $signature = 'netkeep:check-overdue';

    protected $description = 'Emite uma vez o alerta para cada equipamento com coleta atrasada';

    public function handle(CollectionDeadline $deadlines): int
    {
        $count = 0;
        $failed = false;

        Device::query()
            ->where('enabled', true)
            ->whereNull('overdue_alerted_at')
            ->chunkById(250, function ($devices) use (&$count, &$failed, $deadlines): void {
                foreach ($devices as $device) {
                    if (! $deadlines->dueAt($device)?->isPast()) {
                        continue;
                    }

                    try {
                        $count += DB::transaction(function () use ($device, $deadlines): int {
                            $device = Device::query()->lockForUpdate()->find($device->id);
                            if (! $device || ! $device->enabled || $device->overdue_alerted_at || ! $deadlines->dueAt($device)?->isPast()) {
                                return 0;
                            }
                            $device->update(['overdue_alerted_at' => now()]);
                            SendAlert::dispatch('overdue', 'netkeep.alerts.overdue', [
                                'device_id' => $device->id,
                                'device' => $device->name,
                                'last_backup_at' => $device->last_backup_at?->toIso8601String(),
                                'interval_seconds' => $device->backup_interval,
                            ]);

                            return 1;
                        });
                    } catch (\Throwable) {
                        $failed = true;
                        Log::warning('overdue_alert_enqueue_failed', ['device_id' => $device->id]);
                    }
                }
            });

        $this->info("Alertas de atraso emitidos: {$count}.");

        return $failed ? self::FAILURE : self::SUCCESS;
    }
}
