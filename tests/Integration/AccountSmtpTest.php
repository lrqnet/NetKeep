<?php

namespace Tests\Integration;

use App\Models\User;
use App\Services\MailDelivery;
use Illuminate\Http\Client\Factory;
use Illuminate\Http\Client\PendingRequest;
use Illuminate\Support\Facades\File;
use Illuminate\Support\Facades\Mail;
use Illuminate\Support\Facades\URL;
use Illuminate\Support\Str;
use PHPUnit\Framework\Attributes\WithEnvironmentVariable;
use Symfony\Component\Mailer\Exception\TransportExceptionInterface;
use Symfony\Component\Mailer\Transport\Smtp\EsmtpTransport;
use Symfony\Component\Mailer\Transport\Smtp\Stream\SocketStream;
use Symfony\Component\Process\Process;
use Tests\TestCase;

#[WithEnvironmentVariable('MAIL_REQUIRE_TLS', 'true')]
class AccountSmtpTest extends TestCase
{
    protected bool $withCompletedSetup = false;

    private const ORIGIN = 'https://accounts.netkeep.invalid';

    private const FROM = 'accounts@netkeep.invalid';

    protected function setUp(): void
    {
        if (! filter_var(getenv('NETKEEP_INTEGRATION_TESTS'), FILTER_VALIDATE_BOOL)) {
            $this->markTestSkipped('Account SMTP integration tests are disabled.');
        }

        parent::setUp();

        URL::useOrigin(self::ORIGIN);
        URL::forceScheme('https');
    }

    private function smtp(string $host, int $port, bool $requireTls, ?string $password = null): EsmtpTransport
    {
        $smtp = (require config_path('mail.php'))['mailers']['smtp'];
        $this->assertTrue($smtp['require_tls']);

        // Replace the entire mailer so an ambient MAIL_URL can never redirect a test.
        config([
            'mail.driver' => null,
            'mail.default' => 'smtp',
            'mail.mailers.smtp' => [
                'transport' => 'smtp',
                'scheme' => 'smtp',
                'host' => $host,
                'port' => $port,
                'username' => $password === null ? null : 'fixture-user',
                'password' => $password,
                'require_tls' => $requireTls && $smtp['require_tls'],
                'timeout' => 8,
                'local_domain' => 'client.netkeep.invalid',
            ],
            'mail.from' => ['address' => self::FROM, 'name' => 'NetKeep'],
        ]);
        Mail::purge('smtp');
        $this->assertTrue(app(MailDelivery::class)->available());
        $transport = Mail::mailer('smtp')->getSymfonyTransport();
        $this->assertInstanceOf(EsmtpTransport::class, $transport);
        $this->assertSame($requireTls, $transport->isTlsRequired());

        return $transport;
    }

    private function notify(string $recipient, string $token): void
    {
        // Neither the account nor the synthetic reset token exists in the database.
        $user = new User(['name' => 'SMTP Fixture', 'email' => $recipient, 'locale' => 'en']);
        $user->sendPasswordResetNotification($token);
    }

    private function mailpit(): PendingRequest
    {
        return (new Factory)->baseUrl('http://mailpit:8025')
            ->withoutRedirecting()
            ->withOptions(['proxy' => ''])
            ->timeout(5);
    }

    /** @return array<string, mixed>|null */
    private function message(string $recipient): ?array
    {
        $messages = $this->mailpit()->get('/api/v1/messages')->throw()->json('messages');
        $this->assertIsArray($messages);

        return collect($messages)->first(fn (array $item): bool => ($item['To'][0]['Address'] ?? null) === $recipient);
    }

    public function test_mailpit_receives_the_account_subject_recipient_and_synthetic_reset_link(): void
    {
        $recipient = 'account-'.Str::uuid().'@netkeep.invalid';
        $token = 'fixture-'.Str::uuid();
        $transport = $this->smtp('mailpit', 1025, false);
        try {
            $this->notify($recipient, $token);
        } finally {
            $transport->stop();
        }

        $message = retry(8, function () use ($recipient): array {
            return $this->message($recipient) ?? throw new \RuntimeException('Account message has not arrived.');
        }, 150);
        $this->assertSame('Reset your password', $message['Subject']);
        $this->assertSame(self::FROM, $message['From']['Address']);
        $this->assertSame([$recipient], array_column($message['To'], 'Address'));
        $text = $this->mailpit()->get('/view/'.rawurlencode($message['ID']).'.txt')->throw()->body();
        $url = route('password.reset', ['token' => $token, 'email' => $recipient]);
        $this->assertStringStartsWith(self::ORIGIN.'/reset-password/'.$token.'?', $url);
        $this->assertStringContainsString('email='.$recipient, rawurldecode($url));
        $this->assertStringContainsString($url, $text);
    }

    public function test_mailpit_without_starttls_is_rejected_when_account_mail_requires_tls(): void
    {
        $recipient = 'blocked-'.Str::uuid().'@netkeep.invalid';
        $transport = $this->smtp('mailpit', 1025, true, 'fixture-not-accepted');
        try {
            $this->notify($recipient, 'fixture-no-tls');
            $this->fail('Account recovery was sent over a cleartext SMTP connection.');
        } catch (TransportExceptionInterface $error) {
            $this->assertStringContainsString('TLS required', $error->getMessage());
        } finally {
            $transport->stop();
        }
        $this->assertNull($this->message($recipient));
    }

    public function test_loopback_starttls_authenticates_before_delivering_account_mail(): void
    {
        $this->exerciseLoopback('fixture-accepted', true);
    }

    public function test_loopback_starttls_rejects_incorrect_credentials_before_the_mail_envelope(): void
    {
        $this->exerciseLoopback('fixture-rejected', false);
    }

    private function exerciseLoopback(string $password, bool $accepted): void
    {
        $directory = sys_get_temp_dir().'/netkeep-account-smtp-'.Str::uuid();
        File::makeDirectory($directory, 0700);
        $environment = array_fill_keys(array_keys(getenv()), false);
        foreach (['PATH', 'LD_LIBRARY_PATH', 'PHPRC', 'PHP_INI_SCAN_DIR', 'NETKEEP_INTEGRATION_TESTS'] as $name) {
            $environment[$name] = getenv($name);
        }
        $server = new Process([PHP_BINARY, __DIR__.'/../Fixtures/account-smtp.php', $directory], null, $environment);
        $server->setTimeout(30);
        try {
            $server->start();
            $ready = $server->waitUntil(static fn (string $type, string $line): bool => $type === Process::OUT && str_contains($line, 'ready '));
            $this->assertTrue($ready, $server->getErrorOutput());
            $this->assertMatchesRegularExpression('/^ready [0-9]+$/', trim($server->getOutput()));
            $port = (int) substr($server->getOutput(), 6);
            $this->assertGreaterThan(0, $port);
            $transport = $this->smtp('127.0.0.1', $port, true, $password);
            $stream = $transport->getStream();
            $this->assertInstanceOf(SocketStream::class, $stream);
            $stream->setStreamOptions(['ssl' => [
                'cafile' => $directory.'/certificate.pem',
                'peer_name' => 'smtp.netkeep.invalid',
                'verify_peer' => true,
                'verify_peer_name' => true,
            ]]);
            try {
                $this->notify('fixture@netkeep.invalid', 'fixture-local-only');
                $this->assertTrue($accepted, 'Unexpected SMTP delivery with invalid credentials.');
            } catch (TransportExceptionInterface $error) {
                $this->assertFalse($accepted, $error->getMessage());
                $this->assertSame(535, $error->getCode());
            } finally {
                $transport->stop();
            }
            $this->assertSame(0, $server->wait(), $server->getErrorOutput());
            $this->assertStringEndsWith($accepted ? 'delivered' : 'rejected', trim($server->getOutput()));
        } finally {
            $server->stop(1);
            File::deleteDirectory($directory);
        }
    }
}
