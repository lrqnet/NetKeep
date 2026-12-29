<?php

use App\Http\Controllers\Api\V1\ConfigurationController;
use Illuminate\Support\Facades\Route;

Route::middleware('api.scope:configurations:read')->group(function (): void {
    Route::get('/devices/{device}/configuration/versions', [ConfigurationController::class, 'versions'])
        ->withTrashed()
        ->name('configurations.versions');
    Route::get('/devices/{device}/configuration', [ConfigurationController::class, 'show'])
        ->withTrashed()
        ->name('configurations.show');
    Route::get('/devices/{device}/configuration/diff', [ConfigurationController::class, 'diff'])
        ->withTrashed()
        ->name('configurations.diff');
    Route::get('/devices/{device}/configuration/windows', [ConfigurationController::class, 'windows'])
        ->name('configurations.windows.index');
});

Route::middleware(['api.scope:configurations:review', 'throttle:api-write'])->group(function (): void {
    Route::post('/devices/{device}/configuration/windows', [ConfigurationController::class, 'schedule'])
        ->middleware('api.idempotent')
        ->name('configurations.windows.store');
    Route::delete('/devices/{device}/configuration/windows/{window}', [ConfigurationController::class, 'cancel'])
        ->whereNumber('window')
        ->name('configurations.windows.destroy');
    Route::post('/devices/{device}/configuration/acknowledgements', [ConfigurationController::class, 'acknowledge'])
        ->middleware('api.idempotent')
        ->name('configurations.acknowledge');
});
