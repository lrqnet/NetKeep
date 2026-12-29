<?php

use App\Http\Middleware\OAuth\EnsureMcpAccess;
use App\Http\Middleware\OAuth\IdentifyOAuthClient;
use App\Mcp\Servers\NetKeepServer;
use Laravel\Mcp\Facades\Mcp;

Mcp::web('/mcp', NetKeepServer::class)->middleware([
    'api.prepare:mcp',
    'auth:sanctum,mcp',
    IdentifyOAuthClient::class,
    EnsureMcpAccess::class,
    'throttle:api',
]);
Mcp::local('netkeep', NetKeepServer::class);
