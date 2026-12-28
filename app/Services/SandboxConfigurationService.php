<?php

namespace App\Services;

use App\Support\AtomicFile;
use Illuminate\Support\Facades\File;
use RuntimeException;

class SandboxConfigurationService
{
    public function activateDiagnostic(): string
    {
        $target = $this->target();
        if (! File::isFile($target)) {
            throw new RuntimeException('sandbox_config_missing');
        }
        $previous = File::get($target);
        $lines = preg_split('/\R/', $previous);
        if ($lines === false) {
            throw new RuntimeException('sandbox_config_invalid');
        }

        $section = null;
        $inputDebug = false;
        $gitRepo = false;
        foreach ($lines as $index => $line) {
            if (preg_match('/^[a-zA-Z_][a-zA-Z0-9_]*:/', $line) === 1) {
                $section = strtok($line, ':');
            }
            if ($section === 'input' && preg_match('/^  debug:/', $line) === 1) {
                $lines[$index] = '  debug: true';
                $inputDebug = true;
            }
            if ($section === 'output' && preg_match('/^    repo:/', $line) === 1) {
                $lines[$index] = '    repo: /run/netkeep-diagnostics/repository';
                $gitRepo = true;
            }
        }
        if (! $inputDebug || ! $gitRepo) {
            throw new RuntimeException('sandbox_config_invalid');
        }

        AtomicFile::write($target, implode("\n", $lines), 'sandbox_config_write_failed');

        return $previous;
    }

    public function restore(string $content): void
    {
        AtomicFile::write($this->target(), $content, 'sandbox_config_write_failed');
    }

    private function target(): string
    {
        return rtrim((string) config('netkeep.sandbox.config_path'), '/').'/config';
    }
}
