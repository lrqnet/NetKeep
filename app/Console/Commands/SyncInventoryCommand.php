<?php

namespace App\Console\Commands;

use App\Exceptions\InventorySyncBusy;
use App\Models\InventorySource;
use App\Services\InventorySynchronizer;
use Illuminate\Console\Command;

class SyncInventoryCommand extends Command
{
    protected $signature = 'inventory:sync {source?} {--metrics : Report record counts and elapsed milliseconds}';

    protected $description = 'Sincroniza fontes LibreNMS e NetBox que estão vencidas';

    public function handle(InventorySynchronizer $synchronizer): int
    {
        $sources = InventorySource::query()
            ->where('enabled', true)
            ->when($this->argument('source'), fn ($query, $id) => $query->whereKey($id))
            ->get()
            ->filter(fn (InventorySource $source): bool => ! $source->last_synced_at
                || $source->last_synced_at->addSeconds($source->sync_interval)->isPast());

        $failed = false;
        foreach ($sources as $source) {
            try {
                $result = $this->option('metrics')
                    ? $synchronizer->sync($source, function (array $metrics) use ($source): void {
                        $this->line(json_encode(['source_id' => $source->id] + $metrics, JSON_THROW_ON_ERROR));
                    })
                    : $synchronizer->sync($source);
                $this->info("{$source->name}: {$result['created']} novos, {$result['updated']} atualizados.");
            } catch (InventorySyncBusy) {
                $this->warn("Sincronização de {$source->name} adiada porque o inventário está ocupado.");
                if ($this->argument('source') !== null) {
                    return self::FAILURE;
                }
            } catch (\Throwable) {
                $failed = true;
                $source->update(['last_error' => 'inventory_sync_failed']);
                $this->error("{$source->name}: falhou.");
            }
        }

        return $failed ? self::FAILURE : self::SUCCESS;
    }
}
