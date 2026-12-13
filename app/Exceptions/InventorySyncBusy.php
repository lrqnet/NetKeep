<?php

namespace App\Exceptions;

use RuntimeException;

final class InventorySyncBusy extends RuntimeException
{
    public function __construct(public readonly bool $restoring = false)
    {
        parent::__construct($restoring ? 'inventory_restore_in_progress' : 'inventory_sync_already_running');
    }
}
