<?php

use App\Http\Controllers\Api\V1\CustomModelController;
use Illuminate\Support\Facades\Route;

Route::get('/models', [CustomModelController::class, 'index'])->middleware(['api.scope:models:read'])->name('models.index');
Route::get('/models/{model}', [CustomModelController::class, 'show'])->middleware(['api.scope:models:read'])->name('models.show');
Route::post('/models', [CustomModelController::class, 'store'])->middleware(['api.scope:models:write', 'throttle:api-write', 'api.idempotent'])->name('models.store');
Route::patch('/models/{model}', [CustomModelController::class, 'update'])->middleware(['api.scope:models:write', 'throttle:api-write', 'api.idempotent'])->name('models.update');
Route::delete('/models/{model}', [CustomModelController::class, 'destroy'])->middleware(['api.scope:models:write', 'throttle:api-write', 'api.idempotent'])->name('models.destroy');
Route::post('/models/{model}/publish', [CustomModelController::class, 'publish'])->middleware(['api.scope:models:write', 'throttle:api-write', 'api.idempotent'])->name('models.publish');
Route::post('/models/{model}/test', [CustomModelController::class, 'test'])->middleware(['api.scope:models:write', 'throttle:api-write', 'api.idempotent'])->name('models.test');
