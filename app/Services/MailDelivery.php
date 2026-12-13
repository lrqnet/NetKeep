<?php

namespace App\Services;

use Aws\Ses\SesClient;
use Illuminate\Support\ConfigurationUrlParser;
use Symfony\Component\Mailer\Bridge\Postmark\Transport\PostmarkApiTransport;

class MailDelivery
{
    public function available(): bool
    {
        if (config('mail.driver') !== null) {
            return false;
        }

        return $this->isDeliverable((string) config('mail.default'), []);
    }

    /** @param list<string> $visited */
    private function isDeliverable(string $name, array $visited): bool
    {
        if ($name === '' || in_array($name, $visited, true)) {
            return false;
        }
        $mailer = config('mail.mailers.'.$name);
        if (! is_array($mailer)) {
            return false;
        }
        if (isset($mailer['url'])) {
            try {
                $effective = (new ConfigurationUrlParser)->parseConfiguration($mailer);
            } catch (\Throwable) {
                return false;
            }
            if (($effective['driver'] ?? null) !== 'smtp' || ($mailer['transport'] ?? null) !== 'smtp'
                || ($effective['transport'] ?? null) !== 'smtp' || ($effective['verify_peer'] ?? true) !== true) {
                return false;
            }
            $mailer = $effective;
        }

        $transport = $mailer['transport'] ?? null;
        if (in_array($transport, ['log', 'array', 'null'], true) || ! is_string($transport)) {
            return false;
        }
        if (in_array($transport, ['failover', 'roundrobin'], true)) {
            $members = $mailer['mailers'] ?? [];
            if (! is_array($members) || $members === []) {
                return false;
            }
            foreach ($members as $member) {
                if (! is_string($member) || ! $this->isDeliverable($member, [...$visited, $name])) {
                    return false;
                }
            }

            return true;
        }

        return match ($transport) {
            'smtp' => filled($mailer['host'] ?? null) && ($mailer['verify_peer'] ?? true) === true,
            'sendmail' => filled($mailer['path'] ?? null),
            'resend', 'sendgrid', 'mandrill' => filled(config("services.{$transport}.key")),
            'ses', 'ses-v2' => class_exists(SesClient::class) && filled(config('services.ses.key')),
            'postmark' => class_exists(PostmarkApiTransport::class)
                && filled(config('services.postmark.token')),
            default => false,
        };
    }
}
