<?php

namespace Tests\Feature\Api;

use App\Enums\ApiScope;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Routing\Route as RoutingRoute;
use Illuminate\Support\Facades\Route;
use Tests\TestCase;

class OpenApiDocumentTest extends TestCase
{
    use RefreshDatabase;

    /** @return array<string, mixed> */
    private function document(): array
    {
        $document = json_decode((string) file_get_contents(base_path('docs/api/openapi.json')), true, flags: JSON_THROW_ON_ERROR);
        $this->assertIsArray($document);

        return $document;
    }

    /** @return array<string, RoutingRoute> */
    private function apiRoutes(): array
    {
        $routes = [];
        foreach (Route::getRoutes()->getRoutes() as $route) {
            if (! str_starts_with($route->uri(), 'api/v1/')) {
                continue;
            }
            foreach ($route->methods() as $method) {
                if ($method === 'HEAD') {
                    continue;
                }
                $path = '/'.substr($route->uri(), strlen('api/v1/'));
                $routes[strtolower($method).' '.$path] = $route;
            }
        }

        return $routes;
    }

    public function test_every_api_route_is_documented_and_nothing_else(): void
    {
        $documented = [];
        foreach ($this->document()['paths'] as $path => $operations) {
            foreach (array_keys($operations) as $method) {
                $documented[] = $method.' '.$path;
            }
        }
        $routes = array_keys($this->apiRoutes());
        sort($documented);
        sort($routes);

        $this->assertSame($routes, $documented);
    }

    public function test_documented_scopes_match_the_route_middleware(): void
    {
        $paths = $this->document()['paths'];
        $operationIds = [];
        foreach ($this->apiRoutes() as $key => $route) {
            [$method, $path] = explode(' ', $key, 2);
            $operation = $paths[$path][$method];
            $operationIds[] = $operation['operationId'];
            $required = null;
            foreach ($route->gatherMiddleware() as $middleware) {
                if (is_string($middleware) && str_starts_with($middleware, 'api.scope:')) {
                    $required = substr($middleware, strlen('api.scope:'));
                }
            }

            $this->assertSame($required, $operation['x-netkeep-scope'] ?? null, $key);
            if ($required !== null) {
                $this->assertNotNull(ApiScope::tryFrom($required), $key);
            }
        }

        $this->assertSame(count($operationIds), count(array_unique($operationIds)));
    }
}
