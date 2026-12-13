<?php

use App\Enums\DeviceStatus;
use App\Models\BackupArchive;
use App\Models\BackupDestination;
use App\Models\Device;
use App\Models\Organization;
use App\Models\Site;
use App\Models\UpdateOperation;
use App\Models\User;
use App\Services\BackupCrypto;
use App\Services\FullBackupService;
use App\Services\GitHistory;
use App\Services\GitProcessFactory;
use App\Services\ReleaseDiscoveryService;
use App\Services\UpdaterHeartbeatService;
use Illuminate\Contracts\Console\Kernel;
use Illuminate\Support\Facades\File;

// Invoked inside the disposable app via php -r. Never pass secrets in arguments.
if (getenv('NETKEEP_DISPOSABLE_REHEARSAL') !== 'yes' || ! in_array($argv[1] ?? '', ['seed', 'export', 'verify'], true)) {
    exit(2);
}
require '/app/vendor/autoload.php';
$app = require '/app/bootstrap/app.php';
$app->make(Kernel::class)->bootstrap();
[$mode, $source, $target] = array_slice($argv, 1);
$check = static function (bool $valid, string $reason): void {
    if (! $valid) {
        throw new RuntimeException($reason);
    }
};
$check(ltrim((string) config('netkeep.version'), 'v') === ($mode === 'verify' ? $target : $source), 'wrong_version');
$email = 'owner@update.test';
$uuid = '6f4667e7-617b-478c-99ba-26449d710b6c';
$repository = (string) config('netkeep.oxidized.git_path');
$path = 'default/'.$uuid;
$configs = ["hostname rehearsal-a\n", "hostname rehearsal-b\n"];
$git = static fn (array $args): string => trim(app(GitProcessFactory::class)
    ->make($repository, ['-c', 'core.hooksPath=/dev/null', ...$args])->mustRun()->getOutput());

if ($mode === 'seed') {
    $check(! User::query()->exists() && ! Device::query()->exists() && ! UpdateOperation::query()->exists(), 'not_empty');
    $login = trim((string) fgets(STDIN));
    $password = trim((string) fgets(STDIN));
    $check(strlen($login) === 58 && strlen($password) === 64, 'invalid_fixture');
    $org = Organization::query()->firstOrNew();
    $org->fill(['slug' => 'update-lab', 'name' => 'Lab', 'timezone' => 'UTC', 'locale' => 'en',
        'setup_completed_at' => now(), 'settings' => ['probe' => 'synthetic']])->saveOrFail();
    User::forceCreate(['name' => 'Fixture owner', 'role' => 'owner', 'email' => $email,
        'email_verified_at' => now(), 'password' => $login, 'is_active' => true, 'locale' => 'en']);
    $site = Site::query()->create(['name' => 'Panel rehearsal']);
    $device = Device::query()->create([
        'uuid' => $uuid, 'site_id' => $site->id, 'name' => 'router-seed', 'ip_address' => '192.0.2.19',
        'oxidized_model' => 'ios', 'enabled' => false, 'status' => DeviceStatus::Disabled,
    ]);
    File::ensureDirectoryExists($repository.'/default', 0770);
    foreach ($configs as $index => $config) {
        $check(file_put_contents($repository.'/'.$path, $config) === strlen($config), 'write_failed');
        $git(['add', '--', $path]);
        $git(['commit', '-m', 'Synthetic configuration '.($index + 1), '--', $path]);
        $device->backupRuns()->create([
            'status' => 'success', 'changed' => true, 'started_at' => now(), 'finished_at' => now(),
            'git_commit' => $git(['rev-parse', 'HEAD']),
        ]);
    }
    $destination = BackupDestination::query()->create([
        'name' => 'Panel rehearsal', 'type' => 'local', 'enabled' => false,
        'config' => ['encryption_mode' => 'password', 'password' => $password],
    ]);
    app(FullBackupService::class)->create($destination);
}

$verifyArchive = static function (BackupArchive $archive, bool $system) use ($check): string {
    $destination = $archive->destination;
    $file = rtrim((string) config('netkeep.backup_path'), '/').'/'.$archive->path;
    $check($destination->type === 'local' && $destination->is_system === $system &&
        $archive->status === 'completed' && $archive->encryption_mode === 'password' &&
        is_file($file) && ! is_link($file) && filesize($file) === (int) $archive->size &&
        hash_file('sha256', $file) === $archive->checksum, 'invalid_archive');
    $bytes = 0;
    app(BackupCrypto::class)->decryptStream($file, $destination->config['password'], static function (string $data) use (&$bytes): void {
        $bytes += strlen($data);
    });
    $check($bytes > 0, 'empty_archive');

    return $file;
};
$destination = BackupDestination::query()->where('name', 'Panel rehearsal')->sole();
$archive = BackupArchive::query()->where('backup_destination_id', $destination->id)->sole();
$file = $verifyArchive($archive, false);
if ($mode === 'export') {
    $check(readfile($file) === (int) $archive->size, 'export_failed');
    exit(0);
}

$check(Organization::query()->sole()->settings['probe'] === 'synthetic', 'organization_mismatch');
$owner = User::query()->sole();
$check($owner->email === $email && $owner->is_active, 'owner_mismatch');
$device = Device::query()->where('uuid', $uuid)->sole();
$check($device->site?->name === 'Panel rehearsal' && ! $device->enabled && $device->status === DeviceStatus::Disabled, 'device_mismatch');
$git(['fsck', '--full', '--strict']);
$history = app(GitHistory::class);
$commits = $device->backupRuns()->orderBy('id')->pluck('git_commit')->all();
$check(count(array_unique($commits)) === 2 && array_column(array_reverse($history->versions($device)), 'hash') === $commits, 'history_mismatch');
foreach ($configs as $index => $config) {
    $check($history->content($device, $commits[$index]) === $config, 'content_mismatch');
}
if ($mode === 'verify') {
    $operation = UpdateOperation::query()->sole();
    $check($operation->status->value === 'succeeded' && $operation->trigger->value === 'manual' &&
        $operation->from_version === $source && $operation->to_version === $target &&
        $operation->requested_by === $owner->id && $operation->snapshot !== null, 'wrong_operation');
    $verifyArchive($operation->snapshot, true);
    $release = app(ReleaseDiscoveryService::class)->check(true);
    $check($release->status === 'up_to_date' && $release->available_version === null && ! $release->manual_eligible, 'release_still_available');
    $device->name = 'router-verified';
    $device->saveOrFail();
    $check($device->refresh()->name === 'router-verified' && $history->content($device) === $configs[1], 'post_upgrade_write_failed');
    $check(app(UpdaterHeartbeatService::class)->status()['online'], 'updater_offline');
}
echo $archive->checksum;
