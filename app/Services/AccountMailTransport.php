<?php

namespace App\Services;

use Symfony\Component\Mailer\Exception\TransportException;
use Symfony\Component\Mailer\SentMessage;
use Symfony\Component\Mailer\Transport\AbstractTransport;
use Symfony\Component\Mime\Email;

final class AccountMailTransport extends AbstractTransport
{
    public function __construct(
        private readonly ProviderMail $client,
        private readonly string $provider,
        #[\SensitiveParameter] private readonly string $key,
    ) {
        parent::__construct();
    }

    public function __toString(): string
    {
        return $this->provider;
    }

    protected function doSend(SentMessage $message): void
    {
        $mail = $message->getOriginalMessage();
        $recipients = $message->getEnvelope()->getRecipients();
        if (! $mail instanceof Email || count($recipients) !== 1 || $mail->getAttachments() !== []) {
            throw new TransportException('mail_unsupported_message');
        }
        $text = $mail->getTextBody();
        $html = $mail->getHtmlBody();
        if (($text !== null && ! is_string($text)) || ($html !== null && ! is_string($html)) || ($text === null && $html === null)) {
            throw new TransportException('mail_unsupported_body');
        }
        try {
            $this->client->send(
                $this->provider,
                $this->key,
                $message->getEnvelope()->getSender()->getAddress(),
                $recipients[0]->getAddress(),
                (string) $mail->getSubject(),
                $text ?? '',
                $html,
                hash('sha256', $message->getMessageId()),
            );
        } catch (\Throwable) {
            throw new TransportException('mail_delivery_failed');
        }
    }
}
