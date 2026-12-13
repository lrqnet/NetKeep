import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { resolve } from 'node:path';
import { expect, test } from '@playwright/test';
import { exerciseUpdateFeedback } from './support/update-feedback';

const project = process.env.NETKEEP_E2E_PROJECT ?? 'netkeep-e2e';
const root = resolve(import.meta.dirname, '../..');
const composeFiles = [
    '--file',
    'compose.yaml',
    '--file',
    'compose.dev.yaml',
    '--file',
    'compose.e2e.yaml',
];

test('reauthenticates once and preserves update feedback across navigation and restart', async ({
    page,
    request,
}) => {
    test.setTimeout(240_000);
    const instance = randomUUID();
    appPhp(`
        if (getenv("NETKEEP_INTEGRATION_TESTS") !== "true") {
            exit(1);
        }
        require "vendor/autoload.php";
        $app = require "bootstrap/app.php";
        $app->make(Illuminate\\Contracts\\Console\\Kernel::class)->bootstrap();
        if (Illuminate\\Support\\Facades\\DB::table("jobs")->where("payload", "like", "%PrepareUpdateOperation%")->exists()
            || App\\Models\\UpdateOperation::query()->whereNull("acknowledged_at")->exists()) {
            throw new RuntimeException("Update fixture is not isolated.");
        }
    `);
    compose('stop', 'backup-worker');

    try {
        appPhp(`
        require "vendor/autoload.php";
        $app = require "bootstrap/app.php";
        $app->make(Illuminate\\Contracts\\Console\\Kernel::class)->bootstrap();
        $organization = App\\Models\\Organization::query()->firstOrFail();
        App\\Models\\UpdateReleaseState::query()->updateOrCreate(
            ["organization_id" => $organization->id],
            [
                "status" => "available",
                "available_version" => "1.0.6",
                "compatibility" => "same_major",
                "assets" => [
                    "compose.yaml" => [
                        "url" => "https://github.com/lrqnet/NetKeep/releases/download/v1.0.6/compose.yaml",
                        "size" => 1,
                    ],
                    "update-manifest.json" => [
                        "url" => "https://github.com/lrqnet/NetKeep/releases/download/v1.0.6/update-manifest.json",
                        "size" => 1,
                    ],
                    "update-manifest.sigstore.json" => [
                        "url" => "https://github.com/lrqnet/NetKeep/releases/download/v1.0.6/update-manifest.sigstore.json",
                        "size" => 1,
                    ],
                ],
                "manual_eligible" => true,
                "automatic_eligible" => false,
                "rollback_safe" => true,
                "requires_host_steps" => false,
                "estimated_downtime_seconds" => 300,
                "last_attempt_at" => now(),
                "last_success_at" => now(),
            ],
        );
        // The browser stack intentionally runs without the Docker socket or an updater.
        $path = app(App\\Services\\UpdateExchangeService::class)->path()."/heartbeat.json";
        $heartbeat = json_encode(["checked_at" => now()->toRfc3339String(), "instance" => "${instance}"], JSON_THROW_ON_ERROR);
        $file = fopen($path, "xb");
        if (!$file || fwrite($file, $heartbeat) !== strlen($heartbeat) || !fclose($file)) {
            throw new RuntimeException("Could not create the isolated updater heartbeat.");
        }
    `);

        await exerciseUpdateFeedback(page, {
            expectedStatuses: [302, 303],
            restart: async () => {
                compose('restart', 'app');
                await expect
                    .poll(
                        async () => {
                            try {
                                return (await request.get('/up')).status();
                            } catch {
                                return 0;
                            }
                        },
                        { timeout: 120_000 },
                    )
                    .toBe(200);
            },
            complete: () => {
                appPhp(`
                    require "vendor/autoload.php";
                    $app = require "bootstrap/app.php";
                    $app->make(Illuminate\\Contracts\\Console\\Kernel::class)->bootstrap();
                    $operation = App\\Models\\UpdateOperation::query()
                        ->where("to_version", "1.0.6")
                        ->where("status", "queued")
                        ->sole();
                    $jobs = Illuminate\\Support\\Facades\\DB::table("jobs")
                        ->where("queue", "backups")
                        ->where("payload", "like", "%PrepareUpdateOperation%")
                        ->whereNull("reserved_at")
                        ->count();
                    if ($jobs !== 1) {
                        throw new RuntimeException("Expected one pending update job.");
                    }
                    $operation->update([
                        "status" => "succeeded",
                        "completed_at" => now(),
                        "last_progress_at" => now(),
                    ]);
                `);
            },
        });
    } finally {
        appPhp(`
            require "vendor/autoload.php";
            $app = require "bootstrap/app.php";
            $app->make(Illuminate\\Contracts\\Console\\Kernel::class)->bootstrap();
            $path = app(App\\Services\\UpdateExchangeService::class)->path()."/heartbeat.json";
            if (is_file($path) && (json_decode(file_get_contents($path), true)["instance"] ?? null) === "${instance}") {
                unlink($path);
            }
            Illuminate\\Support\\Facades\\DB::table("jobs")
                ->where("queue", "backups")
                ->where("payload", "like", "%PrepareUpdateOperation%")
                ->delete();
            App\\Models\\UpdateOperation::query()
                ->where("to_version", "1.0.6")
                ->whereNull("acknowledged_at")
                ->update(["status" => "failed", "acknowledged_at" => now()]);
        `);
        compose('start', 'backup-worker');
    }
});

function compose(...args: string[]): void {
    execFileSync(
        'docker',
        ['compose', '--project-name', project, ...composeFiles, ...args],
        {
            cwd: root,
            stdio: 'pipe',
        },
    );
}

function appPhp(code: string): void {
    compose('exec', '--no-TTY', 'app', 'php', '-r', code);
}
