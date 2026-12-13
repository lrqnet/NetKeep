<?php

namespace App\Services;

use App\Models\RestoreOperation;
use Illuminate\Contracts\Foundation\MaintenanceMode;
use Illuminate\Encryption\Encrypter;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\File;
use Illuminate\Support\Str;
use PDO;
use RuntimeException;
use Symfony\Component\Process\Process;

class RestoreCoordinator
{
    public function __construct(
        private readonly BackupDecryptor $decryptor,
        private readonly BackupV2Validator $validator,
    ) {}

    public function prepare(
        string $archive,
        ?string $password,
        ?string $identity,
        ?int $requestedBy = null,
        string $source = 'cli',
    ): RestoreOperation {
        $archivePath = $this->allowedArchivePath($archive);
        $uuid = (string) Str::uuid();
        $operation = RestoreOperation::query()->create([
            'uuid' => $uuid,
            'requested_by' => $requestedBy,
            'source' => $source,
            'status' => 'preparing',
            'archive_path' => $archivePath,
            'started_at' => now(),
        ]);
        $work = $this->workPath($uuid);
        $stage = $work.'/stage';
        $database = null;

        try {
            File::ensureDirectoryExists($stage, 0700, true);
            $extractor = new BackupV2Extractor(
                $stage,
                (int) config('netkeep.restore_max_expanded_size'),
                (int) config('netkeep.restore_max_files'),
            );
            $this->decryptor->stream(
                $archivePath,
                $password,
                $identity,
                fn (string $chunk) => $extractor->feed($chunk),
            );
            $hashes = $extractor->finish();
            $manifest = $this->validator->validate($stage, $hashes);
            $database = $this->prepareDatabase($stage, $uuid, $manifest['database']['chunks']);
            $this->writeState($uuid, [
                'operation_uuid' => $uuid,
                'status' => 'prepared',
                'stage' => $stage,
                'manifest_checksum' => hash_file('sha256', $stage.'/manifest.json'),
                'archive_uuid' => $manifest['archive_uuid'],
                'current_database' => (string) config('database.connections.pgsql.database'),
                'temporary_database' => $database,
                'rollback_database' => null,
                'previous_paths' => [],
            ]);
            $operation->update([
                'status' => 'prepared',
                'manifest_checksum' => hash_file('sha256', $stage.'/manifest.json'),
                'rollback_path' => $work.'/previous',
            ]);
        } catch (\Throwable $exception) {
            if ($database !== null) {
                $this->dropDatabase($database);
            }
            $operation->update([
                'status' => 'failed',
                'error_code' => 'restore_prepare_failed',
                'completed_at' => now(),
            ]);
            File::deleteDirectory($work);
            throw $exception;
        }

        return $operation->refresh();
    }

    public function apply(string $uuid): void
    {
        $this->exclusive($uuid, fn (array $state) => $this->applyPrepared($uuid, $state));
    }

    /** @param array<string, mixed> $state */
    private function applyPrepared(string $uuid, array $state): void
    {
        if (($state['status'] ?? null) !== 'prepared') {
            throw new RuntimeException('restore_not_prepared');
        }

        try {
            $this->releaseMaintenance($uuid);
            $this->drainAndPause($uuid);
            $state['status'] = 'applying';
            $this->writeState($uuid, $state);
        } catch (\Throwable $exception) {
            $this->releaseMaintenance($uuid);
            throw $exception;
        }

        try {
            $state['previous_paths'] = $this->stageDirectories($state['stage'], $uuid);
            $this->writeState($uuid, $state);
            $this->backupCurrentSecrets($uuid);
            $state['rollback_database'] = 'netkeep_previous_'.substr(str_replace('-', '', $uuid), 0, 16);
            $this->writeState($uuid, $state);
            $rollbackDatabase = $this->swapDatabase(
                $state['current_database'],
                $state['temporary_database'],
                $uuid,
            );
            $state['rollback_database'] = $rollbackDatabase;
            $this->writeState($uuid, $state);
            $this->activateDirectories($state['previous_paths']);
            $this->activateSecrets($state['stage']);
            $state['status'] = 'applied';
            $this->writeState($uuid, $state);
            $this->removePath((string) $state['stage']);
        } catch (\Throwable $exception) {
            if ($exception instanceof RuntimeException && $exception->getMessage() === 'restore_database_swap_recovery_failed') {
                $state['status'] = 'recovery_required';
                $this->writeState($uuid, $state);
                throw $exception;
            }
            $this->rollbackState($uuid, $state);
            throw $exception;
        }
    }

    public function rollback(string $uuid): void
    {
        $this->exclusive($uuid, function (array $state) use ($uuid): void {
            if ($state['status'] === 'rolled_back') {
                $this->releaseMaintenance($uuid);

                return;
            }
            if (! in_array($state['status'], ['applied', 'applying', 'failed', 'recovery_required', 'rolling_back'], true)) {
                throw new RuntimeException('restore_cannot_rollback');
            }
            $this->assertMaintenance($uuid);
            $this->rollbackState($uuid, $state);
        });
    }

    public function cancel(string $uuid): void
    {
        $this->exclusive($uuid, function (array $state) use ($uuid): void {
            if (! in_array($state['status'], ['prepared', 'cancelling'], true)) {
                throw new RuntimeException('restore_cannot_cancel');
            }
            $this->releaseMaintenance($uuid);
            $database = 'netkeep_restore_'.substr(str_replace('-', '', $uuid), 0, 16);
            $stage = $this->workPath($uuid).'/stage';
            if (($state['temporary_database'] ?? null) !== $database || ($state['stage'] ?? null) !== $stage) {
                throw new RuntimeException('restore_operation_invalid');
            }
            $state['status'] = 'cancelling';
            $this->writeState($uuid, $state);
            $this->dropDatabase($database);
            $this->removePath($stage);
            $this->finish($uuid, $state, 'cancelled');
        });
    }

    public function finalize(string $uuid): void
    {
        $this->exclusive($uuid, fn (array $state) => $this->finalizeApplied($uuid, $state));
    }

    /** @param array<string, mixed> $state */
    private function finalizeApplied(string $uuid, array $state): void
    {
        if ($state['status'] === 'completed' && is_file($this->maintenanceMarker())) {
            $this->releaseMaintenance($uuid);

            return;
        }
        if (! in_array($state['status'], ['applied', 'finalizing'], true)) {
            throw new RuntimeException('restore_not_applied');
        }
        $this->assertMaintenance($uuid);
        if ($state['status'] === 'applied') {
            try {
                $this->assertCurrentHealth((string) $state['current_database']);
            } catch (\Throwable $exception) {
                $this->rollbackState($uuid, $state);
                throw $exception;
            }
            // Once cleanup starts, rollback can no longer assume all originals exist.
            $state['status'] = 'finalizing';
            $this->writeState($uuid, $state);
        }
        if (filled($state['rollback_database'] ?? null)) {
            $this->dropDatabase((string) $state['rollback_database']);
        }
        foreach ((array) ($state['previous_paths'] ?? []) as $paths) {
            if (is_array($paths) && filled($paths['previous'] ?? null)) {
                $this->removePath((string) $paths['previous']);
                if ($paths['mount'] ?? false) {
                    $this->removePath((string) $paths['previous'].'.ready');
                }
            }
        }
        $this->removePath($this->workPath($uuid).'/previous');
        $this->finish($uuid, $state, 'completed');
    }

    /** @param array<string, mixed> $state */
    private function finish(string $uuid, array $state, string $status): void
    {
        RestoreOperation::query()->where('uuid', $uuid)->update([
            'status' => $status,
            'completed_at' => now(),
        ]);
        $state['status'] = $status;
        $this->writeState($uuid, $state);
        $this->releaseMaintenance($uuid);
    }

    private function prepareDatabase(string $stage, string $uuid, int $chunks): string
    {
        $suffix = substr(str_replace('-', '', $uuid), 0, 16);
        $database = 'netkeep_restore_'.$suffix;
        $role = 'netkeep_restore_role_'.substr($suffix, 0, 12);
        $password = bin2hex(random_bytes(32));
        $this->adminSql(
            'CREATE ROLE '.$this->identifier($role)." LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT PASSWORD '"
            .str_replace("'", "''", $password)."';",
        );
        $created = false;
        try {
            $this->adminSql(
                'ALTER ROLE '.$this->identifier($role).' SET temp_file_limit = 4194304;',
            );
            $this->adminSql(
                'CREATE DATABASE '.$this->identifier($database).' OWNER '.$this->identifier($role).';',
            );
            $created = true;
            $this->restoreDatabaseChunks($stage, $database, $role, $password, $chunks);
            $this->validateTemporaryDatabase($stage, $database, $role, $password);
            $reassign = $this->adminDatabaseProcess($database, [
                '--command=REASSIGN OWNED BY '.$this->identifier($role).' TO '
                .$this->identifier((string) config('database.connections.pgsql.username')).';',
            ]);
            $reassign->mustRun();
            $this->adminSql(
                'ALTER DATABASE '.$this->identifier($database).' OWNER TO '
                .$this->identifier((string) config('database.connections.pgsql.username')).';',
            );
            $this->adminSql('DROP ROLE '.$this->identifier($role).';');
        } catch (\Throwable $exception) {
            if ($created) {
                $this->dropDatabase($database);
            }
            $this->adminSql('DROP ROLE IF EXISTS '.$this->identifier($role).';');
            throw $exception;
        }

        return $database;
    }

    private function restoreDatabaseChunks(
        string $stage,
        string $database,
        string $role,
        string $password,
        int $chunks,
    ): void {
        $command = [
            'psql',
            '--host='.config('database.connections.pgsql.host'),
            '--port='.config('database.connections.pgsql.port'),
            '--username='.$role,
            '--dbname='.$database,
            '--no-psqlrc',
            '--set=ON_ERROR_STOP=1',
            '--single-transaction',
            '--file=-',
        ];
        $descriptors = [
            0 => ['pipe', 'r'],
            1 => ['file', '/dev/null', 'a'],
            2 => ['file', '/dev/null', 'a'],
        ];
        $process = proc_open($command, $descriptors, $pipes, null, [
            'PGPASSWORD' => $password,
            'PGOPTIONS' => '-c statement_timeout=1800000 -c lock_timeout=30000',
            'LD_LIBRARY_PATH' => (string) getenv('LD_LIBRARY_PATH'),
            'PATH' => '/usr/local/bin:/usr/bin:/bin',
        ]);
        if (! is_resource($process)) {
            throw new RuntimeException('restore_database_process_failed');
        }
        try {
            for ($index = 1; $index <= $chunks; $index++) {
                $chunkPath = $stage.'/'.sprintf('database/%08d.sqlpart', $index);
                $input = fopen($chunkPath, 'rb');
                if ($input === false) {
                    throw new RuntimeException('restore_database_chunk_unreadable');
                }
                try {
                    while (! feof($input)) {
                        $chunk = fread($input, 1048576);
                        if ($chunk === false) {
                            throw new RuntimeException('restore_database_chunk_unreadable');
                        }
                        $this->writePipe($pipes[0], $chunk);
                    }
                } finally {
                    fclose($input);
                }
            }
            fclose($pipes[0]);
            $exit = proc_close($process);
            $process = null;
            if ($exit !== 0) {
                throw new RuntimeException('restore_database_import_failed');
            }
        } finally {
            if (is_resource($process)) {
                if (isset($pipes[0]) && is_resource($pipes[0])) {
                    fclose($pipes[0]);
                }
                proc_terminate($process);
                proc_close($process);
            }
        }
    }

    private function validateTemporaryDatabase(
        string $stage,
        string $database,
        string $role,
        string $password,
    ): void {
        $pdo = new PDO(
            'pgsql:host='.config('database.connections.pgsql.host')
            .';port='.config('database.connections.pgsql.port')
            .';dbname='.$database,
            $role,
            $password,
            [PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION],
        );
        foreach (['users', 'organizations', 'devices', 'migrations'] as $table) {
            $statement = $pdo->prepare('SELECT to_regclass(?)');
            $statement->execute(['public.'.$table]);
            if ($statement->fetchColumn() === null) {
                throw new RuntimeException('restore_database_schema_invalid');
            }
        }
        if ((int) $this->queryValue($pdo, "SELECT COUNT(*) FROM users WHERE role = 'owner'") !== 1) {
            throw new RuntimeException('restore_owner_invariant_invalid');
        }
        $duplicateEmails = (int) $this->queryValue(
            $pdo,
            'SELECT COUNT(*) FROM (SELECT LOWER(email) FROM users GROUP BY LOWER(email) HAVING COUNT(*) > 1) duplicates',
        );
        if ($duplicateEmails !== 0) {
            throw new RuntimeException('restore_email_invariant_invalid');
        }

        $payload = $this->queryValue(
            $pdo,
            'SELECT password FROM credential_profiles WHERE password IS NOT NULL LIMIT 1',
        );
        if (is_string($payload) && $payload !== '') {
            $appKey = trim(File::get($stage.'/secrets/app_key'));
            $key = base64_decode(substr($appKey, 7), true);
            if ($key === false) {
                throw new RuntimeException('restore_app_key_invalid');
            }
            (new Encrypter($key, 'AES-256-CBC'))->decrypt($payload, false);
        }
    }

    /** @return array<string, array<string, mixed>> */
    private function stageDirectories(string $stage, string $uuid): array
    {
        $paths = [];
        try {
            $paths['repository'] = $this->stageMountContents(
                $stage.'/repository',
                (string) config('netkeep.oxidized.git_path'),
                $uuid,
            );
            $paths['models'] = $this->stageDirectory(
                $stage.'/model',
                rtrim((string) config('netkeep.oxidized.config_path'), '/').'/model',
                $uuid,
            );
            $paths['branding'] = $this->stageDirectory(
                $stage.'/branding',
                storage_path('app/public/branding'),
                $uuid,
            );

            return $paths;
        } catch (\Throwable $exception) {
            foreach ($paths as $item) {
                File::deleteDirectory((string) $item['incoming']);
                if ($item['mount']) {
                    File::deleteDirectory((string) $item['previous']);
                }
            }
            throw $exception;
        }
    }

    /** @return array<string, mixed> */
    private function stageMountContents(string $source, string $destination, string $uuid): array
    {
        File::ensureDirectoryExists($destination, 0770, true);
        $incoming = $destination.'/.netkeep-incoming-'.$uuid;
        $previous = $destination.'/.netkeep-previous-'.$uuid;
        File::ensureDirectoryExists($source, 0700, true);
        try {
            if (! File::copyDirectory($source, $incoming)) {
                throw new RuntimeException('restore_directory_staging_failed');
            }
            File::ensureDirectoryExists($previous, 0700, true);
        } catch (\Throwable $exception) {
            File::deleteDirectory($incoming);
            File::deleteDirectory($previous);
            throw $exception;
        }

        return compact('source', 'destination', 'incoming', 'previous') + ['mount' => true];
    }

    /** @return array<string, mixed> */
    private function stageDirectory(string $source, string $destination, string $uuid): array
    {
        File::ensureDirectoryExists($source, 0700, true);
        File::ensureDirectoryExists(dirname($destination), 0770, true);
        $incoming = $destination.'.netkeep-incoming-'.$uuid;
        $previous = $destination.'.netkeep-previous-'.$uuid;
        $hadDestination = is_dir($destination);
        try {
            if (! File::copyDirectory($source, $incoming)) {
                throw new RuntimeException('restore_directory_staging_failed');
            }
        } catch (\Throwable $exception) {
            File::deleteDirectory($incoming);
            throw $exception;
        }

        return compact('source', 'destination', 'incoming', 'previous', 'hadDestination') + ['mount' => false];
    }

    /** @param array<string, array<string, mixed>> $paths */
    private function activateDirectories(array $paths): void
    {
        foreach ($paths as $name => $item) {
            $uid = $name === 'branding' ? 20000 : 30000;
            $this->setOwnership($item['incoming'], $uid, $uid);
            if ($item['mount']) {
                $this->activateMountContents($item);
            } else {
                if (is_dir($item['destination']) && ! rename($item['destination'], $item['previous'])) {
                    throw new RuntimeException('restore_directory_swap_failed');
                }
                if (! rename($item['incoming'], $item['destination'])) {
                    throw new RuntimeException('restore_directory_swap_failed');
                }
            }
        }
    }

    /** @param array<string, mixed> $item */
    private function activateMountContents(array $item): void
    {
        foreach (new \FilesystemIterator($item['destination'], \FilesystemIterator::SKIP_DOTS) as $entry) {
            if (! $entry instanceof \SplFileInfo) {
                continue;
            }
            if (in_array($entry->getFilename(), [basename($item['incoming']), basename($item['previous'])], true)) {
                continue;
            }
            if (! rename($entry->getPathname(), $item['previous'].'/'.$entry->getFilename())) {
                throw new RuntimeException('restore_directory_swap_failed');
            }
        }
        $this->atomicWrite($item['previous'].'.ready', $this->treeDigest($item['previous']), 0600, null);
        foreach (new \FilesystemIterator($item['incoming'], \FilesystemIterator::SKIP_DOTS) as $entry) {
            if (! $entry instanceof \SplFileInfo) {
                continue;
            }
            if (! rename($entry->getPathname(), $item['destination'].'/'.$entry->getFilename())) {
                throw new RuntimeException('restore_directory_swap_failed');
            }
        }
        $this->removePath($item['incoming']);
    }

    private function backupCurrentSecrets(string $uuid): void
    {
        $sources = [
            'app_key' => '/run/netkeep-secrets/app_key',
            'passkey_secret' => '/run/netkeep-secrets/passkey_secret',
            'oxidized_token' => '/run/netkeep-secrets/oxidized_token',
            'app.env' => '/run/netkeep-secrets/app.env',
            'oxidized_config' => rtrim((string) config('netkeep.oxidized.config_path'), '/').'/config',
            'sandbox_config' => rtrim((string) config('netkeep.sandbox.config_path'), '/').'/config',
        ];
        foreach ($sources as $source) {
            if (! is_file($source) || ! is_readable($source)) {
                throw new RuntimeException('restore_secret_backup_unavailable');
            }
        }
        $target = $this->workPath($uuid).'/previous/secrets';
        File::ensureDirectoryExists($target, 0700, true);
        try {
            foreach ($sources as $name => $source) {
                if (! File::copy($source, $target.'/'.$name)) {
                    throw new RuntimeException('restore_secret_backup_unavailable');
                }
            }
        } catch (\Throwable $exception) {
            File::deleteDirectory($target);
            throw $exception;
        }
    }

    private function activateSecrets(string $stage): void
    {
        $appKey = trim(File::get($stage.'/secrets/app_key'));
        $passkey = trim(File::get($stage.'/secrets/passkey_secret'));
        $token = rtrim(strtr(base64_encode(random_bytes(48)), '+/', '-_'), '=');
        $this->atomicWrite('/run/netkeep-secrets/app_key', $appKey."\n", 0640);
        $this->atomicWrite('/run/netkeep-secrets/passkey_secret', $passkey."\n", 0640);
        $this->atomicWrite('/run/netkeep-secrets/oxidized_token', $token."\n", 0640);

        $environment = File::get('/run/netkeep-secrets/app.env');
        $environment = $this->replaceEnvironment($environment, 'APP_KEY', $appKey);
        $environment = $this->replaceEnvironment($environment, 'PASSKEYS_USER_HANDLE_SECRET', $passkey);
        $environment = $this->replaceEnvironment($environment, 'OXIDIZED_INTERNAL_TOKEN', $token);
        $this->atomicWrite('/run/netkeep-secrets/app.env', $environment, 0640);
        foreach ([
            rtrim((string) config('netkeep.oxidized.config_path'), '/').'/config',
            rtrim((string) config('netkeep.sandbox.config_path'), '/').'/config',
        ] as $path) {
            $configuration = File::get($path);
            $configuration = preg_replace(
                "/(X-NetKeep-Token:\\s*)'[^']*'/",
                "$1'{$token}'",
                $configuration,
            );
            if (! is_string($configuration)) {
                throw new RuntimeException('restore_token_rotation_failed');
            }
            $this->atomicWrite($path, $configuration, 0640, 30000);
        }
    }

    private function swapDatabase(string $current, string $temporary, string $uuid): string
    {
        $rollback = 'netkeep_previous_'.substr(str_replace('-', '', $uuid), 0, 16);
        DB::disconnect();
        $originalRenamed = false;
        $replacementRenamed = false;
        try {
            $this->blockConnections([$current, $temporary]);
            $this->adminSql(
                'ALTER DATABASE '.$this->identifier($current).' RENAME TO '.$this->identifier($rollback).';',
            );
            $originalRenamed = true;
            $this->adminSql(
                'ALTER DATABASE '.$this->identifier($temporary).' RENAME TO '.$this->identifier($current).';',
            );
            $replacementRenamed = true;
            $this->allowConnections($current);
        } catch (\Throwable $exception) {
            try {
                if ($replacementRenamed) {
                    $this->blockConnections([$current]);
                    $this->adminSql(
                        'ALTER DATABASE '.$this->identifier($current).' RENAME TO '.$this->identifier($temporary).';',
                    );
                }
                if ($originalRenamed) {
                    $this->adminSql(
                        'ALTER DATABASE '.$this->identifier($rollback).' RENAME TO '.$this->identifier($current).';',
                    );
                }
                $this->allowConnections($current);
            } catch (\Throwable $recoveryException) {
                throw new RuntimeException('restore_database_swap_recovery_failed', previous: $recoveryException);
            }
            throw $exception;
        }

        return $rollback;
    }

    /** @param array<string, mixed> $state */
    private function rollbackState(string $uuid, array $state): void
    {
        $state['status'] = 'rolling_back';
        $this->writeState($uuid, $state);
        $this->restoreDatabase($uuid, $state);
        $this->restoreDirectories((array) ($state['previous_paths'] ?? []));
        if (filled($state['rollback_database'] ?? null)) {
            $this->restoreSecrets($uuid);
        }
        if (filled($state['stage'] ?? null)) {
            $this->removePath((string) $state['stage']);
        }
        $this->finish($uuid, $state, 'rolled_back');
    }

    /** @param array<string, mixed> $state */
    private function restoreDatabase(string $uuid, array $state): void
    {
        $rollback = (string) ($state['rollback_database'] ?? '');
        $temporary = (string) ($state['temporary_database'] ?? '');
        $current = (string) $state['current_database'];
        if ($rollback !== '' && $rollback !== 'netkeep_previous_'.substr(str_replace('-', '', $uuid), 0, 16)) {
            throw new RuntimeException('restore_operation_invalid');
        }
        if ($temporary !== '' && $temporary !== 'netkeep_restore_'.substr(str_replace('-', '', $uuid), 0, 16)) {
            throw new RuntimeException('restore_operation_invalid');
        }
        $rollbackExists = $rollback !== '' && $this->databaseExists($rollback);
        $temporaryExists = $temporary !== '' && $this->databaseExists($temporary);
        $currentExists = $this->databaseExists($current);
        if ($rollbackExists && $temporaryExists && $currentExists) {
            throw new RuntimeException('restore_database_state_ambiguous');
        }
        if ($rollbackExists) {
            $failed = 'netkeep_failed_'.substr(str_replace('-', '', $uuid), 0, 16);
            DB::disconnect();
            $this->blockConnections($currentExists ? [$current, $rollback] : [$rollback]);
            if ($currentExists) {
                $this->adminSql(
                    'ALTER DATABASE '.$this->identifier($current).' RENAME TO '
                    .$this->identifier($failed).';',
                );
            }
            $this->adminSql(
                'ALTER DATABASE '.$this->identifier($rollback).' RENAME TO '
                .$this->identifier($current).';',
            );
            $this->allowConnections($current);
            if ($currentExists) {
                $this->dropDatabase($failed);
            }
        } elseif ($currentExists) {
            $this->allowConnections($current);
        } else {
            throw new RuntimeException('restore_database_state_ambiguous');
        }
        if ($temporaryExists) {
            $this->dropDatabase($temporary);
        }
    }

    private function databaseExists(string $database): bool
    {
        $process = $this->adminDatabaseProcess('postgres', [
            '--tuples-only',
            '--command=SELECT 1 FROM pg_database WHERE datname = \''.str_replace("'", "''", $database).'\';',
        ]);
        $process->mustRun();

        return trim($process->getOutput()) === '1';
    }

    /** @param array<string, array<string, mixed>> $paths */
    private function restoreDirectories(array $paths): void
    {
        foreach ($paths as $item) {
            if ($item['mount']) {
                $this->restoreMountContents($item);
            } else {
                if (is_dir($item['previous'])) {
                    $this->removePath($item['destination']);
                    $this->moveForRollback($item['previous'], $item['destination']);
                } elseif (! ($item['hadDestination'] ?? false) && ! is_dir($item['incoming'])) {
                    $this->removePath($item['destination']);
                }
                $this->removePath($item['incoming']);
            }
        }
    }

    /** @param array<string, mixed> $item */
    private function restoreMountContents(array $item): void
    {
        $previous = $item['previous'];
        $destination = $item['destination'];
        $ready = $previous.'.ready';
        $restoring = $previous.'.restoring';
        $displaced = $previous.'.displaced';
        $reserved = [$previous, $item['incoming'], $ready, $restoring, $displaced];

        if (is_file($ready)) {
            if (! is_dir($previous) || is_file($restoring)) {
                throw new RuntimeException('restore_directory_state_ambiguous');
            }
            File::ensureDirectoryExists($displaced, 0700, true);
            foreach (new \FilesystemIterator($destination) as $entry) {
                if ($entry instanceof \SplFileInfo && ! in_array($entry->getPathname(), $reserved, true)) {
                    $this->moveForRollback($entry->getPathname(), $displaced.'/'.$entry->getFilename());
                }
            }
            // A retry after this atomic transition must never clear the destination again.
            $this->moveForRollback($ready, $restoring);
        }

        if (is_dir($previous)) {
            foreach (new \FilesystemIterator($previous) as $entry) {
                if ($entry instanceof \SplFileInfo) {
                    $this->moveForRollback($entry->getPathname(), $destination.'/'.$entry->getFilename());
                }
            }
        }
        if (is_file($restoring)) {
            $digest = File::get($restoring);
            // Older markers lack a digest. Keep displaced files for manual recovery.
            if ($digest !== 'ready') {
                if (! hash_equals($digest, $this->treeDigest($destination, $reserved))) {
                    throw new RuntimeException('restore_directory_checksum_mismatch');
                }
                $this->removePath($displaced);
            }
        }
        $this->removePath($item['incoming']);
        if (is_dir($previous) && ! rmdir($previous)) {
            throw new RuntimeException('restore_directory_rollback_failed');
        }
        $this->removePath($restoring);
    }

    private function moveForRollback(string $from, string $to): void
    {
        if (file_exists($to) || is_link($to) || ! File::move($from, $to)) {
            throw new RuntimeException('restore_directory_rollback_failed');
        }
    }

    private function removePath(string $path): void
    {
        if (is_link($path) || is_file($path)) {
            File::delete($path);
        } elseif (is_dir($path)) {
            File::deleteDirectory($path);
        }
        clearstatcache(true, $path);
        if (file_exists($path) || is_link($path)) {
            throw new RuntimeException('restore_cleanup_failed');
        }
    }

    /** @param list<string> $excluded */
    private function treeDigest(string $directory, array $excluded = []): string
    {
        $names = scandir($directory);
        if ($names === false) {
            throw new RuntimeException('restore_directory_unreadable');
        }
        $hash = hash_init('sha256');
        foreach ($names as $name) {
            $path = $directory.'/'.$name;
            if ($name === '.' || $name === '..' || in_array($path, $excluded, true)) {
                continue;
            }
            if (is_link($path)) {
                $type = 'link';
                $digest = readlink($path);
            } elseif (is_dir($path)) {
                $type = 'dir';
                $digest = $this->treeDigest($path);
            } else {
                $type = 'file';
                $digest = is_file($path) ? hash_file('sha256', $path) : false;
            }
            if ($digest === false) {
                throw new RuntimeException('restore_directory_unreadable');
            }
            hash_update($hash, $type."\0".$name."\0".$digest."\0");
        }

        return hash_final($hash);
    }

    private function restoreSecrets(string $uuid): void
    {
        $source = $this->workPath($uuid).'/previous/secrets';
        if (! is_dir($source)) {
            throw new RuntimeException('restore_secret_backup_unavailable');
        }
        foreach (['app_key', 'passkey_secret', 'oxidized_token', 'app.env'] as $name) {
            $this->atomicWrite('/run/netkeep-secrets/'.$name, File::get($source.'/'.$name), 0640);
        }
        $this->atomicWrite(
            rtrim((string) config('netkeep.oxidized.config_path'), '/').'/config',
            File::get($source.'/oxidized_config'),
            0640,
            30000,
        );
        $this->atomicWrite(
            rtrim((string) config('netkeep.sandbox.config_path'), '/').'/config',
            File::get($source.'/sandbox_config'),
            0640,
            30000,
        );
    }

    private function assertCurrentHealth(string $database): void
    {
        $process = $this->databaseProcess($database, [
            '--tuples-only',
            '--command=SELECT COUNT(*) FROM users WHERE role = \'owner\';',
        ]);
        $process->mustRun();
        if (trim($process->getOutput()) !== '1') {
            throw new RuntimeException('restore_health_check_failed');
        }
        if (
            ! is_dir((string) config('netkeep.oxidized.git_path').'/.git')
            || ! is_file((string) config('netkeep.app_key_path'))
            || ! is_file((string) config('netkeep.passkey_secret_path'))
        ) {
            throw new RuntimeException('restore_health_check_failed');
        }
    }

    /** @param \Closure(array<string, mixed>): void $action */
    private function exclusive(string $uuid, \Closure $action): void
    {
        // This lock must survive swapping the database that backs the cache.
        $directory = dirname($this->workPath($uuid));
        if (! is_dir($directory)) {
            throw new RuntimeException('restore_state_missing');
        }
        $lock = fopen($directory.'/.restore.lock', 'c');
        if ($lock === false) {
            throw new RuntimeException('restore_lock_failed');
        }
        try {
            if (! flock($lock, LOCK_EX | LOCK_NB)) {
                throw new RuntimeException('restore_in_progress');
            }
            foreach ([$this->maintenanceMarker(), $this->drainMarker()] as $marker) {
                if (is_file($marker) && File::get($marker) !== $uuid) {
                    throw new RuntimeException('restore_in_progress');
                }
            }
            $action($this->readState($uuid));
        } finally {
            fclose($lock);
        }
    }

    private function drainAndPause(string $uuid): void
    {
        $maintenance = app(MaintenanceMode::class);
        if ($maintenance->active()) {
            throw new RuntimeException('restore_maintenance_already_active');
        }
        $this->atomicWrite($this->drainMarker(), $uuid, 0600, null);
        $deadline = hrtime(true) + 1_000_000_000 * (int) config('netkeep.restore_quiescence_timeout', 300);
        do {
            if (! is_file($this->maintenanceMarker())) {
                Cache::lock('netkeep:collection-orchestrator', 55)->get(function () use ($maintenance, $uuid): void {
                    if (! $this->isQuiescent()) {
                        return;
                    }
                    if ($maintenance->active()) {
                        throw new RuntimeException('restore_maintenance_already_active');
                    }
                    $this->atomicWrite($this->maintenanceMarker(), $uuid, 0600, null);
                    $maintenance->activate(['status' => 503, 'retry' => 60, 'netkeep_restore' => $uuid]);
                    $this->assertMaintenance($uuid);
                });
            }
            if (is_file($this->maintenanceMarker()) && $this->isQuiescent()) {
                $this->assertMaintenance($uuid);

                return;
            }
            if (hrtime(true) >= $deadline) {
                throw new RuntimeException('restore_quiescence_timeout');
            }
            sleep(1);
        } while (true);
    }

    private function isQuiescent(): bool
    {
        return ! DB::table('collection_runs')->whereIn('status', ['dispatched', 'running'])->exists()
            && ! DB::table('jobs')->whereNotNull('reserved_at')->exists()
            && Cache::lock(InventorySynchronizer::LOCK_NAME, 30)->get(static fn (): bool => true) === true;
    }

    private function assertMaintenance(string $uuid): void
    {
        $maintenance = app(MaintenanceMode::class);
        if (! is_file($this->maintenanceMarker()) || File::get($this->maintenanceMarker()) !== $uuid
            || ! $maintenance->active() || ($maintenance->data()['netkeep_restore'] ?? null) !== $uuid) {
            throw new RuntimeException('restore_maintenance_not_owned');
        }
    }

    private function releaseMaintenance(string $uuid): void
    {
        $maintenance = app(MaintenanceMode::class);
        if ($maintenance->active() && ($maintenance->data()['netkeep_restore'] ?? null) === $uuid) {
            $maintenance->deactivate();
            if ($maintenance->active()) {
                throw new RuntimeException('restore_maintenance_release_failed');
            }
        }

        foreach ([$this->drainMarker(), $this->maintenanceMarker()] as $marker) {
            if (is_file($marker) && File::get($marker) === $uuid) {
                $this->removePath($marker);
            }
        }
    }

    private function adminSql(string $sql): void
    {
        $process = $this->adminDatabaseProcess('postgres', ['--command='.$sql]);
        $process->setTimeout(300);
        $process->mustRun();
    }

    /** @param list<string> $arguments */
    private function databaseProcess(string $database, array $arguments): Process
    {
        $process = new Process([
            'psql',
            '--host='.config('database.connections.pgsql.host'),
            '--port='.config('database.connections.pgsql.port'),
            '--username='.config('database.connections.pgsql.username'),
            '--dbname='.$database,
            '--set=ON_ERROR_STOP=1',
            ...$arguments,
        ]);
        $process->setEnv(['PGPASSWORD' => (string) config('database.connections.pgsql.password')]);

        return $process;
    }

    /** @param list<string> $arguments */
    private function adminDatabaseProcess(string $database, array $arguments): Process
    {
        $process = new Process([
            'psql',
            '--host='.config('database.connections.pgsql.host'),
            '--port='.config('database.connections.pgsql.port'),
            '--username='.config('netkeep.database_admin.username'),
            '--dbname='.$database,
            '--set=ON_ERROR_STOP=1',
            ...$arguments,
        ]);
        $process->setEnv([
            'PGPASSWORD' => trim(File::get((string) config('netkeep.database_admin.password_path'))),
        ]);

        return $process;
    }

    private function dropDatabase(string $database): void
    {
        $this->adminSql(
            "SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = '"
            .str_replace("'", "''", $database)."' AND pid <> pg_backend_pid();",
        );
        $this->adminSql('DROP DATABASE IF EXISTS '.$this->identifier($database).';');
    }

    private function allowConnections(string $database): void
    {
        $this->adminSql(
            'ALTER DATABASE '.$this->identifier($database).' WITH ALLOW_CONNECTIONS true;',
        );
    }

    /** @param list<string> $databases */
    private function blockConnections(array $databases): void
    {
        foreach ($databases as $database) {
            $this->adminSql(
                'ALTER DATABASE '.$this->identifier($database).' WITH ALLOW_CONNECTIONS false;',
            );
        }
        $names = implode(',', array_map(
            fn (string $database): string => "'".str_replace("'", "''", $database)."'",
            $databases,
        ));
        $this->adminSql(
            'SELECT pg_terminate_backend(pid) FROM pg_stat_activity '
            ."WHERE datname IN ({$names}) AND pid <> pg_backend_pid();",
        );
    }

    private function identifier(string $value): string
    {
        if (! preg_match('/^[a-zA-Z_][a-zA-Z0-9_]{0,62}$/', $value)) {
            throw new RuntimeException('restore_database_identifier_invalid');
        }

        return '"'.$value.'"';
    }

    /** @param resource $pipe */
    private function writePipe($pipe, string $content): void
    {
        $offset = 0;
        while ($offset < strlen($content)) {
            $written = fwrite($pipe, substr($content, $offset));
            if ($written === false || $written === 0) {
                throw new RuntimeException('restore_database_pipe_failed');
            }
            $offset += $written;
        }
    }

    private function setOwnership(string $path, int $uid, int $gid): void
    {
        if (! file_exists($path)) {
            return;
        }
        chown($path, $uid);
        chgrp($path, $gid);
        if (! is_dir($path)) {
            return;
        }
        foreach (new \RecursiveIteratorIterator(
            new \RecursiveDirectoryIterator($path, \RecursiveDirectoryIterator::SKIP_DOTS),
            \RecursiveIteratorIterator::SELF_FIRST,
        ) as $entry) {
            chown($entry->getPathname(), $uid);
            chgrp($entry->getPathname(), $gid);
        }
    }

    private function atomicWrite(string $target, string $content, int $mode, ?int $uid = 0): void
    {
        $temporary = $target.'.'.bin2hex(random_bytes(8)).'.partial';
        $stream = fopen($temporary, 'xb');
        if ($stream === false) {
            throw new RuntimeException('restore_atomic_write_failed');
        }
        try {
            if (! chmod($temporary, $mode)
                || ($uid !== null && (! chown($temporary, $uid) || ! chgrp($temporary, $uid === 30000 ? 30000 : 20000)))
                || fwrite($stream, $content) !== strlen($content)
                || ! fsync($stream)
                || ! rename($temporary, $target)) {
                throw new RuntimeException('restore_atomic_write_failed');
            }
        } finally {
            fclose($stream);
            File::delete($temporary);
        }
    }

    private function replaceEnvironment(string $environment, string $key, string $value): string
    {
        $line = $key.'='.$value;
        $updated = preg_replace('/^'.preg_quote($key, '/').'=[^\r\n]*$/m', $line, $environment, 1, $count);
        if (! is_string($updated)) {
            throw new RuntimeException('restore_environment_update_failed');
        }

        return $count === 1 ? $updated : rtrim($updated)."\n{$line}\n";
    }

    private function allowedArchivePath(string $archive): string
    {
        $path = realpath($archive);
        if ($path === false || ! is_file($path)) {
            throw new RuntimeException('restore_archive_missing');
        }
        foreach ([(string) config('netkeep.restore_inbox'), (string) config('netkeep.backup_path')] as $root) {
            $resolved = realpath($root);
            if ($resolved !== false && str_starts_with($path, rtrim($resolved, '/').'/')) {
                return $path;
            }
        }

        throw new RuntimeException('restore_archive_location_rejected');
    }

    private function workPath(string $uuid): string
    {
        if (! preg_match('/^[0-9a-f-]{36}$/i', $uuid)) {
            throw new RuntimeException('restore_operation_invalid');
        }

        return rtrim((string) config('netkeep.restore_inbox'), '/').'/.operations/'.$uuid;
    }

    private function statePath(string $uuid): string
    {
        return $this->workPath($uuid).'/state.json';
    }

    /** @param array<string, mixed> $state */
    private function writeState(string $uuid, array $state): void
    {
        File::ensureDirectoryExists($this->workPath($uuid), 0700, true);
        $this->atomicWrite($this->statePath($uuid), json_encode($state, JSON_PRETTY_PRINT | JSON_THROW_ON_ERROR), 0600, null);
    }

    /** @return array<string, mixed> */
    private function readState(string $uuid): array
    {
        $path = $this->statePath($uuid);
        if (! is_file($path)) {
            throw new RuntimeException('restore_state_missing');
        }
        $state = json_decode(File::get($path), true, flags: JSON_THROW_ON_ERROR);
        if (! is_array($state) || ($state['operation_uuid'] ?? null) !== $uuid || ! is_string($state['status'] ?? null)) {
            throw new RuntimeException('restore_state_invalid');
        }

        return $state;
    }

    private function maintenanceMarker(): string
    {
        return rtrim((string) config('netkeep.restore_inbox'), '/').'/.maintenance';
    }

    private function drainMarker(): string
    {
        return rtrim((string) config('netkeep.restore_inbox'), '/').'/.draining';
    }

    private function queryValue(PDO $pdo, string $sql): mixed
    {
        $statement = $pdo->query($sql);
        if ($statement === false) {
            throw new RuntimeException('restore_database_query_failed');
        }

        return $statement->fetchColumn();
    }
}
