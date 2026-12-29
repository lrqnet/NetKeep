<?php

namespace App\Exceptions;

use RuntimeException;

/**
 * A business rule refused an operation. The web UI shows the message and the API returns it as a problem.
 */
class ActionFailed extends RuntimeException
{
    public function __construct(
        string $message,
        public readonly int $status = 422,
        public readonly string $problemCode = 'action_failed',
        public readonly bool $recoverable = false,
    ) {
        parent::__construct($message);
    }
}
