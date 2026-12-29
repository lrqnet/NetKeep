<?php

namespace App\Mcp\Resources;

use Laravel\Mcp\Response;
use Laravel\Mcp\Server\Resource;

final class OpenApi extends Resource
{
    protected string $uri = 'netkeep://openapi';

    protected string $mimeType = 'application/json';

    /** @return array<string, mixed> */
    public static function document(): array
    {
        return json_decode((string) file_get_contents(base_path('docs/api/openapi.json')), true, flags: JSON_THROW_ON_ERROR);
    }

    public function handle(): Response
    {
        return Response::text((string) file_get_contents(base_path('docs/api/openapi.json')));
    }
}
