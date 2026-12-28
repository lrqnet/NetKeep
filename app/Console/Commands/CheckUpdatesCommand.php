<?php

namespace App\Console\Commands;

use App\Models\Organization;
use App\Services\ReleaseDiscoveryService;
use Illuminate\Console\Command;
use Illuminate\Contracts\Cache\LockTimeoutException;

class CheckUpdatesCommand extends Command
{
    protected $signature = 'netkeep:check-updates {--force}';

    protected $description = 'Consulta releases oficiais do NetKeep';

    public function handle(ReleaseDiscoveryService $releases): int
    {
        // Discovery starts once setup creates the organization.
        if (! Organization::query()->exists()) {
            return self::SUCCESS;
        }

        try {
            $releases->check((bool) $this->option('force'));
        } catch (LockTimeoutException) {
            $this->warn('Another release check is running.');
        }

        return self::SUCCESS;
    }
}
