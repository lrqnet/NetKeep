<?php

namespace Tests\Feature\NetKeep;

use App\Services\GuidedModelPolicy;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Validation\ValidationException;
use PHPUnit\Framework\Attributes\DataProvider;
use Tests\TestCase;

class GuidedModelPolicyTest extends TestCase
{
    use RefreshDatabase;

    /** @return array<string, array{string}> */
    public static function reviewedDrivers(): array
    {
        $security = require dirname(__DIR__, 3).'/config/oxidized-security.php';

        return collect($security['reviewed_drivers'])
            ->mapWithKeys(fn (string $driver): array => [$driver => [$driver]])
            ->all();
    }

    #[DataProvider('reviewedDrivers')]
    public function test_every_reviewed_driver_accepts_its_approved_commands(string $driver): void
    {
        $this->expectNotToPerformAssertions();

        (new GuidedModelPolicy)->validate($driver, [
            'prompt' => '[>#]',
            'commands' => config("oxidized-security.safe_commands.{$driver}"),
            'post_login' => '',
            'logout' => 'exit',
        ]);
    }

    public function test_it_rejects_a_junos_pipe_that_is_not_the_approved_command(): void
    {
        $this->expectException(ValidationException::class);

        (new GuidedModelPolicy)->validate('junos', [
            'prompt' => '[>#]',
            'commands' => ['show configuration | save /var/tmp/netkeep'],
            'post_login' => '',
            'logout' => 'exit',
        ]);
    }
}
