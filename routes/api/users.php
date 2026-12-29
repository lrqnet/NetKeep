<?php

use App\Http\Controllers\Api\V1\UserController;
use Illuminate\Support\Facades\Route;

Route::get('/users', [UserController::class, 'index'])->middleware(['api.scope:users:read'])->name('users.index');
Route::post('/users', [UserController::class, 'store'])->middleware(['throttle:api-write', 'api.scope:users:write', 'api.idempotent'])->name('users.store');
Route::get('/users/{user}', [UserController::class, 'show'])->middleware(['api.scope:users:read'])->name('users.show');
Route::patch('/users/{user}', [UserController::class, 'update'])->middleware(['throttle:api-write', 'api.scope:users:write', 'api.idempotent'])->name('users.update');
Route::post('/users/{user}/resend-invitation', [UserController::class, 'resend'])->middleware(['throttle:api-write', 'api.scope:users:write', 'throttle:3,10', 'api.idempotent'])->name('users.resend');
