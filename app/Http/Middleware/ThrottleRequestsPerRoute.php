<?php

namespace App\Http\Middleware;

use Illuminate\Routing\Middleware\ThrottleRequests;

class ThrottleRequestsPerRoute extends ThrottleRequests
{
    protected function resolveRequestSignature($request)
    {
        $route = $request->route();
        $scope = $route?->getName() ?? $request->method().' '.($route?->uri() ?? $request->path());

        return sha1($scope.'|'.parent::resolveRequestSignature($request));
    }
}
