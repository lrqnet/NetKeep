<?php

use App\Http\Controllers\Api\V1\RunController;
use Illuminate\Support\Facades\Route;

Route::get('/collection-runs/{run}', [RunController::class, 'show'])->middleware(['api.scope:devices:read'])->name('runs.show');
Route::get('/collection-runs/{run}/events', [RunController::class, 'events'])->middleware(['api.scope:devices:read'])->name('runs.events');
Route::post('/collection-runs/{run}/trace-export', [RunController::class, 'export'])->middleware(['api.scope:devices:approve', 'throttle:api-write', 'api.idempotent'])->name('runs.export');
Route::get('/collection-runs/{run}/trace-export/{approval}', [RunController::class, 'download'])->middleware(['api.scope:devices:approve'])->name('runs.download');
Route::post('/devices/{device}/diagnostics', [RunController::class, 'diagnostics'])->middleware(['api.scope:devices:approve', 'throttle:api-write', 'api.idempotent'])->name('devices.diagnostics');
