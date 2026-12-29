<?php

use App\Http\Controllers\Api\V1\ApprovalController;
use App\Http\Controllers\Api\V1\DeviceApprovalController;
use App\Http\Controllers\Api\V1\DeviceCollectionController;
use App\Http\Controllers\Api\V1\DeviceController;
use App\Http\Controllers\Api\V1\MeController;
use Illuminate\Support\Facades\Route;

Route::middleware(['api.prepare:api', 'auth:sanctum', 'throttle:api'])->name('api.')->group(function (): void {
    Route::get('/me', MeController::class)->name('me');

    Route::middleware('api.scope:approvals:read')->group(function (): void {
        Route::get('/approvals', [ApprovalController::class, 'index'])->name('approvals.index');
        Route::get('/approvals/{approval}', [ApprovalController::class, 'show'])->name('approvals.show');
    });

    Route::middleware('api.scope:devices:read')->group(function (): void {
        Route::get('/devices', [DeviceController::class, 'index'])->name('devices.index');
        Route::get('/devices/{device}', [DeviceController::class, 'show'])->name('devices.show');
        Route::get('/devices/{device}/collections', [DeviceCollectionController::class, 'index'])->name('devices.collections.index');
    });

    Route::middleware(['throttle:api-write', 'api.idempotent'])->group(function (): void {
        Route::middleware('api.scope:devices:write')->group(function (): void {
            Route::post('/devices', [DeviceController::class, 'store'])->name('devices.store');
            Route::patch('/devices/{device}', [DeviceController::class, 'update'])->name('devices.update');
            Route::delete('/devices/{device}', [DeviceController::class, 'destroy'])->name('devices.destroy');
        });
        Route::middleware('api.scope:collections:run')->group(function (): void {
            Route::post('/devices/{device}/collections', [DeviceCollectionController::class, 'store'])->name('devices.collections.store');
            Route::post('/devices/{device}/forced-collections', [DeviceCollectionController::class, 'force'])->name('devices.collections.force');
        });
        Route::middleware('api.scope:devices:approve')->group(function (): void {
            Route::post('/devices/{device}/approval', [DeviceApprovalController::class, 'store'])->name('devices.approval.store');
            Route::delete('/devices/{device}/approval', [DeviceApprovalController::class, 'destroy'])->name('devices.approval.destroy');
        });
    });
});
