<?php

use App\Http\Controllers\Api\V1\UpdateController;
use Illuminate\Support\Facades\Route;

Route::get('/updates', [UpdateController::class, 'index'])->middleware(['api.scope:updates:read'])->name('updates.index');
Route::get('/updates/operations', [UpdateController::class, 'operations'])->middleware(['api.scope:updates:read'])->name('updates.operations');
