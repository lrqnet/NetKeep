<?php

namespace App\Console\Commands;

use App\Jobs\RunFullBackup;
use App\Models\BackupDestination;
use App\Services\BackupAlertDispatcher;
use App\Services\FullBackupService;
use Illuminate\Console\Command;

class CreateFullBackupCommand extends Command
{
    protected $signature = 'netkeep:backup {destination?} {--queue : Queue each destination separately}';

    protected $description = 'Cria e envia um backup completo criptografado';

    public function handle(FullBackupService $backups, BackupAlertDispatcher $alerts): int
    {
        $destinations = BackupDestination::query()
            ->where('enabled', true)
            ->where('is_system', false)
            ->whereIn('type', ['s3', 'local', 'google_drive'])
            ->when($this->argument('destination'), fn ($query, $id) => $query->whereKey($id))
            ->get();
        if ($destinations->isEmpty()) {
            $this->error('Nenhum destino de backup habilitado foi encontrado.');

            return self::FAILURE;
        }

        $failed = false;
        foreach ($destinations as $destination) {
            try {
                if ($this->option('queue')) {
                    RunFullBackup::enqueue($destination);

                    continue;
                }
                $archive = $backups->create($destination);
            } catch (\Throwable) {
                $alerts->dispatch('netkeep.alerts.backup_failed', [
                    'destination_id' => $destination->id,
                    'status' => 'failed',
                ]);
                $alerts->backupFailed($destination->id);
                $this->error("Backup para {$destination->name} falhou.");
                $failed = true;

                continue;
            }

            $this->info("Backup {$archive->path} concluído.");
            if (! $alerts->dispatch('netkeep.alerts.backup_completed', [
                'archive_id' => $archive->id,
                'destination_id' => $destination->id,
                'destination' => $destination->name,
            ])) {
                $this->warn('O backup foi concluído, mas não foi possível enfileirar a notificação.');
                $failed = true;
            }
        }

        return $failed ? self::FAILURE : self::SUCCESS;
    }
}
