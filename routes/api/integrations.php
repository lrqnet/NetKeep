<?php

use App\Http\Controllers\Api\V1\IntegrationController;
use Illuminate\Support\Facades\Route;

Route::get('/integrations/inventory', [IntegrationController::class, 'index'])->middleware(['api.scope:integrations:read'])->name('integrations.index');
Route::post('/integrations/inventory', [IntegrationController::class, 'store'])->middleware(['throttle:api-write', 'api.idempotent', 'api.scope:integrations:write'])->name('integrations.store');
Route::get('/integrations/inventory/{source}', [IntegrationController::class, 'show'])->middleware(['api.scope:integrations:read'])->name('integrations.show');
Route::patch('/integrations/inventory/{source}', [IntegrationController::class, 'update'])->middleware(['throttle:api-write', 'api.idempotent', 'api.scope:integrations:write'])->name('integrations.update');
Route::get('/integrations/conflicts', [IntegrationController::class, 'conflicts'])->middleware(['api.scope:integrations:read'])->name('integrations.conflicts');
Route::post('/integrations/conflicts/{device}/resolve', [IntegrationController::class, 'resolve'])->middleware(['throttle:api-write', 'api.idempotent', 'api.scope:integrations:write'])->name('integrations.resolve');
Route::post('/integrations/inventory/{source}/sync', [IntegrationController::class, 'sync'])->middleware(['throttle:api-write', 'api.idempotent', 'api.scope:integrations:write', 'throttle:10,1'])->name('integrations.sync');
