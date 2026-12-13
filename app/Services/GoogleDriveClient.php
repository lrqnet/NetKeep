<?php

namespace App\Services;

use Illuminate\Http\Client\Response;
use RuntimeException;

class GoogleDriveClient
{
    private const TOKEN_URL = 'https://oauth2.googleapis.com/token';

    private const FILES_URL = 'https://www.googleapis.com/drive/v3/files';

    private const UPLOAD_URL = 'https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable&fields=id%2Csize%2Csha256Checksum';

    private const CHUNK_SIZE = 8388608;

    public function __construct(private readonly SafeHttpClient $http) {}

    public function exchange(string $clientId, string $clientSecret, string $code, string $redirectUri, string $verifier): string
    {
        try {
            $response = $this->http->pending(self::TOKEN_URL)->asForm()->post(self::TOKEN_URL, [
                'client_id' => $clientId,
                'client_secret' => $clientSecret,
                'code' => $code,
                'redirect_uri' => $redirectUri,
                'code_verifier' => $verifier,
                'grant_type' => 'authorization_code',
            ]);
            $this->http->assertResponseSize($response);
            $token = $response->json('refresh_token');
            if (! $response->successful() || ! is_string($token) || $token === '') {
                throw new RuntimeException('google_drive_authorization_failed');
            }

            return $token;
        } catch (\Throwable) {
            throw new RuntimeException('google_drive_authorization_failed');
        }
    }

    /** @param array<string, mixed> $config */
    public function upload(array $config, string $source, string $name): string
    {
        $stream = null;
        try {
            $size = filesize($source);
            $checksum = hash_file('sha256', $source);
            $stream = fopen($source, 'rb');
            if (! is_int($size) || $size < 1 || ! is_string($checksum) || $stream === false) {
                throw new RuntimeException('google_drive_source_invalid');
            }
            $token = $this->accessToken($config);
            $response = $this->http->pending(self::UPLOAD_URL)->withToken($token)
                ->withHeaders(['X-Upload-Content-Type' => 'application/octet-stream', 'X-Upload-Content-Length' => (string) $size])
                ->post(self::UPLOAD_URL, ['name' => basename($name)]);
            $this->http->assertResponseSize($response);
            $session = $response->header('Location');
            if (! $response->successful() || ! $this->validSessionUrl($session)) {
                throw new RuntimeException('google_drive_upload_session_invalid');
            }
            $offset = 0;
            $attempts = 0;
            while ($offset < $size) {
                if (fseek($stream, $offset) !== 0) {
                    throw new RuntimeException('google_drive_source_invalid');
                }
                $length = min(self::CHUNK_SIZE, $size - $offset);
                $chunk = '';
                while (strlen($chunk) < $length && ! feof($stream)) {
                    $remaining = $length - strlen($chunk);
                    if ($remaining < 1) {
                        break;
                    }
                    $piece = fread($stream, $remaining);
                    if ($piece === false || $piece === '') {
                        break;
                    }
                    $chunk .= $piece;
                }
                if (strlen($chunk) !== $length) {
                    throw new RuntimeException('google_drive_source_invalid');
                }
                try {
                    $response = $this->http->pending($session)->timeout(120)->withToken($token)
                        ->withHeaders(['Content-Range' => 'bytes '.$offset.'-'.($offset + $length - 1).'/'.$size])
                        ->withBody($chunk, 'application/octet-stream')->put($session);
                    $this->http->assertResponseSize($response);
                } catch (\Throwable) {
                    if (++$attempts > 3) {
                        throw new RuntimeException('google_drive_upload_failed');
                    }
                    $progress = $this->resumeOffset($session, $token, $size);
                    if ($progress instanceof Response) {
                        return $this->verifiedId($progress, $size, $checksum, $config);
                    }
                    $offset = $progress;

                    continue;
                }
                if ($response->status() === 401 && ++$attempts <= 3) {
                    $token = $this->accessToken($config);
                    $progress = $this->resumeOffset($session, $token, $size);
                    if ($progress instanceof Response) {
                        return $this->verifiedId($progress, $size, $checksum, $config);
                    }
                    $offset = $progress;

                    continue;
                }
                if (in_array($response->status(), [408, 429, 500, 502, 503, 504], true) && ++$attempts <= 3) {
                    usleep($attempts * 250000);
                    $progress = $this->resumeOffset($session, $token, $size);
                    if ($progress instanceof Response) {
                        return $this->verifiedId($progress, $size, $checksum, $config);
                    }
                    $offset = $progress;

                    continue;
                }
                if ($response->status() === 308) {
                    $next = $this->receivedOffset($response, $size);
                    if ($next <= $offset || $next > $offset + $length) {
                        throw new RuntimeException('google_drive_upload_progress_invalid');
                    }
                    $offset = $next;
                    $attempts = 0;

                    continue;
                }
                if ($offset + $length !== $size) {
                    throw new RuntimeException('google_drive_upload_verification_failed');
                }

                return $this->verifiedId($response, $size, $checksum, $config);
            }
            throw new RuntimeException('google_drive_upload_incomplete');
        } catch (\Throwable) {
            throw new RuntimeException('google_drive_upload_failed');
        } finally {
            if (is_resource($stream)) {
                fclose($stream);
            }
        }
    }

    /** @param array<string, mixed> $config */
    public function delete(array $config, string $id): void
    {
        try {
            if (! preg_match('/^[A-Za-z0-9_-]+$/', $id)) {
                throw new RuntimeException('google_drive_id_invalid');
            }
            $url = self::FILES_URL.'/'.$id;
            $response = $this->http->pending($url)->withToken($this->accessToken($config))->delete($url);
            $this->http->assertResponseSize($response);
            if (! $response->successful() && $response->status() !== 404) {
                throw new RuntimeException('google_drive_delete_failed');
            }
        } catch (\Throwable) {
            throw new RuntimeException('google_drive_delete_failed');
        }
    }

    /** @param array<string, mixed> $config */
    private function accessToken(array $config): string
    {
        $response = $this->http->pending(self::TOKEN_URL)->asForm()->post(self::TOKEN_URL, [
            'client_id' => $config['client_id'],
            'client_secret' => $config['client_secret'],
            'refresh_token' => $config['refresh_token'],
            'grant_type' => 'refresh_token',
        ]);
        $this->http->assertResponseSize($response);
        $token = $response->json('access_token');
        if (! $response->successful() || ! is_string($token) || $token === '') {
            throw new RuntimeException('google_drive_refresh_failed');
        }

        return $token;
    }

    private function validSessionUrl(string $url): bool
    {
        $parts = parse_url($url);

        return is_array($parts) && ($parts['scheme'] ?? null) === 'https'
            && ($parts['host'] ?? null) === 'www.googleapis.com'
            && ! isset($parts['user']) && ! isset($parts['pass']) && ! isset($parts['port']) && ! isset($parts['fragment'])
            && ($parts['path'] ?? null) === '/upload/drive/v3/files'
            && isset($parts['query']);
    }

    private function resumeOffset(string $session, string $token, int $size): int|Response
    {
        $response = $this->http->pending($session)->withToken($token)
            ->withHeaders(['Content-Range' => 'bytes */'.$size])
            ->withBody('', 'application/octet-stream')->put($session);
        $this->http->assertResponseSize($response);
        if ($response->successful()) {
            return $response;
        }
        if ($response->status() !== 308) {
            throw new RuntimeException('google_drive_resume_failed');
        }

        return $this->receivedOffset($response, $size);
    }

    /** @param array<string, mixed> $config */
    private function verifiedId(Response $response, int $size, string $checksum, array $config): string
    {
        $id = $response->json('id');
        $remoteHash = $response->json('sha256Checksum');
        if (! $response->successful() || ! is_string($id) || ! preg_match('/^[A-Za-z0-9_-]+$/', $id)
            || (string) $response->json('size') !== (string) $size
            || ! is_string($remoteHash) || ! hash_equals($checksum, strtolower($remoteHash))) {
            if (is_string($id) && preg_match('/^[A-Za-z0-9_-]+$/', $id)) {
                try {
                    $this->delete($config, $id);
                } catch (\Throwable) {
                    // The upload remains a failed backup even if remote cleanup is unavailable.
                }
            }
            throw new RuntimeException('google_drive_upload_verification_failed');
        }

        return $id;
    }

    private function receivedOffset(Response $response, int $size): int
    {
        $range = $response->header('Range');
        if ($range === '') {
            return 0;
        }
        if (! preg_match('/^bytes=0-(\d+)$/', $range, $matches) || (int) $matches[1] >= $size) {
            throw new RuntimeException('google_drive_upload_progress_invalid');
        }

        return (int) $matches[1] + 1;
    }
}
