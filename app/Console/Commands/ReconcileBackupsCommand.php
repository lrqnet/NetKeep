<?php

namespace App\Console\Commands;

use App\Services\BackupReconciler;
use App\Services\GitHistory;
use App\Services\OxidizedClient;
use Illuminate\Console\Command;
use Illuminate\Http\Client\ConnectionException;

class ReconcileBackupsCommand extends Command
{
    protected $signature = 'netkeep:reconcile-backups';

    protected $description = 'Reconcilia commits e estado do Oxidized no painel';

    public function handle(BackupReconciler $reconciler, GitHistory $history, OxidizedClient $oxidized): int
    {
        try {
            $result = $reconciler->reconcile($history, $oxidized);
        } catch (ConnectionException) {
            // The engine restarts after restores and updates. The next run reconciles the backlog.
            $this->warn('Oxidized is unreachable; reconciliation will run again in one minute.');

            return self::SUCCESS;
        }
        $this->info("Commits: {$result['created']}; falhas: {$result['failed']}; recuperações: {$result['recovered']}.");

        return self::SUCCESS;
    }
}
