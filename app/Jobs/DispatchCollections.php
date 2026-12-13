<?php

namespace App\Jobs;

use App\Services\CollectionOrchestrator;
use Illuminate\Contracts\Queue\ShouldBeUniqueUntilProcessing;
use Illuminate\Contracts\Queue\ShouldQueue;
use Illuminate\Foundation\Queue\Queueable;

class DispatchCollections implements ShouldBeUniqueUntilProcessing, ShouldQueue
{
    use Queueable;

    public int $tries = 1;

    public int $timeout = 30;

    public int $uniqueFor = 30;

    public bool $refillOnly = false;

    public function __construct(bool $refillOnly = false)
    {
        $this->refillOnly = $refillOnly;
    }

    public function uniqueId(): string
    {
        return $this->refillOnly ? 'refill' : 'tick';
    }

    public function handle(CollectionOrchestrator $orchestrator): void
    {
        $orchestrator->tick($this->refillOnly);
    }
}
