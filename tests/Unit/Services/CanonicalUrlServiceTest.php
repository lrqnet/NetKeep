<?php

namespace Tests\Unit\Services;

use App\Services\CanonicalUrlService;
use InvalidArgumentException;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\TestCase;

class CanonicalUrlServiceTest extends TestCase
{
    /** @return array<string, array{string, string}> */
    public static function origins(): array
    {
        return [
            'domain' => ['https://NetKeep.Example/', 'https://netkeep.example'],
            'international domain' => ['https://bücher.example', 'https://xn--bcher-kva.example'],
            'localhost' => ['https://localhost', 'https://localhost'],
            'IPv4' => ['https://192.0.2.10:8443/', 'https://192.0.2.10:8443'],
            'IPv6' => ['https://[2001:DB8::10]/', 'https://[2001:db8::10]'],
            'IPv6 with port' => ['https://[::1]:8443/', 'https://[::1]:8443'],
        ];
    }

    #[DataProvider('origins')]
    public function test_origins_are_normalized_idempotently(string $input, string $expected): void
    {
        $urls = new CanonicalUrlService;
        $this->assertSame($expected, $urls->normalize($input));
        $this->assertSame($expected, $urls->normalize($expected));
    }

    /** @return iterable<string, array{string}> */
    public static function invalidOrigins(): iterable
    {
        foreach ([
            'http://[::1]', 'https://[[::1]]', 'https://[::1', 'https://::1',
            'https://[2001:db8:::1]', 'https://[::1]extra', 'https://[192.0.2.10]',
            'https://[::1]:', 'https://[::1]:0', 'https://[::1]:65536',
            'https://[::1]/path', 'https://[::1]?value', 'https://[::1]#fragment',
            'https://user:pass@[::1]', 'https://999.0.2.10', 'https://bad..example',
        ] as $url) {
            yield $url => [$url];
        }
    }

    #[DataProvider('invalidOrigins')]
    public function test_invalid_origins_are_rejected(string $url): void
    {
        $this->expectException(InvalidArgumentException::class);
        $this->expectExceptionMessage('canonical_url_origin_only');
        (new CanonicalUrlService)->normalize($url);
    }
}
