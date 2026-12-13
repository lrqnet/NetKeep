<?php

namespace Tests;

use App\Models\Organization;
use App\Services\DnsResolver;
use App\Services\NetworkTargetGuard;
use App\Services\OutboundUrlGuard;
use Illuminate\Filesystem\Filesystem;
use Illuminate\Foundation\Testing\TestCase as BaseTestCase;
use Illuminate\Support\Facades\Http;
use Laravel\Fortify\Features;

abstract class TestCase extends BaseTestCase
{
    protected bool $withCompletedSetup = true;

    protected function setUp(): void
    {
        parent::setUp();

        Http::fake();
        if (! str_starts_with(static::class, 'Tests\\Integration\\')) {
            $this->app->bind(NetworkTargetGuard::class);
            $this->app->bind(OutboundUrlGuard::class);
            $this->app->instance(DnsResolver::class, new class extends DnsResolver
            {
                public function resolve(string $host): array
                {
                    return match ($host) {
                        'api.telegram.org', 'api.github.com', 'github.com', 'accounts.google.com',
                        'oauth2.googleapis.com', 'www.googleapis.com', 'www.googleapis.com.', 'api.resend.com',
                        'api.sendgrid.com', 'mandrillapp.com', 'smtp.example.com' => ['192.0.2.250'],
                        default => [],
                    };
                }
            });
        }

        if ($this->withCompletedSetup) {
            Organization::query()->firstOrCreate(
                ['slug' => 'test-network'],
                [
                    'name' => 'Test Network',
                    'locale' => 'pt_BR',
                    'timezone' => 'UTC',
                    'setup_completed_at' => now(),
                ],
            );
        }
    }

    protected function fixtureDirectory(): string
    {
        $directory = storage_path('framework/testing/'.bin2hex(random_bytes(16)));
        $files = new Filesystem;
        $files->ensureDirectoryExists($directory, 0700);
        $this->beforeApplicationDestroyed(static fn () => $files->deleteDirectory($directory));

        return $directory;
    }

    protected function skipUnlessFortifyHas(string $feature, ?string $message = null): void
    {
        if (! Features::enabled($feature)) {
            $this->markTestSkipped($message ?? "Fortify feature [{$feature}] is not enabled.");
        }
    }
}
