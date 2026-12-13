<?php

namespace Tests\Feature\NetKeep;

use App\Services\GoogleDriveClient;
use App\Services\SafeHttpClient;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Http\Client\ConnectionException;
use Illuminate\Http\Client\Factory;
use Illuminate\Http\Client\Request;
use Illuminate\Http\Client\Response;
use Illuminate\Support\Facades\Http;
use Tests\TestCase;

class GoogleDriveClientTest extends TestCase
{
    use RefreshDatabase;

    protected function setUp(): void
    {
        parent::setUp();
        Http::swap(new Factory);
        $safe = $this->mock(SafeHttpClient::class);
        $safe->shouldReceive('pending')->andReturnUsing(fn () => Http::withoutRedirecting());
        $safe->shouldReceive('assertResponseSize')->andReturnUsing(fn (Response $response) => $response);
    }

    public function test_authorization_exchange_requires_an_offline_refresh_token(): void
    {
        Http::fake(['https://oauth2.googleapis.com/*' => Http::response(['refresh_token' => 'fixture-refresh'])]);
        $token = app(GoogleDriveClient::class)->exchange(
            'fixture-client', 'fixture-secret', 'fixture-code', 'https://example.test/callback', 'fixture-verifier',
        );
        $this->assertSame('fixture-refresh', $token);
        Http::assertSent(fn (Request $request) => $request['grant_type'] === 'authorization_code'
            && $request['code_verifier'] === 'fixture-verifier'
            && $request['redirect_uri'] === 'https://example.test/callback');

        Http::swap(new Factory);
        Http::fake(['https://oauth2.googleapis.com/*' => Http::response(['access_token' => 'fixture-access'])]);
        $this->expectExceptionMessage('google_drive_authorization_failed');
        app(GoogleDriveClient::class)->exchange(
            'fixture-client', 'fixture-secret', 'fixture-code', 'https://example.test/callback', 'fixture-verifier',
        );
    }

    public function test_upload_verifies_the_encrypted_object_checksum(): void
    {
        $content = 'encrypted fictional backup';
        $path = tempnam(sys_get_temp_dir(), 'netkeep-drive-');
        file_put_contents($path, $content);
        Http::fake(function (Request $request) use ($content) {
            if (str_starts_with($request->url(), 'https://oauth2.googleapis.com/')) {
                return Http::response(['access_token' => 'access-fixture']);
            }
            if ($request->method() === 'POST') {
                return Http::response('', 200, ['Location' => 'https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable&upload_id=fixture']);
            }

            return Http::response(['id' => 'file_fixture_123', 'size' => (string) strlen($content), 'sha256Checksum' => hash('sha256', $content)]);
        });
        try {
            $id = app(GoogleDriveClient::class)->upload([
                'client_id' => 'fixture-id', 'client_secret' => 'fixture-secret', 'refresh_token' => 'fixture-refresh',
            ], $path, 'netkeep/2026/test.nkb');
        } finally {
            unlink($path);
        }
        $this->assertSame('file_fixture_123', $id);
        Http::assertSent(fn (Request $request) => $request->method() === 'PUT'
            && $request->hasHeader('Content-Range', 'bytes 0-'.(strlen($content) - 1).'/'.strlen($content))
            && $request->body() === $content);
    }

    public function test_upload_rejects_an_untrusted_session_url_without_following_it(): void
    {
        $path = tempnam(sys_get_temp_dir(), 'netkeep-drive-');
        file_put_contents($path, 'fixture');
        Http::fake(function (Request $request) {
            if (str_starts_with($request->url(), 'https://oauth2.googleapis.com/')) {
                return Http::response(['access_token' => 'access-fixture']);
            }

            return Http::response('', 200, ['Location' => 'https://www.googleapis.com@evil.example/upload/drive/v3/files?upload_id=fixture']);
        });
        try {
            app(GoogleDriveClient::class)->upload([
                'client_id' => 'fixture-id', 'client_secret' => 'fixture-secret', 'refresh_token' => 'fixture-refresh',
            ], $path, 'test.nkb');
            $this->fail('Untrusted upload URL was accepted.');
        } catch (\RuntimeException $exception) {
            $this->assertSame('google_drive_upload_failed', $exception->getMessage());
            Http::assertSentCount(2);
        } finally {
            unlink($path);
        }
    }

    public function test_upload_rejects_a_checksum_mismatch(): void
    {
        $path = tempnam(sys_get_temp_dir(), 'netkeep-drive-');
        file_put_contents($path, 'fixture');
        Http::fake(function (Request $request) {
            if (str_starts_with($request->url(), 'https://oauth2.googleapis.com/')) {
                return Http::response(['access_token' => 'access-fixture']);
            }
            if ($request->method() === 'POST') {
                return Http::response('', 200, ['Location' => 'https://www.googleapis.com/upload/drive/v3/files?upload_id=fixture']);
            }
            if ($request->method() === 'DELETE') {
                return Http::response('', 204);
            }

            return Http::response(['id' => 'file_fixture', 'size' => '7', 'sha256Checksum' => str_repeat('0', 64)]);
        });
        try {
            app(GoogleDriveClient::class)->upload([
                'client_id' => 'fixture-id', 'client_secret' => 'fixture-secret', 'refresh_token' => 'fixture-refresh',
            ], $path, 'test.nkb');
            $this->fail('A checksum mismatch was accepted.');
        } catch (\RuntimeException $exception) {
            $this->assertSame('google_drive_upload_failed', $exception->getMessage());
            Http::assertSent(fn (Request $request) => $request->method() === 'DELETE'
                && $request->url() === 'https://www.googleapis.com/drive/v3/files/file_fixture');
        } finally {
            unlink($path);
        }
    }

    public function test_large_upload_continues_after_a_confirmed_chunk(): void
    {
        $content = str_repeat('x', 8388608).'last-part';
        $path = tempnam(sys_get_temp_dir(), 'netkeep-drive-');
        file_put_contents($path, $content);
        Http::fake(function (Request $request) use ($content) {
            if (str_starts_with($request->url(), 'https://oauth2.googleapis.com/')) {
                return Http::response(['access_token' => 'access-fixture']);
            }
            if ($request->method() === 'POST') {
                return Http::response('', 200, ['Location' => 'https://www.googleapis.com/upload/drive/v3/files?upload_id=fixture']);
            }
            if ($request->hasHeader('Content-Range', 'bytes 0-8388607/'.strlen($content))) {
                return Http::response('', 308, ['Range' => 'bytes=0-8388607']);
            }

            return Http::response(['id' => 'large_fixture', 'size' => (string) strlen($content), 'sha256Checksum' => hash('sha256', $content)]);
        });
        try {
            $id = app(GoogleDriveClient::class)->upload([
                'client_id' => 'fixture-id', 'client_secret' => 'fixture-secret', 'refresh_token' => 'fixture-refresh',
            ], $path, 'large.nkb');
            $this->assertSame('large_fixture', $id);
            Http::assertSent(fn (Request $request) => $request->hasHeader('Content-Range', 'bytes 8388608-'.(strlen($content) - 1).'/'.strlen($content)));
        } finally {
            unlink($path);
        }
    }

    public function test_upload_checks_remote_progress_after_a_connection_failure(): void
    {
        $content = 'fictional encrypted object';
        $path = tempnam(sys_get_temp_dir(), 'netkeep-drive-');
        file_put_contents($path, $content);
        $attempts = 0;
        Http::fake(function (Request $request) use ($content, &$attempts) {
            if (str_starts_with($request->url(), 'https://oauth2.googleapis.com/')) {
                return Http::response(['access_token' => 'access-fixture']);
            }
            if ($request->method() === 'POST') {
                return Http::response('', 200, ['Location' => 'https://www.googleapis.com/upload/drive/v3/files?upload_id=fixture']);
            }
            if ($request->hasHeader('Content-Range', 'bytes */'.strlen($content))) {
                return Http::response('', 308);
            }
            if (++$attempts === 1) {
                throw new ConnectionException('simulated network interruption');
            }

            return Http::response(['id' => 'resumed_fixture', 'size' => (string) strlen($content), 'sha256Checksum' => hash('sha256', $content)]);
        });
        try {
            $id = app(GoogleDriveClient::class)->upload([
                'client_id' => 'fixture-id', 'client_secret' => 'fixture-secret', 'refresh_token' => 'fixture-refresh',
            ], $path, 'test.nkb');
            $this->assertSame('resumed_fixture', $id);
            $this->assertSame(2, $attempts);
            Http::assertSent(fn (Request $request) => $request->hasHeader('Content-Range', 'bytes */'.strlen($content)));
        } finally {
            unlink($path);
        }
    }
}
