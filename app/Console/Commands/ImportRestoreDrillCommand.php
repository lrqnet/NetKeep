<?php

namespace App\Console\Commands;

use App\Services\RestoreDrillReport;
use Illuminate\Console\Command;

class ImportRestoreDrillCommand extends Command
{
    protected $signature = 'netkeep:restore-drill-import';

    protected $description = 'Import a restore drill summary from standard input';

    public function handle(RestoreDrillReport $reports): int
    {
        try {
            $reports->import((string) stream_get_contents(STDIN, 1025));
        } catch (\Throwable) {
            $this->error('Restore drill summary rejected.');

            return self::FAILURE;
        }

        $this->info('Restore drill summary imported.');

        return self::SUCCESS;
    }
}
