<?php

namespace Tests\Feature\NetKeep;

use App\Services\RestoreCoordinator;
use Illuminate\Filesystem\Filesystem;
use Illuminate\Support\Facades\File;
use Mockery;
use PHPUnit\Framework\AssertionFailedError;
use PHPUnit\Framework\Attributes\DataProvider;
use RuntimeException;
use Symfony\Component\Process\Process;
use Tests\TestCase;

class RestoreRollbackSafetyTest extends TestCase
{
    private string $root;

    private static ?string $fixture = null;

    protected bool $withCompletedSetup = false;

    protected function setUp(): void
    {
        parent::setUp();
        $this->root = storage_path('framework/testing-restore-rollback-'.getmypid());
        File::deleteDirectory($this->root);
        File::ensureDirectoryExists($this->root);
    }

    protected function tearDown(): void
    {
        File::deleteDirectory($this->root);
        parent::tearDown();
    }

    public static function tearDownAfterClass(): void
    {
        if (self::$fixture !== null) {
            (new Filesystem)->deleteDirectory(self::$fixture);
            self::$fixture = null;
        }
        parent::tearDownAfterClass();
    }

    public function test_rollback_before_mount_activation_preserves_all_existing_files(): void
    {
        $destination = $this->root.'/repository';
        $incoming = $destination.'/.incoming';
        $previous = $destination.'/.previous';
        File::ensureDirectoryExists($incoming);
        File::ensureDirectoryExists($previous);
        File::put($destination.'/untouched', 'original');
        File::put($previous.'/already-moved', 'also original');
        File::put($incoming.'/new', 'replacement');

        $this->rollback([['mount' => true, 'destination' => $destination, 'incoming' => $incoming, 'previous' => $previous]]);

        $this->assertSame('original', File::get($destination.'/untouched'));
        $this->assertSame('also original', File::get($destination.'/already-moved'));
        $this->assertFileDoesNotExist($destination.'/new');
        $this->assertDirectoryDoesNotExist($incoming);
        $this->assertDirectoryDoesNotExist($previous);
    }

    public function test_rollback_after_mount_activation_restores_original_files(): void
    {
        $destination = $this->root.'/repository';
        $incoming = $destination.'/.incoming';
        $previous = $destination.'/.previous';
        File::ensureDirectoryExists($previous);
        File::put($previous.'/original', 'preserved');
        File::put($previous.'.ready', 'ready');
        File::put($destination.'/new', 'replacement');

        $this->rollback([['mount' => true, 'destination' => $destination, 'incoming' => $incoming, 'previous' => $previous]]);

        $this->assertSame('preserved', File::get($destination.'/original'));
        $this->assertFileDoesNotExist($destination.'/new');
        $this->assertFileDoesNotExist($previous.'.ready');
    }

    public static function interruptionPoints(): iterable
    {
        foreach (['incoming 1', 'incoming 2', 'incoming 3', 'phase change', 'original 1', 'original 2', 'original 3'] as $index => $step) {
            yield $step => [$index + 1];
        }
    }

    #[DataProvider('interruptionPoints')]
    public function test_rollback_resumes_after_each_move_without_losing_originals(int $interruptAfter): void
    {
        $repository = $this->root.'/repository';
        if (self::$fixture === null) {
            $template = $this->root.'-'.bin2hex(random_bytes(8));
            try {
                File::ensureDirectoryExists($template.'/default');
                File::put($template.'/first', 'original');
                File::put($template.'/default/router', 'old configuration');
                $this->git($template, ['init', '--initial-branch=main']);
                $this->git($template, ['add', '.']);
                $this->git($template, ['-c', 'user.name=Test', '-c', 'user.email=fixture@example.test', 'commit', '-m', 'original']);
                self::$fixture = $template;
            } finally {
                if (self::$fixture === null) {
                    File::deleteDirectory($template);
                }
            }
        }
        $this->assertTrue(File::copyDirectory(self::$fixture, $repository));
        $expected = $this->hashes($repository);
        $item = $this->activateMount($repository);
        $filesystem = File::getFacadeRoot();
        $interrupted = Mockery::mock($filesystem);
        $moves = 0;
        $interrupted->shouldReceive('move')->andReturnUsing(function (string $from, string $to) use (&$moves, $interruptAfter, $filesystem): bool {
            $moved = $filesystem->move($from, $to);
            if (++$moves === $interruptAfter) {
                throw new RuntimeException('interrupted');
            }

            return $moved;
        });
        File::swap($interrupted);
        try {
            $this->rollback([$item]);
            $this->fail('The interruption point was not reached.');
        } catch (RuntimeException $exception) {
            $this->assertSame('interrupted', $exception->getMessage());
        } finally {
            File::swap($filesystem);
        }
        for ($retry = 0; $retry < 2; $retry++) {
            $this->rollback([$item]);
            $this->assertSame($expected, $this->hashes($repository));
        }
        $this->git($repository, ['fsck', '--full', '--strict']);
    }

    public function test_failed_verification_preserves_displaced_files_and_retries_without_clearing_originals(): void
    {
        $repository = $this->root.'/repository';
        File::ensureDirectoryExists($repository);
        File::put($repository.'/first', 'original');
        $item = $this->activateMount($repository);
        File::put($item['previous'].'/first', 'corrupted');

        try {
            $this->rollback([$item]);
            $this->fail('The damaged original was not detected.');
        } catch (RuntimeException $exception) {
            $this->assertSame('restore_directory_checksum_mismatch', $exception->getMessage());
        }
        $this->assertFileExists($item['previous'].'.restoring');
        $this->assertSame('replacement', File::get($item['previous'].'.displaced/first'));
        File::put($repository.'/first', 'original');
        $this->rollback([$item]);
        $this->assertSame(['first' => hash('sha256', 'original')], $this->hashes($repository));
    }

    public function test_legacy_interrupted_rollback_preserves_an_ambiguous_file_for_recovery(): void
    {
        $destination = $this->root.'/repository';
        $incoming = $destination.'/.incoming';
        $previous = $destination.'/.previous';
        File::ensureDirectoryExists($previous);
        File::put($previous.'.ready', 'ready');
        File::put($destination.'/first', 'original one');
        File::put($previous.'/second', 'original two');
        $item = compact('destination', 'incoming', 'previous') + ['mount' => true];

        $this->rollback([$item]);
        $this->rollback([$item]);

        $this->assertSame('original one', File::get($previous.'.displaced/first'));
        $this->assertSame('original two', File::get($destination.'/second'));
    }

    public function test_rollback_before_directory_activation_keeps_existing_directory(): void
    {
        $destination = $this->root.'/models';
        $incoming = $destination.'.incoming';
        $previous = $destination.'.previous';
        File::ensureDirectoryExists($destination);
        File::ensureDirectoryExists($incoming);
        File::put($destination.'/original', 'preserved');
        File::put($incoming.'/new', 'replacement');

        $this->rollback([['mount' => false, 'destination' => $destination, 'incoming' => $incoming, 'previous' => $previous, 'hadDestination' => true]]);

        $this->assertSame('preserved', File::get($destination.'/original'));
        $this->assertDirectoryDoesNotExist($incoming);
    }

    public function test_rollback_after_directory_activation_restores_previous_directory(): void
    {
        $destination = $this->root.'/models';
        $incoming = $destination.'.incoming';
        $previous = $destination.'.previous';
        File::ensureDirectoryExists($destination);
        File::ensureDirectoryExists($previous);
        File::put($destination.'/new', 'replacement');
        File::put($previous.'/original', 'preserved');

        $this->rollback([['mount' => false, 'destination' => $destination, 'incoming' => $incoming, 'previous' => $previous, 'hadDestination' => true]]);

        $this->assertSame('preserved', File::get($destination.'/original'));
        $this->assertFileDoesNotExist($destination.'/new');
    }

    public function test_staging_failure_removes_temporary_directories_without_touching_the_repository(): void
    {
        $stage = $this->root.'/stage';
        $repository = $this->root.'/repository';
        $invalidConfig = $this->root.'/not-a-directory';
        $uuid = '12345678-1234-4123-8123-123456789abc';
        File::ensureDirectoryExists($stage.'/repository');
        File::ensureDirectoryExists($stage.'/model');
        File::ensureDirectoryExists($repository);
        File::put($stage.'/repository/new', 'replacement');
        File::put($repository.'/original', 'preserved');
        File::put($invalidConfig, 'not a directory');
        config(['netkeep.oxidized.git_path' => $repository, 'netkeep.oxidized.config_path' => $invalidConfig]);

        try {
            (new \ReflectionMethod(RestoreCoordinator::class, 'stageDirectories'))
                ->invoke(app(RestoreCoordinator::class), $stage, $uuid);
            $this->fail('Staging into a file must fail.');
        } catch (\Throwable $exception) {
            $this->assertNotInstanceOf(AssertionFailedError::class, $exception);
        }

        $this->assertSame('preserved', File::get($repository.'/original'));
        $this->assertDirectoryDoesNotExist($repository.'/.netkeep-incoming-'.$uuid);
        $this->assertDirectoryDoesNotExist($repository.'/.netkeep-previous-'.$uuid);
    }

    /** @param array<int, array<string, mixed>> $paths */
    private function rollback(array $paths): void
    {
        $method = new \ReflectionMethod(RestoreCoordinator::class, 'restoreDirectories');
        $method->invoke(app(RestoreCoordinator::class), $paths);
    }

    /** @return array{mount: true, destination: string, incoming: string, previous: string} */
    private function activateMount(string $destination): array
    {
        $incoming = $destination.'/.incoming';
        $previous = $destination.'/.previous';
        File::ensureDirectoryExists($previous);
        File::ensureDirectoryExists($incoming.'/default');
        File::put($incoming.'/first', 'replacement');
        File::put($incoming.'/default/router', 'new configuration');
        File::put($incoming.'/new', 'new file');
        $item = compact('destination', 'incoming', 'previous') + ['mount' => true];
        (new \ReflectionMethod(RestoreCoordinator::class, 'activateMountContents'))
            ->invoke(app(RestoreCoordinator::class), $item);

        return $item;
    }

    /** @return array<string, string> */
    private function hashes(string $root): array
    {
        $hashes = [];
        foreach (File::allFiles($root, true) as $file) {
            $hashes[$file->getRelativePathname()] = hash_file('sha256', $file->getPathname());
        }
        ksort($hashes);

        return $hashes;
    }

    /** @param list<string> $arguments */
    private function git(string $repository, array $arguments): void
    {
        (new Process(['git', '-c', 'core.hooksPath=/dev/null', '-c', 'commit.gpgSign=false', '-C', $repository, ...$arguments], null, [
            'GIT_CONFIG_NOSYSTEM' => '1',
            'GIT_CONFIG_GLOBAL' => '/dev/null',
        ]))->mustRun();
    }
}
