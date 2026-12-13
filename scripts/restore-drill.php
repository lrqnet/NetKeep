<?php

use App\Services\RestoreCoordinator;
use Illuminate\Contracts\Console\Kernel;
use Symfony\Component\Process\Process;

function netkeepDrillIsIsolated(array|false $interfaces): bool
{
    if (($interfaces['lo']['up'] ?? null) !== true) {
        return false;
    }
    $loopback = false;
    foreach ($interfaces as $name => $info) {
        // Linux can expose dormant fallback tunnels even in Docker's "none" network.
        if ($name !== 'lo' && (($info['up'] ?? null) !== false
            || ! in_array($name, ['tunl0', 'gre0', 'gretap0', 'erspan0', 'ip_vti0', 'ip6_vti0', 'sit0', 'ip6tnl0', 'ip6gre0'], true))) {
            return false;
        }
        foreach ($info['unicast'] ?? [] as $record) {
            if (! isset($record['address'])) {
                continue;
            }
            if ($name !== 'lo' || ! in_array($record['address'], ['127.0.0.1', '::1'], true)) {
                return false;
            }
            $loopback = $loopback || $record['address'] === '127.0.0.1';
        }
    }

    return $loopback;
}

if (realpath($_SERVER['SCRIPT_FILENAME'] ?? '') !== __FILE__) {
    return;
}

// This entry point is mounted only by the isolated runner. Never load installation secrets.
if (PHP_SAPI !== 'cli' || getenv('NETKEEP_DISPOSABLE_DRILL') !== '1' || ! is_file('/.dockerenv')
    || is_file('/run/netkeep-secrets/app.env') || is_file('/app/.env')
    || ! netkeepDrillIsIsolated(net_get_interfaces())) {
    exit(1);
}

umask(0077);
$result = ['database_ok' => false, 'git_ok' => false, 'created_at' => null];
try {
    $input = json_decode((string) stream_get_contents(STDIN, 131072), true, 4, JSON_THROW_ON_ERROR);
    $material = base64_decode($input['material'], true);
    if (! is_string($material) || $material === '' || ! preg_match('/^[a-f0-9]{64}$/D', $input['admin'])) {
        exit(1);
    }
    if (file_put_contents('/tmp/admin', $input['admin']) !== 64) {
        exit(1);
    }
    $identity = null;
    if ($input['mode'] === 'identity') {
        $identity = '/tmp/identity';
        if (file_put_contents($identity, $material) !== strlen($material)) {
            exit(1);
        }
    }

    $_ENV['APP_KEY'] = 'base64:'.base64_encode(random_bytes(32));
    require '/app/vendor/autoload.php';
    $app = require '/app/bootstrap/app.php';
    $kernel = $app->make(Kernel::class);
    $kernel->bootstrap();
    config([
        'database.default' => 'pgsql',
        'database.connections.pgsql.url' => null,
        'database.connections.pgsql.host' => '127.0.0.1',
        'database.connections.pgsql.port' => '5432',
        'database.connections.pgsql.database' => 'netkeep_drill',
        'database.connections.pgsql.username' => 'netkeep_drill_admin',
        'database.connections.pgsql.password' => $input['admin'],
        'netkeep.database_admin.username' => 'netkeep_drill_admin',
        'netkeep.database_admin.password_path' => '/tmp/admin',
        'netkeep.restore_inbox' => '/tmp/restore',
        'netkeep.backup_path' => '/var/lib/netkeep/backups',
    ]);
    unset($input);
    if ($kernel->call('migrate', ['--force' => true]) !== 0) {
        exit(1);
    }
    $operation = app(RestoreCoordinator::class)->prepare(
        '/var/lib/netkeep/backups/input',
        $identity === null ? trim($material) : null,
        $identity,
    );
    sodium_memzero($material);
    $result['database_ok'] = true;
    $stage = '/tmp/restore/.operations/'.$operation->uuid.'/stage';
    $manifest = json_decode(file_get_contents($stage.'/manifest.json'), true, flags: JSON_THROW_ON_ERROR);
    $timestamp = $manifest['created_at'] ?? null;
    if (is_string($timestamp) && preg_match('/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:Z|[+-]\d\d:\d\d)$/D', $timestamp)) {
        $result['created_at'] = (new DateTimeImmutable($timestamp))->getTimestamp();
    }

    $repository = $stage.'/repository/.git';
    if (is_dir($repository) && ! file_exists($repository.'/objects/info/alternates')) {
        $git = new Process(['git', '--no-replace-objects', '--git-dir='.$repository, 'fsck', '--full', '--strict']);
        $git->setEnv(['GIT_CONFIG_NOSYSTEM' => '1', 'GIT_CONFIG_GLOBAL' => '/dev/null', 'GIT_ALLOW_PROTOCOL' => '']);
        $git->setTimeout(1800);
        $git->disableOutput();
        $result['git_ok'] = $git->run() === 0;
    }
} catch (Throwable) {
    // Never include exception messages or process output in the report.
}

echo json_encode($result, JSON_THROW_ON_ERROR);
