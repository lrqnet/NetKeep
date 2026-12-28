<?php

namespace App\Support;

use Illuminate\Support\Facades\File;
use RuntimeException;

final class AtomicFile
{
    /**
     * Write to a temporary file in the same directory and rename it, so readers never see a partial file.
     */
    public static function write(string $target, string $content, string $error, int $mode = 0640): void
    {
        $temporary = $target.'.'.bin2hex(random_bytes(8)).'.tmp';
        if (File::put($temporary, $content, true) === false) {
            throw new RuntimeException($error);
        }
        chmod($temporary, $mode);
        if (! rename($temporary, $target)) {
            File::delete($temporary);
            throw new RuntimeException($error);
        }
    }
}
