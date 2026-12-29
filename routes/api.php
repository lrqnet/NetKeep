<?php

use App\Http\Controllers\Api\V1\MeController;
use Illuminate\Support\Facades\Route;

Route::middleware(['api.prepare:api', 'api.authenticate', 'throttle:api'])->name('api.')->group(function (): void {
    Route::get('/me', MeController::class)->name('me');

    foreach (glob(__DIR__.'/api/*.php') ?: [] as $routes) {
        require $routes;
    }
});
