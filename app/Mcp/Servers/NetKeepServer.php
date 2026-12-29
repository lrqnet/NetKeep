<?php

namespace App\Mcp\Servers;

use App\Mcp\OperationTool;
use App\Mcp\Resources\Me;
use App\Mcp\Resources\OpenApi;
use App\Models\ApiToken;
use Illuminate\Http\Request;
use Illuminate\Support\Env;
use Illuminate\Support\Facades\Auth;
use Laravel\Mcp\Server;
use Laravel\Mcp\Server\Transport\StdioTransport;
use RuntimeException;

final class NetKeepServer extends Server
{
    protected string $name = 'NetKeep';

    protected array $resources = [OpenApi::class, Me::class];

    protected function boot(): void
    {
        if ($this->transport instanceof StdioTransport) {
            $this->authenticateLocal();
        }
        $this->version = (string) config('netkeep.version');
        $this->instructions = __('mcp.instructions');
        $document = OpenApi::document();
        foreach ($document['paths'] as $path => $operations) {
            foreach ($operations as $method => $operation) {
                $this->tools[] = new OperationTool(strtoupper($method), $path, $operation, $document['components']);
            }
        }
    }

    public function handle(string $rawMessage): void
    {
        // A persistent client must not retain access after revocation or expiry.
        if ($this->transport instanceof StdioTransport) {
            $this->authenticateLocal();
        }
        parent::handle($rawMessage);
    }

    private function authenticateLocal(): void
    {
        $token = Env::get('NETKEEP_MCP_TOKEN');
        if (! is_string($token) || trim($token) === '') {
            throw new RuntimeException(__('mcp.token'));
        }
        $request = Request::create('/mcp', 'POST', server: ['REMOTE_ADDR' => '127.0.0.1', 'HTTP_AUTHORIZATION' => 'Bearer '.$token]);
        app()->instance('request', $request);
        Auth::forgetGuards();
        Auth::shouldUse('sanctum');
        try {
            if (! (Auth::user()?->currentAccessToken() instanceof ApiToken)) {
                throw new RuntimeException(__('mcp.token'));
            }
        } finally {
            $request->headers->remove('Authorization');
            $request->server->remove('HTTP_AUTHORIZATION');
        }
    }
}
