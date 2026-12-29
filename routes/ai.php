<?php

use App\Mcp\Servers\NetKeepServer;
use Laravel\Mcp\Facades\Mcp;

Mcp::web('/mcp', NetKeepServer::class)->middleware(['api.prepare:mcp', 'auth:sanctum', 'throttle:api']);
Mcp::local('netkeep', NetKeepServer::class);
