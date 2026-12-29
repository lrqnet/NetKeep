<?php

use App\Http\Controllers\Api\V1\DataProtectionController;
use Illuminate\Support\Facades\Route;

Route::get('/data-protection/destinations', [DataProtectionController::class, 'index'])->middleware(['api.scope:data-protection:read'])->name('data-protection.index');
Route::post('/data-protection/destinations', [DataProtectionController::class, 'store'])->middleware(['throttle:api-write', 'api.idempotent', 'api.scope:data-protection:write'])->name('data-protection.store');
Route::get('/data-protection/destinations/{destination}', [DataProtectionController::class, 'show'])->middleware(['api.scope:data-protection:read'])->name('data-protection.show');
Route::patch('/data-protection/destinations/{destination}', [DataProtectionController::class, 'update'])->middleware(['throttle:api-write', 'api.idempotent', 'api.scope:data-protection:write'])->name('data-protection.update');
Route::post('/data-protection/destinations/{destination}/backup', [DataProtectionController::class, 'backup'])->middleware(['throttle:api-write', 'api.idempotent', 'api.scope:data-protection:write', 'throttle:3,10'])->name('data-protection.backup');
Route::post('/data-protection/destinations/{destination}/mirror', [DataProtectionController::class, 'mirror'])->middleware(['throttle:api-write', 'api.idempotent', 'api.scope:data-protection:write', 'throttle:3,10'])->name('data-protection.mirror');
