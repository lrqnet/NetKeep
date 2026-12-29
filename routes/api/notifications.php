<?php

use App\Http\Controllers\Api\V1\NotificationChannelController;
use Illuminate\Support\Facades\Route;

Route::get('/notifications/channels', [NotificationChannelController::class, 'index'])->middleware(['api.scope:notifications:read'])->name('notifications.index');
Route::post('/notifications/channels', [NotificationChannelController::class, 'store'])->middleware(['throttle:api-write', 'api.idempotent', 'api.scope:notifications:write'])->name('notifications.store');
Route::get('/notifications/channels/{channel}', [NotificationChannelController::class, 'show'])->middleware(['api.scope:notifications:read'])->name('notifications.show');
Route::patch('/notifications/channels/{channel}', [NotificationChannelController::class, 'update'])->middleware(['throttle:api-write', 'api.idempotent', 'api.scope:notifications:write'])->name('notifications.update');
Route::post('/notifications/channels/{channel}/test', [NotificationChannelController::class, 'test'])->middleware(['throttle:api-write', 'api.idempotent', 'api.scope:notifications:write', 'throttle:10,1'])->name('notifications.test');
