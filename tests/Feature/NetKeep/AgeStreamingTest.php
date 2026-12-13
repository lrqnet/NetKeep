<?php

namespace Tests\Feature\NetKeep;

use App\Services\BackupDecryptor;
use App\Services\FullBackupService;
use Closure;
use Illuminate\Support\Facades\File;
use ReflectionMethod;
use RuntimeException;
use Symfony\Component\Process\ExecutableFinder;
use Symfony\Component\Process\Process;
use Tests\TestCase;

class AgeStreamingTest extends TestCase
{
    protected bool $withCompletedSetup = false;

    private string $directory;

    private string $identity;

    private string $recipient;

    private string $archive;

    protected function setUp(): void
    {
        parent::setUp();

        $finder = new ExecutableFinder;
        if (! $finder->find('age') || ! $finder->find('age-keygen')) {
            $this->markTestSkipped('Requires age and age-keygen.');
        }

        $this->directory = storage_path('framework/testing-age-'.bin2hex(random_bytes(8)));
        File::ensureDirectoryExists($this->directory, 0700);
        $this->identity = $this->directory.'/identity';
        $this->archive = $this->directory.'/archive.age';
        $help = new Process(['age-keygen', '-h']);
        $help->run();
        $classic = str_contains($help->getOutput().$help->getErrorOutput(), '-pq') ? ['-pq=false'] : [];
        (new Process(['age-keygen', ...$classic, '-o', $this->identity]))->mustRun();
        $this->recipient = trim((new Process(['age-keygen', '-y', $this->identity]))->mustRun()->getOutput());
    }

    protected function tearDown(): void
    {
        if (isset($this->directory)) {
            File::deleteDirectory($this->directory);
        }

        parent::tearDown();
    }

    public function test_large_archive_round_trips_without_buffering_the_plaintext(): void
    {
        $size = max(32, min(1024, (int) getenv('NETKEEP_AGE_TEST_MIB')));
        $expected = hash_init('sha256');
        memory_reset_peak_usage();
        $baseline = memory_get_usage();
        $manifest = $this->encrypt(static function (Closure $write) use ($size, $expected): string {
            for ($index = 0; $index < $size; $index++) {
                $chunk = random_bytes(1048576);
                hash_update($expected, $chunk);
                $write($chunk);
            }

            return 'manifest-checksum';
        });

        $this->assertLessThan(8388608, memory_get_peak_usage() - $baseline);
        $this->assertSame('manifest-checksum', $manifest);
        $this->assertSame(0600, fileperms($this->archive) & 0777);
        $this->assertFileDoesNotExist($this->archive.'.partial');
        $actual = hash_init('sha256');
        $bytes = 0;
        app(BackupDecryptor::class)->stream($this->archive, null, $this->identity,
            static function (string $chunk) use ($actual, &$bytes): void {
                $bytes += strlen($chunk);
                hash_update($actual, $chunk);
            });
        $this->assertSame($size * 1048576, $bytes);
        $this->assertSame(hash_final($expected), hash_final($actual));
    }

    public function test_an_interrupted_producer_cannot_publish_an_incomplete_archive(): void
    {
        try {
            $this->encrypt(static function (Closure $write): never {
                $write(random_bytes(1048576));
                throw new RuntimeException('producer_failed');
            });
            $this->fail('The producer failure must propagate.');
        } catch (RuntimeException $error) {
            $this->assertSame('producer_failed', $error->getMessage());
        }
        $this->assertFileDoesNotExist($this->archive);
        $this->assertFileDoesNotExist($this->archive.'.partial');
    }

    public function test_a_recipient_rejected_by_age_cannot_publish_a_partial_archive(): void
    {
        $this->recipient = 'age1'.str_repeat('a', 58);
        try {
            $this->encrypt(static function (Closure $write): string {
                $write(random_bytes(1048576));

                return 'manifest-checksum';
            });
            $this->fail('An invalid recipient must abort encryption.');
        } catch (RuntimeException $error) {
            $this->assertSame('age_encryption_failed', $error->getMessage());
        }
        $this->assertFileDoesNotExist($this->archive);
        $this->assertFileDoesNotExist($this->archive.'.partial');
    }

    private function encrypt(Closure $producer): string
    {
        return (new ReflectionMethod(FullBackupService::class, 'encryptArchive'))->invoke(
            app(FullBackupService::class), $this->archive, 'keyfile', ['recipient' => $this->recipient], $producer,
        );
    }
}
