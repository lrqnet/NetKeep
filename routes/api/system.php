<?php

use App\Http\Controllers\Api\V1\SystemSettingsController;
use Illuminate\Support\Facades\Route;

Route::get('/system', [SystemSettingsController::class, 'index'])->middleware(['api.scope:system:read'])->name('system.index');
Route::patch('/system', [SystemSettingsController::class, 'update'])->middleware(['throttle:api-write', 'api.scope:system:write', 'api.idempotent'])->name('system.update');
