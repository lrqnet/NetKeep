<?php

namespace App\Mcp;

use App\Enums\ApiScope;
use App\Models\User;
use Illuminate\Http\Request as HttpRequest;
use Illuminate\Routing\Route;
use Illuminate\Routing\Router;
use Illuminate\Support\Arr;
use Illuminate\Support\Str;
use Laravel\Mcp\Request;
use Laravel\Mcp\Response;
use Laravel\Mcp\ResponseFactory;
use Laravel\Mcp\Server\Tool;
use Symfony\Component\HttpFoundation\Response as HttpResponse;

final class OperationTool extends Tool
{
    private ?ApiScope $scope;

    private bool $approval;

    /** @var array<string, mixed> */
    private array $schema;

    /** @var array<string, string> */
    private array $parameters = [];

    /**
     * @param  array<string, mixed>  $operation
     * @param  array<string, mixed>  $components
     */
    public function __construct(private string $method, private string $path, array $operation, array $components)
    {
        $this->name = Str::snake($operation['operationId']);
        $this->title = $operation['summary'] ?? Str::headline($this->name);
        $this->scope = isset($operation['x-netkeep-scope']) ? ApiScope::from($operation['x-netkeep-scope']) : null;
        $this->approval = $operation['x-netkeep-approval'] ?? false;
        $this->description = $this->title.'.';
        if ($this->scope) {
            $this->description .= ' '.__('mcp.scope', ['scope' => $this->scope->value]);
        }
        if ($this->approval) {
            $this->description .= ' '.__('mcp.approval');
        }

        $body = $this->resolve($operation['requestBody'] ?? [], $components);
        $schema = $body['content']['application/json']['schema'] ?? ['type' => 'object'];
        foreach ($operation['parameters'] ?? [] as $parameter) {
            $parameter = $this->resolve($parameter, $components);
            if (! in_array($parameter['in'], ['path', 'query'], true)) {
                continue;
            }
            $name = $parameter['name'];
            $this->parameters[$name] = $parameter['in'];
            $schema['properties'][$name] = $parameter['schema'];
            if ($parameter['required'] ?? false) {
                $schema['required'][] = $name;
            }
        }
        if ($method === 'POST') {
            $schema['properties']['idempotency_key'] = ['type' => 'string', 'maxLength' => 255];
        }
        if (in_array($method, ['PATCH', 'DELETE'], true)) {
            $schema['properties']['if_match'] = ['type' => 'string'];
        }
        $schema['properties'] ??= (object) [];
        $this->schema = $schema;
    }

    /**
     * @param  array<array-key, mixed>  $node
     * @param  array<string, mixed>  $components
     * @return array<array-key, mixed>
     */
    private function resolve(array $node, array $components): array
    {
        if (isset($node['$ref'])) {
            [,,$group,$key] = explode('/', $node['$ref']);
            $node = $components[$group][$key];
        }
        foreach ($node as $key => $value) {
            if (is_array($value)) {
                $node[$key] = $this->resolve($value, $components);
            }
        }

        return $node;
    }

    public function shouldRegister(): bool
    {
        $user = auth()->user();

        return $user instanceof User &&
            (! $this->scope || ($user->tokenCan($this->scope->value) && $user->role->atLeast($this->scope->minimumRole())));
    }

    public function toArray(): array
    {
        return [
            'name' => $this->name,
            'title' => $this->title,
            'description' => $this->description,
            'inputSchema' => $this->schema,
            'annotations' => [
                'readOnlyHint' => $this->method === 'GET',
                'destructiveHint' => $this->method === 'DELETE',
                'idempotentHint' => in_array($this->method, ['GET', 'PUT', 'DELETE'], true),
                'openWorldHint' => false,
            ],
        ];
    }

    public function handle(Request $request, Router $router): Response|ResponseFactory
    {
        $outer = request();
        $path = '/api/v1'.$this->path;
        $body = $request->all();
        $query = [];
        foreach ($this->parameters as $name => $location) {
            $value = Arr::pull($body, $name);
            if ($location === 'path') {
                if ((! is_string($value) && ! is_int($value)) || in_array($value, ['', '.', '..'], true) || str_contains((string) $value, '/')) {
                    return Response::error(__('netkeep.api.validation_failed'));
                }
                $path = str_replace('{'.$name.'}', rawurlencode((string) $value), $path);
            } elseif ($value !== null) {
                $query[$name] = $value;
            }
        }
        $server = ['REMOTE_ADDR' => $outer->ip(), 'CONTENT_TYPE' => 'application/json'];
        foreach (['idempotency_key' => 'HTTP_IDEMPOTENCY_KEY', 'if_match' => 'HTTP_IF_MATCH'] as $name => $header) {
            $value = Arr::pull($body, $name);
            if ($value !== null) {
                if (! is_string($value)) {
                    return Response::error(__('netkeep.api.validation_failed'));
                }
                $server[$header] = $value;
            }
        }
        unset($body['_method']);
        $inner = HttpRequest::create(
            $outer->getSchemeAndHttpHost().$path.'?'.http_build_query($query),
            $this->method,
            server: $server,
            content: json_encode($body, JSON_THROW_ON_ERROR),
        );
        $inner->attributes->set('netkeep.internal_user', $request->user());
        $inner->attributes->set('netkeep.origin', 'mcp');
        $inner->attributes->set('netkeep.oauth_client_id', $outer->attributes->get('netkeep.oauth_client_id'));
        $inner->headers->set('User-Agent', $outer->userAgent());
        try {
            app()->instance('request', $inner);
            $response = (clone $router)->dispatch($inner);

            return $this->mapResponse($response);
        } finally {
            app()->instance('request', $outer);
            if ($outer->route()) {
                app()->instance(Route::class, $outer->route());
            }
        }
    }

    private function mapResponse(HttpResponse $response): Response|ResponseFactory
    {
        $content = (string) $response->getContent();
        if (! $response->isSuccessful()) {
            // Idempotent replays may carry the same problem with application/json.
            $problem = json_decode($content, true);

            return Response::error(isset($problem['title'], $problem['detail'], $problem['code'])
                ? $content
                : __('netkeep.api.server_error'));
        }
        if ($response->getStatusCode() === 204) {
            return Response::text(__('mcp.done'));
        }
        if (str_starts_with((string) $response->headers->get('Content-Type'), 'text/')) {
            return Response::text($content);
        }
        $data = json_decode($content, true, flags: JSON_THROW_ON_ERROR);
        if ($response->getStatusCode() === 202 && $this->approval) {
            return Response::make([Response::json($data), Response::text(__('mcp.approval'))])->withStructuredContent($data);
        }
        $result = Response::structured($data);
        if ($response->headers->has('ETag')) {
            $result->withMeta('etag', $response->headers->get('ETag'));
        }

        return $result;
    }
}
