<?php

use App\Http\Controllers\Api\V1\CredentialController;
use Illuminate\Support\Facades\Route;

Route::get('/credentials', [CredentialController::class, 'index'])->middleware(['api.scope:credentials:read'])->name('credentials.index');
Route::get('/credentials/{credential}', [CredentialController::class, 'show'])->middleware(['api.scope:credentials:read'])->name('credentials.show');
Route::post('/credentials', [CredentialController::class, 'store'])->middleware(['api.scope:credentials:write', 'throttle:api-write', 'api.idempotent'])->name('credentials.store');
Route::patch('/credentials/{credential}', [CredentialController::class, 'update'])->middleware(['api.scope:credentials:write', 'throttle:api-write', 'api.idempotent'])->name('credentials.update');
Route::delete('/credentials/{credential}', [CredentialController::class, 'destroy'])->middleware(['api.scope:credentials:write', 'throttle:api-write', 'api.idempotent'])->name('credentials.destroy');
