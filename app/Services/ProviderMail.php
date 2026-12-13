<?php

namespace App\Services;

use Illuminate\Http\Client\Response;
use RuntimeException;

final class ProviderMail
{
    public const ENDPOINTS = [
        'resend' => 'https://api.resend.com/emails',
        'sendgrid' => 'https://api.sendgrid.com/v3/mail/send',
        'mandrill' => 'https://mandrillapp.com/api/1.4/messages/send',
    ];

    private const LIMIT = 65536;

    public function __construct(private readonly SafeHttpClient $http) {}

    public function send(
        string $provider,
        #[\SensitiveParameter] string $key,
        string $from,
        string $to,
        string $subject,
        #[\SensitiveParameter] string $text,
        #[\SensitiveParameter] ?string $html = null,
        ?string $deliveryId = null,
    ): void {
        $url = self::ENDPOINTS[$provider] ?? throw new RuntimeException('mail_unknown_provider');
        if (trim($key) === '' || preg_match('/[\r\n]/', $key.$subject.$from.$to)) {
            throw new RuntimeException('mail_invalid_configuration');
        }

        try {
            $request = $this->http->pending($url, self::LIMIT)->acceptJson()->connectTimeout(5)->timeout(15);
            if ($provider !== 'mandrill') {
                $request->withToken($key);
            }
            if ($provider === 'resend' && $deliveryId !== null) {
                $request->withHeaders(['Idempotency-Key' => $deliveryId]);
            }

            $content = array_filter(['text' => $text, 'html' => $html], static fn (?string $part): bool => filled($part));
            $payload = match ($provider) {
                'resend' => ['from' => $from, 'to' => [$to], 'subject' => $subject] + $content,
                'sendgrid' => [
                    'from' => ['email' => $from],
                    'personalizations' => [['to' => [['email' => $to]]]],
                    'subject' => $subject,
                    'content' => array_map(static fn (string $part, string $body): array => [
                        'type' => $part === 'html' ? 'text/html' : 'text/plain', 'value' => $body,
                    ], array_keys($content), array_values($content)),
                    'tracking_settings' => ['click_tracking' => ['enable' => false], 'open_tracking' => ['enable' => false]],
                ],
                'mandrill' => ['key' => $key, 'message' => [
                    'subject' => $subject, 'from_email' => $from, 'to' => [['email' => $to]],
                    'track_clicks' => false, 'track_opens' => false,
                ] + $content],
            };

            $response = $this->http->assertResponseSize($request->post($url, $payload), self::LIMIT);
            $accepted = $this->accepted($provider, $response);
        } catch (\Throwable) {
            throw new RuntimeException('mail_unavailable');
        }

        if (! $accepted) {
            throw new RuntimeException(match ($response->status()) {
                401, 403 => 'mail_authentication',
                429 => 'mail_rate_limited',
                default => $response->serverError() ? 'mail_unavailable' : 'mail_rejected',
            });
        }
    }

    private function accepted(string $provider, Response $response): bool
    {
        return match ($provider) {
            'resend' => $response->ok() && is_string($response->json('id')) && filled($response->json('id')),
            'sendgrid' => $response->status() === 202,
            'mandrill' => $response->ok() && in_array($response->json('0.status'), ['sent', 'queued'], true)
                && filled($response->json('0._id')),
            default => false,
        };
    }
}
